"""Start the clinic MCP server for Claude Desktop without errors when Docker is off, or stops later.

Claude Desktop runs this on your laptop (plain Python, standard library only):

    python scripts/clinic_mcp_launcher.py --patient 1

The launcher stays between Claude and the real server (`docker compose exec -T api python -m app.mcp_server`):

- Docker and the `api` container are running: messages are passed through, the normal tools work.
- Docker is off at start, or stops mid-session: the launcher itself keeps answering, with one tool,
  `clinic_status`, that says the clinic app is offline. Claude never sees a dead server. Requests that were
  waiting for the real server get an error message instead of hanging.
- Docker comes back: the next request starts the real server again by itself (checked at most every 15 s),
  so there is no need to restart Claude.

stdout is the MCP protocol: write only JSON to it, log to stderr.
"""
import argparse
import json
import subprocess
import sys
import threading
import time
from pathlib import Path

COMPOSE = Path(__file__).resolve().parent.parent / "docker-compose.yml"
OFFLINE = ("The clinic app is not running, so there is no patient data. Start Docker Desktop and run "
           "`docker compose up -d` in the clinic-ai folder. The tools come back by themselves on the next request.")
RETRY_SECONDS = 15
RELAUNCH_ID = "clinic-relaunch-init"


def api_is_running(compose: Path) -> bool:
    try:
        out = subprocess.run(["docker", "compose", "-f", str(compose), "ps", "--status", "running", "-q", "api"],
                             capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        return False
    return out.returncode == 0 and bool(out.stdout.strip())


def child_command(compose: Path, patient: int) -> list[str]:
    return ["docker", "compose", "-f", str(compose), "exec", "-T", "api",
            "python", "-m", "app.mcp_server", "--patient", str(patient)]


class Launcher:
    def __init__(self, compose: Path, patient: int, retry_seconds: float = RETRY_SECONDS):
        self.compose, self.patient, self.retry_seconds = compose, patient, retry_seconds
        self.child = None
        self.inflight: set[str] = set()   # ids sent to the real server that have no answer yet
        self.lock = threading.Lock()      # guards stdout and `inflight`
        self.init_line = None             # the client's initialize / initialized, replayed on a restart
        self.initialized_line = None
        self.last_try = 0.0

    # ---- output to Claude -------------------------------------------------------------------------------
    def write(self, line: str) -> None:
        with self.lock:
            sys.stdout.write(line + "\n")
            sys.stdout.flush()

    def reply(self, msg_id, result=None, error=None) -> None:
        body = {"jsonrpc": "2.0", "id": msg_id}
        body.update({"error": error} if error else {"result": result})
        self.write(json.dumps(body))

    # ---- the real server --------------------------------------------------------------------------------
    def alive(self) -> bool:
        return self.child is not None and self.child.poll() is None

    def pump(self, child) -> None:
        """Copy the real server's answers to Claude. When it ends, answer everything still waiting."""
        for raw in child.stdout:
            line = raw.rstrip("\r\n")
            if not line:
                continue
            try:
                msg = json.loads(line)
            except ValueError:
                msg = None
            if isinstance(msg, dict) and "id" in msg and ("result" in msg or "error" in msg):
                if msg["id"] == RELAUNCH_ID:
                    continue  # answer to the initialize we replayed ourselves: Claude did not ask for it
                with self.lock:
                    self.inflight.discard(json.dumps(msg["id"]))
            self.write(line)
        with self.lock:
            if self.child is child:
                self.child = None
            pending, self.inflight = list(self.inflight), set()
        print("clinic-ai: the real server stopped; answering offline", file=sys.stderr)
        for key in pending:
            self.reply(json.loads(key), error={"code": -32000, "message": OFFLINE})

    def send(self, line: str) -> bool:
        try:
            self.child.stdin.write(line + "\n")
            self.child.stdin.flush()
            return True
        except (OSError, ValueError, AttributeError):
            return False

    def ensure_child(self, force: bool = False) -> bool:
        if self.alive():
            return True
        now = time.monotonic()
        if not force and now - self.last_try < self.retry_seconds:
            return False
        self.last_try = now
        if not api_is_running(self.compose):
            return False
        self.child = subprocess.Popen(child_command(self.compose, self.patient), stdin=subprocess.PIPE,
                                      stdout=subprocess.PIPE, text=True, encoding="utf-8", bufsize=1)
        threading.Thread(target=self.pump, args=(self.child,), daemon=True).start()
        if self.init_line and not force:   # a restart: Claude already initialized, so do it again for it
            first = json.loads(self.init_line)
            first["id"] = RELAUNCH_ID
            self.send(json.dumps(first))
            if self.initialized_line:
                self.send(self.initialized_line)
        return True

    def forward(self, line: str, msg_id) -> bool:
        if msg_id is not None:
            with self.lock:
                self.inflight.add(json.dumps(msg_id))
        if self.send(line):
            return True
        if msg_id is not None:
            with self.lock:
                self.inflight.discard(json.dumps(msg_id))
        return False

    # ---- one message from Claude ------------------------------------------------------------------------
    def handle(self, line: str) -> None:
        line = line.strip()
        if not line:
            return
        try:
            msg = json.loads(line)
        except ValueError:
            return
        method, msg_id = msg.get("method"), msg.get("id")
        if method == "initialize":
            self.init_line = line
            if self.ensure_child(force=True) and self.forward(line, msg_id):
                return
        elif method == "notifications/initialized":
            self.initialized_line = line
            if self.alive():
                self.send(line)
            return
        elif self.ensure_child() and self.forward(line, msg_id):
            return
        if msg_id is not None:
            self.offline_reply(method, msg)

    def offline_reply(self, method, msg) -> None:
        msg_id = msg["id"]
        if method == "initialize":
            version = (msg.get("params") or {}).get("protocolVersion", "2024-11-05")
            self.reply(msg_id, {"protocolVersion": version, "capabilities": {"tools": {"listChanged": False}},
                                "serverInfo": {"name": "clinic-ai (offline)", "version": "1"},
                                "instructions": OFFLINE})
        elif method == "tools/list":
            self.reply(msg_id, {"tools": [{"name": "clinic_status",
                                           "description": "Tells whether the clinic app is running. Call it if clinic tools fail.",
                                           "inputSchema": {"type": "object", "properties": {}}}]})
        elif method == "tools/call":
            self.reply(msg_id, {"content": [{"type": "text", "text": OFFLINE}], "isError": True})
        elif method == "ping":
            self.reply(msg_id, {})
        else:
            self.reply(msg_id, error={"code": -32601, "message": f"Method not found: {method}"})

    def run(self) -> int:
        for line in sys.stdin:
            self.handle(line)
        if self.alive():
            self.child.terminate()
        return 0


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--patient", type=int, required=True)
    parser.add_argument("--compose-file", type=Path, default=COMPOSE)
    args = parser.parse_args()
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8", newline="\n")
    return Launcher(args.compose_file, args.patient).run()


if __name__ == "__main__":
    sys.exit(main())
