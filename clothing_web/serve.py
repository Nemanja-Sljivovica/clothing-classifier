"""Serve the existing clothing classifier on the loopback interface."""

from __future__ import annotations

import argparse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
import math
from pathlib import Path
from threading import Lock
from urllib.parse import urlsplit
import webbrowser

HERE = Path(__file__).resolve().parent

from PIL import Image, ImageOps, UnidentifiedImageError

MAX_BYTES = 16 * 1024 * 1024
MAX_PIXELS = 50_000_000
ASSETS = {"/": ("text/html; charset=utf-8", "index.html"),
          "/styles.css": ("text/css; charset=utf-8", "styles.css"),
          "/app.js": ("text/javascript; charset=utf-8", "app.js"),
          "/favicon.svg": ("image/svg+xml", "favicon.svg")}


def crop_box(header, size):
    try:
        left, top, right, bottom = map(float, header.split(","))
        if not all(math.isfinite(v) and 0 <= v <= 1 for v in (left, top, right, bottom)):
            raise ValueError
        w, h = size
        box = (round(left*w), round(top*h), round(right*w), round(bottom*h))
        if box[2] - box[0] < 8 or box[3] - box[1] < 8:
            raise ValueError
        return box
    except ValueError as exc:
        raise ValueError("Draw a larger box around the garment and try again.") from exc


def read_photo(data, crop):
    try:
        with Image.open(BytesIO(data)) as original:
            if original.format not in {"JPEG", "PNG", "WEBP"} or getattr(original, "is_animated", False):
                raise ValueError("Choose a still JPEG, PNG or WebP photo.")
            if original.width * original.height > MAX_PIXELS:
                raise ValueError("This photo is over 50 megapixels. Resize it and try again.")
            orientation = original.getexif().get(274, 1)
            image = ImageOps.exif_transpose(original).convert("RGB")
            if crop:
                return image.crop(crop_box(crop, image.size)), None
            return image, data if orientation == 1 and original.format in {"JPEG", "PNG"} else None
    except (Image.DecompressionBombError, OSError, UnidentifiedImageError) as exc:
        raise ValueError("This photo couldn't be read. Try a JPEG, PNG or WebP file.") from exc


def handler_for(classifier, port):
    assets = {path: (media, (HERE / "dist" / file).read_bytes()) for path, (media, file) in ASSETS.items()}
    local_hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
    lock = Lock()

    class Handler(BaseHTTPRequestHandler):
        def setup(self):
            self.request.settimeout(25)
            super().setup()

        def send_content(self, code, media, body, head_only=False):
            self.send_response(code)
            self.send_header("Content-Type", media)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' blob:; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'")
            self.end_headers()
            if not head_only:
                self.wfile.write(body)

        def reply(self, code, value):
            return self.send_content(code, "application/json", json.dumps(value, allow_nan=False).encode("utf-8"))

        def local_request(self):
            host = self.headers.get("Host", "")
            origin = self.headers.get("Origin")
            return host in local_hosts and (origin is None or origin == f"http://{host}")

        def get(self, head_only=False):
            path = urlsplit(self.path).path
            if not self.local_request():
                return self.send_content(HTTPStatus.FORBIDDEN, "text/plain", b"This app runs on localhost.", head_only)
            if path not in assets:
                return self.send_content(HTTPStatus.NOT_FOUND, "text/plain", b"Page not found.", head_only)
            media, data = assets[path]
            return self.send_content(HTTPStatus.OK, media, data, head_only)

        def do_GET(self):
            self.get()

        def do_HEAD(self):
            self.get(head_only=True)

        def do_POST(self):
            if not self.local_request():
                return self.reply(HTTPStatus.FORBIDDEN, {"error": "This app runs on localhost."})
            if self.path != "/api/predict":
                return self.reply(HTTPStatus.NOT_FOUND, {"error": "Unknown endpoint."})
            if self.headers.get_content_type() != "application/octet-stream":
                return self.reply(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, {"error": "Send a photo file."})
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                length = 0
            if length <= 0 or self.headers.get("Transfer-Encoding"):
                return self.reply(HTTPStatus.BAD_REQUEST, {"error": "Choose a photo first."})
            if length > MAX_BYTES:
                return self.reply(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": "Choose a photo under 16 MB."})
            try:
                data = self.rfile.read(length)
                if len(data) != length:
                    raise ValueError("The photo upload was interrupted. Try again.")
                image, original = read_photo(data, self.headers.get("X-Crop"))
            except (ValueError, TimeoutError) as exc:
                return self.reply(HTTPStatus.BAD_REQUEST, {"error": str(exc) or "The photo upload took too long."})
            try:
                with lock:
                    scores = classifier.predict(image, original_bytes=original)
                return self.reply(HTTPStatus.OK, {"scores": scores})
            except (ValueError, RuntimeError, OSError) as exc:
                self.log_error("Model inference failed: %s", exc)
                return self.reply(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "The model couldn't classify this photo. Try a different photo."})

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8766)
    parser.add_argument("--no-browser", action="store_true", help="Start the server without opening a browser")
    args = parser.parse_args()
    if not 1024 <= args.port <= 65535:
        parser.error("Choose a port between 1024 and 65535")
    from classifier import PhotoClassifier

    print("Loading the clothing model...", flush=True)
    try:
        classifier = PhotoClassifier()
    except (OSError, RuntimeError, ValueError) as exc:
        parser.exit(1, f"Cannot load the bundled model: {exc}\n")
    try:
        server = ThreadingHTTPServer(("127.0.0.1", args.port), handler_for(classifier, args.port))
    except OSError as exc:
        parser.exit(1, f"Cannot start on port {args.port}: {exc}\n")
    url = f"http://127.0.0.1:{args.port}/"
    with server:
        print(f"Clothing Classifier: {url}", flush=True)
        print("Press Ctrl+C or close this window to stop.", flush=True)
        if not args.no_browser:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
