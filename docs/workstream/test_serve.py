"""Exercise the local review API on an ephemeral port with disposable data."""

from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import unittest

from serve import ReviewServer


class ReviewTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        server = self.server = ReviewServer(0, Path(temp.name))
        self.addCleanup(server.server_close)
        thread = Thread(target=server.serve_forever, args=(0.01,))
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        status, state = self.send()
        self.assertEqual((status, state["events"]), (200, []))
        self.headers = {"Origin": "http://" + server.host, "X-Review-Token": state["token"],
                        "Content-Type": "application/json"}
        self.event = dict(base=0, id="check-1", revision="r2", action="approve", text="Good! ✓")

    def send(self, data=None, path="/api/review", **headers):
        client = HTTPConnection(self.server.host, timeout=3)
        try:
            if data is None:
                client.request("GET", path, headers=headers)
            else:
                client.request("POST", path, json.dumps(data), self.headers | headers)
            response = client.getresponse()
            return response.status, json.loads(response.read())
        finally:
            client.close()

    def test_append_and_reopen(self):
        status, state = self.send(self.event)
        self.assertEqual(status, 200)
        first = state["events"][0]
        self.assertEqual(first["revision"], "r2")
        self.assertEqual(first["text"], "Good! ✓")
        self.assertIn("at", first)
        self.assertNotIn("base", first)
        partial = self.server.log.read_bytes()
        status, state = self.send(self.event | dict(base=1, action="reopen", text="New build"))
        self.assertEqual(status, 200)
        self.assertTrue(self.server.log.read_bytes().startswith(partial))
        self.assertEqual([e["action"] for e in state["events"]], ["approve", "reopen"])
        self.assertEqual(self.send()[1], state)

    def test_simultaneous_reviews(self):
        with ThreadPoolExecutor(2) as pool:
            replies = sorted(pool.map(self.send, [self.event, self.event | {"action": "changes"}]))
        self.assertEqual([status for status, _ in replies], [200, 409])
        self.assertEqual(replies[0][1]["events"], replies[1][1]["events"])
        self.assertEqual(len(self.send()[1]["events"]), 1)

    def test_simulation_and_review_share_history(self):
        actions = ["start", "pause", "direction", "resume", "advance",
                   "approve", "revise", "undo", "stop", "reset"]
        for base, action in enumerate(actions):
            text = "Try the second route." if action in {"direction", "revise"} else ""
            event = self.event | dict(base=base, action=action, text=text)
            status, result = self.send(event)
            self.assertEqual(status, 200, action)
            self.assertEqual(len(result["events"]), base + 1)
        self.assertEqual([e["action"] for e in self.send()[1]["events"]], actions)
        self.assertEqual(self.send(self.event)[0], 409)

    def test_direction_and_revision_require_valid_text(self):
        for action in ("direction", "revise"):
            for text in ("", " \n\t", None, "x" * 10001):
                event = self.event | dict(action=action, text=text)
                self.assertEqual(self.send(event)[0], 400)
        self.assertFalse(self.server.log.exists())

    def test_invalid_requests_leave_no_log(self):
        for headers in [{"Origin": "http://elsewhere.test"}, {"Host": "elsewhere.test"},
                        {"X-Review-Token": "wrong"}]:
            self.assertEqual(self.send(self.event, **headers)[0], 403)
        self.assertEqual(self.send(self.event, **{"Content-Type": "text/plain"})[0], 415)
        for edit in [dict(base=False), dict(id=""), dict(action="other"), dict(revision=None),
                     dict(text="x"*10001), dict(text="x"*65536), dict(at="yesterday")]:
            self.assertIn(self.send(self.event | edit)[0], (400, 413))
        self.assertFalse(self.server.log.exists())

    def test_private_files_unavailable_and_partial_log_preserved(self):
        self.server.log.write_bytes(b'{"unfinished":')
        self.assertEqual(self.send(self.event)[0], 500)
        self.assertEqual(self.server.log.read_bytes(), b'{"unfinished":')
        for path in ("/.local/decisions.jsonl", "/serve.py", "/media/../tracker.js"):
            self.assertEqual(self.send(path=path)[0], 404)


if __name__ == "__main__":
    unittest.main()
