"""Serve the workstream preview and a local, append-only review log."""

import argparse
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
from threading import Lock


ROOT = Path(__file__).resolve().parent
PAGES = {"tracker.html", "tracker.js", "tracker.css", "example.js",
         "simulation.js", "controls.js", "controls.css"}
TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
         ".js": "text/javascript; charset=utf-8", ".png": "image/png",
         ".svg": "image/svg+xml", ".webp": "image/webp",
         ".woff2": "font/woff2", ".ttf": "font/ttf"}
ACTIONS = {"approve", "changes", "answer", "reopen", "note",
           "start", "pause", "resume", "advance", "direction", "revise", "undo", "stop", "reset"}


def validate(data):
    if not isinstance(data, dict) or data.keys() != {"base", "id", "revision", "action", "text"}:
        raise ValueError
    if type(data["base"]) is not int or data["base"] < 0:
        raise ValueError
    for key in ("id", "revision", "action", "text"):
        value = data[key]
        if not isinstance(value, str) or len(value) > (10000 if key == "text" else 256):
            raise ValueError
        value.encode("utf-8")  # Reject unpaired surrogates before appending.
        if key != "text" and not value.strip():
            raise ValueError
    if data["action"] not in ACTIONS:
        raise ValueError
    if data["action"] in {"direction", "revise"} and not data["text"].strip():
        raise ValueError


class ReviewServer(ThreadingHTTPServer):
    def __init__(self, port, data_dir):
        self.log = data_dir / "decisions.jsonl"
        self.token = secrets.token_hex(32)
        self.lock = Lock()
        super().__init__(("127.0.0.1", port), Handler)
        self.host = f"127.0.0.1:{self.server_port}"

    def events(self):
        if not self.log.exists():
            return []
        raw = self.log.read_bytes()
        if raw and not raw.endswith(b"\n"):
            raise ValueError("Incomplete event")
        return [json.loads(line) for line in raw.splitlines()]


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, data, kind="application/json"):
        if not isinstance(data, bytes):
            data = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(data)

    def local_request(self):
        origin = self.headers.get("Origin")
        host = self.server.host
        return (self.headers.get("Host") == host and
                (origin == "http://" + host or (origin is None and self.command == "GET")))

    def do_GET(self):
        if not self.local_request():
            return self.reply(403, {"error": "Use the local tracker address."})
        path = self.path.partition("?")[0]
        if path == "/api/review":
            return self.review()
        name = "tracker.html" if path == "/" else path[1:]
        if name in PAGES or re.fullmatch(r"media/[\w.-]+\.(?:png|svg|woff2|ttf|webp)", name):
            file = ROOT / name
            if file.resolve() == file and file.is_file():
                return self.reply(200, file.read_bytes(), TYPES[file.suffix])
        self.reply(404, {"error": "Unknown resource."})

    def do_POST(self):
        if self.path != "/api/review":
            return self.reply(404, {"error": "Unknown resource."})
        token = self.headers.get("X-Review-Token", "")
        if not self.local_request() or not secrets.compare_digest(token.encode(), self.server.token.encode()):
            return self.reply(403, {"error": "Refresh the tracker before submitting."})
        if self.headers.get_content_type() != "application/json":
            return self.reply(415, {"error": "Expected JSON."})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 65536:
                return self.reply(413, {"error": "Send between 1 and 65536 bytes."})
            data = json.loads(self.rfile.read(length).decode("utf-8"))
            validate(data)
        except (ValueError, RecursionError):
            return self.reply(400, {"error": "Invalid review fields."})
        self.review(data)

    def review(self, data=None):
        server = self.server
        status = 200
        try:
            with server.lock:
                events = server.events()
                response = {"events": events, "token": server.token}
                if data is not None:
                    if data.pop("base") != len(events):
                        status = 409
                        response["error"] = "Another review was saved. Check the latest decision first."
                    else:
                        data["at"] = datetime.now(timezone.utc).isoformat()
                        server.log.parent.mkdir(parents=True, exist_ok=True)
                        with server.log.open("ab") as stream:
                            stream.write(json.dumps(data).encode() + b"\n")
                            stream.flush()
                            os.fsync(stream.fileno())
                        events.append(data)
        except (OSError, ValueError, RecursionError):
            return self.reply(500, {"error": "Check the local review log before continuing."})
        self.reply(status, response)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=5596)
    parser.add_argument("--data-dir", type=Path, default=ROOT / ".local")
    args = parser.parse_args()
    with ReviewServer(args.port, args.data_dir) as server:
        print(f"http://{server.host}/  Reviews in {server.log}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
