#!/usr/bin/env python3
"""Serve a folder of local HTML pages and keep each page's pins in <dir>/.review/<stem>.json.
Run:  python3 review_server.py <dir> [--port 8417]      (usually via review.py serve)
API:  GET/POST /api/comments?page=<file.html>  (whole JSON document; a POST from an old copy gets 409 and the current one)
      POST /api/shot?page=<file.html>&pin=<pin id>   raw image body (png, jpeg, webp, gif; 15 MB max)
           -> {"name": "<pin>_<ms hex><4 random hex>.<ext>"}, saved as <dir>/.review/shots/<stem>/<name> and served from that path"""
import http.server, json, os, re, sys, threading, time, urllib.parse

ROOT = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 and not sys.argv[1].startswith("--") else os.getcwd()
PORT = int(sys.argv[sys.argv.index("--port") + 1]) if "--port" in sys.argv else 8417
STORE = os.path.join(ROOT, ".review")


LOCK = threading.Lock()
SHOT_MAX = 15 * 1024 * 1024
SHOT_TYPES = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif"}


def store_path(page):
    page = os.path.basename(page)
    return os.path.join(STORE, page.rsplit(".", 1)[0] + ".json")


def shot_kind(body):
    """The extension the bytes really are, or None. The Content-Type header is not trusted."""
    if body[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if body[:3] == b"\xff\xd8\xff":
        return "jpg"
    if body[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    if body[:4] == b"RIFF" and body[8:12] == b"WEBP":
        return "webp"
    return None


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _file(self):
        q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        return store_path(q.get("page", ["index.html"])[0])

    def _local(self):
        """Only a page this server served may read or write. Host stops DNS rebinding, Origin stops other websites."""
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0].lower()
        if host not in ("127.0.0.1", "localhost"):
            return False
        origin = self.headers.get("Origin")
        return origin is None or origin == "http://" + self.headers.get("Host", "")

    def do_GET(self):
        if not self._local():
            return self._json(403, {"error": "open the page from this server"})
        if self.path.startswith("/api/comments"):
            p = self._file()
            data = open(p, encoding="utf-8").read() if os.path.exists(p) else '{"pins": [], "edits": {}}'
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(data.encode())
            return
        if self._hidden():
            return self._json(404, {"error": "hidden file"})
        return super().do_GET()

    def _hidden(self):
        """Dotfiles such as .env stay private; only the pin screenshots are served from .review."""
        path = urllib.parse.unquote(urllib.parse.urlparse(self.path).path)
        parts = [x for x in path.split("/") if x]
        if parts[:2] == [".review", "shots"]:
            parts = parts[2:]
        return any(x.startswith(".") for x in parts)

    def do_HEAD(self):
        if not self._local() or self._hidden():
            self.send_response(403)
            self.end_headers()
            return
        return super().do_HEAD()

    def _json(self, code, obj):
        data = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _shot(self):
        q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        stem = os.path.basename(q.get("page", [""])[0]).rsplit(".", 1)[0]
        pin = q.get("pin", [""])[0]
        ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        try:
            size = int(self.headers.get("Content-Length", 0))
        except ValueError:
            size = 0
        # an image Content-Type is not a "simple" request, so another site's page cannot post here without a preflight
        if ctype not in SHOT_TYPES:
            return self._json(415, {"error": "send the image with Content-Type png, jpeg, webp or gif"})
        bad_stem = (not stem or stem.startswith(".") or len(stem) > 120 or "\\" in stem or any(ord(c) < 32 for c in stem))
        if bad_stem or not re.fullmatch(r"[a-z0-9]{1,24}", pin):
            return self._json(400, {"error": "bad page or pin"})
        if size <= 0 or size > SHOT_MAX:
            self.close_connection = True
            return self._json(413, {"error": "image is empty or over 15 MB"})
        body = self.rfile.read(size)
        if len(body) != size:
            return self._json(400, {"error": "incomplete upload"})
        ext = shot_kind(body)
        if not ext:
            return self._json(415, {"error": "not a png, jpeg, webp or gif image"})
        d = os.path.join(STORE, "shots", stem)
        os.makedirs(d, exist_ok=True)
        name = "%s_%x%s.%s" % (pin, int(time.time() * 1000), os.urandom(2).hex(), ext)
        tmp = os.path.join(d, name + ".tmp")
        try:
            with open(tmp, "xb") as fh:
                fh.write(body)
            os.replace(tmp, os.path.join(d, name))
        except OSError as e:
            if os.path.exists(tmp):
                os.remove(tmp)
            return self._json(500, {"error": "could not write the image: %s" % e.strerror})
        self._json(200, {"name": name})

    def do_POST(self):
        if not self._local():
            return self._json(403, {"error": "open the page from this server"})
        if self.path.startswith("/api/shot"):
            return self._shot()
        if not self.path.startswith("/api/comments"):
            self.send_error(404)
            return
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        try:
            data = json.loads(body)
        except ValueError:
            return self._json(400, {"error": "not JSON"})
        if not isinstance(data, dict):
            return self._json(400, {"error": "expected an object"})
        p = self._file()
        with LOCK:
            cur = {}
            if os.path.exists(p):
                with open(p, encoding="utf-8") as fh:
                    cur = json.load(fh)
            if data.get("rev", 0) != cur.get("rev", 0):
                return self._json(409, cur)
            # the page never owns the archives: keep them whatever it sends
            data.update({k: v for k, v in cur.items() if k.startswith(("pins_", "edits_baked_"))})
            data["rev"] = cur.get("rev", 0) + 1
            os.makedirs(STORE, exist_ok=True)
            with open(p + ".tmp", "w", encoding="utf-8") as fh:
                json.dump(data, fh, indent=1, ensure_ascii=False)
            os.replace(p + ".tmp", p)
        self._json(200, {"rev": data["rev"]})

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    print(f"visual-feedback serving {ROOT} on http://127.0.0.1:{PORT}/", flush=True)
    http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
