"""Start the clinic MCP server for Claude Desktop without errors when Docker is off.

Claude Desktop runs this on your laptop (plain Python, standard library only):

    python scripts/clinic_mcp_launcher.py --patient 1

- Docker and the `api` container are running: hands over to the real server
  (`docker compose exec -T api python -m app.mcp_server`) and the normal tools appear.
- Otherwise: runs a tiny stand-in MCP server with one tool, `clinic_status`, that says the clinic app is
  offline. Claude then shows the connector as running, not as a failed server.

The choice is made once at launch. If you start Docker later, restart Claude Desktop.
stdout is the MCP protocol: write only JSON to it, log to stderr.
"""
import argparse
import json
import subprocess
import sys
from pathlib import Path

COMPOSE = Path(__file__).resolve().parent.parent / "docker-compose.yml"
OFFLINE = ("The clinic app is not running, so there is no patient data. Start Docker Desktop, run "
           "`docker compose up -d` in the clinic-ai folder, then restart Claude Desktop.")


def api_is_running(compose: Path) -> bool:
    try:
        out = subprocess.run(["docker", "compose", "-f", str(compose), "ps", "--status", "running", "-q", "api"],
                             capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        return False
    return out.returncode == 0 and bool(out.stdout.strip())


def run_real_server(compose: Path, patient: int) -> int:
    cmd = ["docker", "compose", "-f", str(compose), "exec", "-T", "api",
           "python", "-m", "app.mcp_server", "--patient", str(patient)]
    return subprocess.call(cmd)  # inherits stdin/stdout, so Claude talks to the real server directly


def reply(msg_id, result=None, error=None) -> None:
    body = {"jsonrpc": "2.0", "id": msg_id}
    body.update({"error": error} if error else {"result": result})
    sys.stdout.write(json.dumps(body) + "\n")
    sys.stdout.flush()


def run_offline_server() -> int:
    print("clinic-ai: Docker or the api container is not running; offline stand-in started", file=sys.stderr)
    for line in sys.stdin:
        try:
            msg = json.loads(line)
        except ValueError:
            continue
        msg_id, method = msg.get("id"), msg.get("method")
        if msg_id is None:  # notification (e.g. notifications/initialized): no reply
            continue
        if method == "initialize":
            version = (msg.get("params") or {}).get("protocolVersion", "2024-11-05")
            reply(msg_id, {"protocolVersion": version, "capabilities": {"tools": {"listChanged": False}},
                           "serverInfo": {"name": "clinic-ai (offline)", "version": "1"},
                           "instructions": OFFLINE})
        elif method == "tools/list":
            reply(msg_id, {"tools": [{"name": "clinic_status",
                                      "description": "Tells whether the clinic app is running. Call it if clinic tools are missing.",
                                      "inputSchema": {"type": "object", "properties": {}}}]})
        elif method == "tools/call":
            reply(msg_id, {"content": [{"type": "text", "text": OFFLINE}], "isError": False})
        elif method == "ping":
            reply(msg_id, {})
        else:
            reply(msg_id, error={"code": -32601, "message": f"Method not found: {method}"})
    return 0


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--patient", type=int, required=True)
    parser.add_argument("--compose-file", type=Path, default=COMPOSE)
    args = parser.parse_args()
    if api_is_running(args.compose_file):
        return run_real_server(args.compose_file, args.patient)
    return run_offline_server()


if __name__ == "__main__":
    sys.exit(main())
