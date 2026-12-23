"""Tests for clinic_mcp_launcher.py. No Docker needed: the "real server" is a tiny fake.

    python scripts/test_clinic_mcp_launcher.py
"""
import json
import sys
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import clinic_mcp_launcher as L  # noqa: E402

FAKE = r"""
import json, sys
for line in sys.stdin:
    m = json.loads(line)
    if "id" not in m:
        continue
    if m["method"] == "initialize":
        r = {"serverInfo": {"name": "fake-real"}}
    elif m["method"] == "tools/list":
        r = {"tools": [{"name": "get_patient_summary"}]}
    elif m["method"] == "tools/call" and m["params"]["name"] == "die":
        sys.exit(1)          # Docker shut down: the process ends and never answers
    else:
        r = {"content": [{"type": "text", "text": "real answer"}]}
    print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": r}), flush=True)
"""


def req(i, method, **params):
    return json.dumps({"jsonrpc": "2.0", "id": i, "method": method, "params": params})


class LauncherTest(unittest.TestCase):
    def setUp(self):
        self.running = True
        L.api_is_running = lambda compose: self.running
        L.child_command = lambda compose, patient: [sys.executable, "-c", FAKE]
        self.out = []
        self.launcher = L.Launcher(Path("unused.yml"), 1, retry_seconds=0)
        self.launcher.write = self.out.append
        self.addCleanup(self.stop)

    def stop(self):
        if self.launcher.alive():
            self.launcher.child.kill()

    def wait_for(self, count):
        for _ in range(100):
            if len(self.out) >= count:
                return [json.loads(x) for x in self.out]
            time.sleep(0.05)
        self.fail(f"expected {count} replies, got {self.out}")

    def start_session(self):
        self.launcher.handle(req(1, "initialize", protocolVersion="2024-11-05"))
        self.launcher.handle(json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}))
        self.wait_for(1)

    def test_passes_through_when_docker_is_up(self):
        self.start_session()
        self.launcher.handle(req(2, "tools/list"))
        replies = self.wait_for(2)
        self.assertEqual(replies[0]["result"]["serverInfo"]["name"], "fake-real")
        self.assertEqual(replies[1]["result"]["tools"][0]["name"], "get_patient_summary")

    def test_offline_at_start_shows_status_tool_not_an_error(self):
        self.running = False
        self.start_session()
        self.launcher.handle(req(2, "tools/list"))
        replies = self.wait_for(2)
        self.assertEqual(replies[0]["result"]["serverInfo"]["name"], "clinic-ai (offline)")
        self.assertEqual(replies[1]["result"]["tools"][0]["name"], "clinic_status")

    def test_real_server_dies_mid_session(self):
        """Regression: Docker shut down while Claude was connected used to kill the whole connector."""
        self.start_session()
        self.running = False
        self.launcher.handle(req(2, "tools/call", name="die"))      # the server dies while this is waiting
        replies = self.wait_for(2)
        self.assertEqual(replies[1]["id"], 2)                         # the waiting request is answered
        self.assertIn("not running", replies[1]["error"]["message"])
        self.launcher.handle(req(3, "tools/call", name="get_patient_summary"))
        replies = self.wait_for(3)
        self.assertTrue(replies[2]["result"]["isError"])             # later calls get the offline text
        self.assertIn("not running", replies[2]["result"]["content"][0]["text"])

    def test_recovers_when_docker_comes_back(self):
        self.start_session()
        self.running = False
        self.launcher.handle(req(2, "tools/call", name="die"))
        self.wait_for(2)
        self.running = True                                           # Docker started again
        self.launcher.handle(req(3, "tools/call", name="get_patient_summary"))
        replies = self.wait_for(3)
        self.assertEqual(replies[2]["id"], 3)
        self.assertEqual(replies[2]["result"]["content"][0]["text"], "real answer")
        self.assertEqual([r["id"] for r in replies], [1, 2, 3])      # our own replayed initialize stayed hidden


if __name__ == "__main__":
    unittest.main()
