"""Serve the local Workstream tracker for an existing database."""

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
from shutil import copyfileobj
import sqlite3

import engine


ASSETS = Path(__file__).resolve().parent.parent / "assets"
PAGES = {"tracker.html": "text/html", "tracker.js": "text/javascript", "tracker.css": "text/css"}
MEDIA = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
         ".gif": "image/gif", ".svg": "image/svg+xml", ".mp4": "video/mp4", ".webm": "video/webm",
         ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg"}


class TrackerServer(ThreadingHTTPServer):
    def __init__(self, port, db, media=None):
        self.db = db.resolve(strict=True)
        self.media = media.resolve(strict=True) if media else None
        self.token = secrets.token_hex(32)
        super().__init__(("127.0.0.1", port), Handler)
        self.host = f"127.0.0.1:{self.server_port}"


class Handler(BaseHTTPRequestHandler):
    def local(self):
        origins = self.headers.get_all("Origin", [])
        return (self.headers.get_all("Host") == [self.server.host] and
                (origins == ["http://" + self.server.host] or (not origins and self.command == "GET")))

    def headers_for(self, status, kind, length):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Content-Security-Policy", "sandbox; default-src 'none'" if kind == "image/svg+xml"
                         else "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; "
                              "base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
        self.end_headers()

    def reply(self, status, data):
        body = json.dumps(data).encode()
        self.headers_for(status, "application/json", len(body))
        self.wfile.write(body)

    def state(self, payload=None):
        try:
            db = self.server.db
            data = engine.read_state(db) if payload is None else engine.apply_action(db, payload)
        except engine.Conflict:
            return self.reply(409, {"error": "The tracker changed. Refresh before trying again."})
        except (ValueError, KeyError, TypeError):
            return self.reply(400, {"error": "Check the action and the current tracker state."})
        except (OSError, sqlite3.Error):
            return self.reply(503, {"error": "Tracker unavailable. Check the local workstream."})
        self.reply(200, {**data, "token": self.server.token})

    def do_GET(self):
        if not self.local():
            return self.reply(403, {"error": "Use the local tracker address."})
        path = self.path.partition("?")[0]
        if path == "/api/state":
            return self.state()
        name = "tracker.html" if path == "/" else path[1:]
        if name in PAGES:
            file, kind = ASSETS / name, PAGES[name] + "; charset=utf-8"
        elif self.server.media and re.fullmatch(r"media/[\w.-]+", name):
            file = self.server.media / name[6:]
            kind = MEDIA.get(file.suffix.lower())
        else:
            kind = None
        try:
            if not kind or file.resolve(strict=True) != file or not file.is_file():
                return self.reply(404, {"error": "Unknown resource."})
            stream = file.open("rb")
        except (OSError, RuntimeError):
            return self.reply(404, {"error": "Unknown resource."})
        with stream:
            info = os.fstat(stream.fileno())
            if info.st_nlink != 1:
                return self.reply(404, {"error": "Unknown resource."})
            self.headers_for(200, kind, info.st_size)
            try:
                copyfileobj(stream, self.wfile)
            except ConnectionError:
                pass  # The browser closed the viewer or switched sections.

    def do_POST(self):
        if self.path != "/api/action":
            return self.reply(404, {"error": "Unknown resource."})
        token = self.headers.get("X-Workstream-Token", "")
        if not self.local() or not secrets.compare_digest(token.encode(), self.server.token.encode()):
            return self.reply(403, {"error": "Refresh the local tracker before submitting."})
        if self.headers.get_content_type() != "application/json":
            return self.reply(415, {"error": "Expected JSON."})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 65536:
                return self.reply(413, {"error": "Expected between 1 and 65536 bytes."})
            data = json.loads(self.rfile.read(length).decode("utf-8"))
            if (not isinstance(data, dict) or type(data.get("version")) is not int or data["version"] < 0
                    or not isinstance(data.get("action"), str) or not data["action"].strip()):
                raise ValueError
            json.dumps(data, ensure_ascii=False, allow_nan=False).encode("utf-8")
        except (ValueError, RecursionError):
            return self.reply(400, {"error": "Invalid tracker request."})
        self.state(data)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, required=True)
    parser.add_argument("--port", type=int, default=5598)
    parser.add_argument("--media", type=Path)
    args = parser.parse_args()
    with TrackerServer(args.port, args.db, args.media) as server:
        print(f"http://{server.host}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
