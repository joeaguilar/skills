"""Check the installed tracker HTTP boundary against disposable files."""

from http.client import HTTPConnection
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from threading import Thread
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "codex/skills/workstream/scripts"))
try:
    import workstream_server as tracker
finally:
    sys.path.pop(0)


class FakeEngine:
    class Conflict(ValueError):
        pass

    def __init__(self):
        self.version = 0

    def read_state(self, db):
        return {"version": self.version}

    def apply_action(self, db, data):
        if data["version"] != self.version:
            raise self.Conflict
        if data["action"] == "fault":
            raise OSError(str(db))
        if data["action"] != "pause":
            raise ValueError
        self.version += 1
        return self.read_state(db)


class TrackerTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.media = Path(temp.name)
        self.db = self.media / "private.sqlite"
        self.db.write_bytes(b"private")
        engine = patch.object(tracker, "engine", FakeEngine())
        engine.start()
        self.addCleanup(engine.stop)
        self.server = tracker.TrackerServer(0, self.db, self.media)
        self.addCleanup(self.server.server_close)
        thread = Thread(target=self.server.serve_forever, args=(0.01,))
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)
        status, state, _ = self.call()
        self.assertEqual((status, state["version"]), (200, 0))
        self.headers = {"Content-Type": "application/json", "X-Workstream-Token": state["token"],
                        "Origin": "http://" + self.server.host}
        self.event = {"action": "pause", "version": 0}

    def call(self, data=None, path=None, **headers):
        client = HTTPConnection(self.server.host, timeout=3)
        try:
            if data is None:
                client.request("GET", path or "/api/state", headers=headers)
            else:
                client.request("POST", path or "/api/action", json.dumps(data), self.headers | headers)
            response = client.getresponse()
            body = response.read()
            if response.headers.get_content_type() == "application/json":
                body = json.loads(body)
            return response.status, body, response.headers
        finally:
            client.close()

    def test_action_version_and_error_privacy(self):
        status, data, _ = self.call(self.event)
        self.assertEqual((status, data["version"]), (200, 1))
        self.assertEqual(data["token"], self.headers["X-Workstream-Token"])
        self.assertEqual(self.call(self.event)[0], 409)
        status, data, _ = self.call({"action": "fault", "version": 1})
        self.assertEqual(status, 503)
        self.assertNotIn(self.db.name, data["error"])

    def test_unauthorized_and_invalid_requests_do_not_change_state(self):
        for header in [{"Origin": "https://example.org"}, {"Host": "localhost"}, {"Origin": ""}]:
            self.assertEqual(self.call(**header)[0], 403)
            self.assertEqual(self.call(self.event, **header)[0], 403)
        self.assertEqual(self.call(self.event, **{"X-Workstream-Token": "wrong"})[0], 403)
        self.assertEqual(self.call(self.event, **{"Content-Type": "text/plain"})[0], 415)
        self.assertEqual(self.call(self.event | {"text": "x"*65536})[0], 413)
        for invalid in [[], {}, {"action": "pause"}, {"version": False, "action": "pause"},
                        {"version": 0, "action": "unknown"}, {"version": 0, "action": "  "}]:
            self.assertEqual(self.call(invalid)[0], 400)
        self.assertEqual(self.call()[1]["version"], 0)

    def test_allowlisted_assets_only(self):
        for path in ["/", "/tracker.js", "/tracker.css"]:
            self.assertEqual(self.call(path=path)[0], 200)
        (self.media / "icon.svg").write_bytes(b"<svg/>")
        status, body, headers = self.call(path="/media/icon.svg")
        self.assertEqual((status, body), (200, b"<svg/>"))
        self.assertIn("sandbox", headers["Content-Security-Policy"])
        for path in ["/engine.py", "/media/private.sqlite", "/media/../icon.svg", "/media/%2E%2E/icon.svg"]:
            self.assertEqual(self.call(path=path)[0], 404)
        self.server.media = None
        self.assertEqual(self.call(path="/media/icon.svg")[0], 404)

    def test_media_cannot_link_private_files(self):
        try:
            (self.media / "preview.jpg").hardlink_to(self.db)
        except OSError:
            self.skipTest("Hard links unavailable on this filesystem")
        self.assertEqual(self.call(path="/media/preview.jpg")[0], 404)


if __name__ == "__main__":
    unittest.main()
