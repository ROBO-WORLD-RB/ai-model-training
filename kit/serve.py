"""Stage 11: serve the model over HTTP, on this computer only.

    python serve.py --run run --port 8000

    POST /generate   body: {"prompt": "The ", "tokens": 100, "temperature": 0.8, "top_k": 0, "seed": 1337}
                     reply: {"text": "...", "tokens": 100, "seconds": 0.4}
    GET  /health     reply: {"ok": true, "parameters": 30528, "vocab": 66, "ctx": 32}

The server listens on 127.0.0.1 and no flag changes that. It answers one request at a time, checks the
Host header, the content type and the body size, and sends no cross-origin headers, so a web page on
another site can neither send it a JSON request nor read a reply.
"""
import argparse
import json
import os
import sys
import time
from http.server import BaseHTTPRequestHandler, HTTPServer

import model as M
from sample import GenerationError, generate

MAX_BODY, MAX_PROMPT, MAX_TOKENS = 16384, 2000, 500
ADDRESS = "127.0.0.1"


class Refused(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def make_handler(model, tokenizer, default_prompt):
    class Handler(BaseHTTPRequestHandler):
        timeout = 10                      # seconds a slow client may hold the socket
        server_version = "ModelFromScratchKit/1"

        def log_message(self, fmt, *args):
            pass

        def reply(self, status, obj):
            body = json.dumps(obj).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(body)

        def check_host(self):
            port = self.server.server_address[1]
            if self.headers.get("Host") not in ("127.0.0.1:%d" % port, "localhost:%d" % port):
                raise Refused(400, "This server only answers requests addressed to 127.0.0.1 or localhost.")

        def do_GET(self):
            try:
                self.check_host()
                if self.path != "/health":
                    raise Refused(404, "Unknown path. Use GET /health or POST /generate.")
                self.reply(200, {"ok": True, "parameters": model.count_parameters(),
                                 "vocab": model.config["vocab"], "ctx": model.config["ctx"]})
            except Refused as r:
                self.reply(r.status, {"error": str(r)})

        def do_POST(self):
            try:
                self.check_host()
                if self.path != "/generate":
                    raise Refused(404, "Unknown path. Use GET /health or POST /generate.")
                if (self.headers.get("Content-Type") or "").split(";")[0].strip().lower() != "application/json":
                    raise Refused(415, "Send the request as application/json.")
                length = self.headers.get("Content-Length")
                if length is None or not length.isdigit():
                    raise Refused(411, "The request needs a Content-Length header.")
                if int(length) > MAX_BODY:
                    raise Refused(413, "The request body may be at most 16384 bytes.")
                try:
                    req = json.loads(self.rfile.read(int(length)).decode("utf-8"))
                except ValueError:
                    raise Refused(400, "The body is not valid JSON.") from None
                if type(req) is not dict:
                    raise Refused(400, "The body must be a JSON object.")
                prompt, tokens = req.get("prompt", ""), req.get("tokens", 100)
                if type(prompt) is not str or len(prompt) > MAX_PROMPT:
                    raise Refused(400, "The prompt must be text of at most 2000 characters.")
                if type(tokens) is not int or not 1 <= tokens <= MAX_TOKENS:
                    raise Refused(400, "tokens must be a whole number from 1 to 500.")
                t0 = time.time()
                try:
                    _, text = generate(model, tokenizer, prompt, tokens, req.get("temperature", 0.8),
                                       req.get("top_k", 0), req.get("seed", 1337), default_prompt)
                except GenerationError as err:
                    raise Refused(400, str(err)) from None
                self.reply(200, {"text": text, "tokens": tokens, "seconds": round(time.time() - t0, 3)})
            except Refused as r:
                self.reply(r.status, {"error": str(r)})

        def refuse_method(self):
            self.reply(405, {"error": "Use GET /health or POST /generate."})

        do_PUT = do_DELETE = do_PATCH = do_OPTIONS = do_HEAD = refuse_method

    return Handler


def make_server(model, tokenizer, port, default_prompt="The "):
    """An HTTP server bound to 127.0.0.1. Port 0 picks a free port (used by the tests)."""
    model.eval()
    return HTTPServer((ADDRESS, port), make_handler(model, tokenizer, default_prompt))


def main(argv=None):
    ap = argparse.ArgumentParser(description="Serve a trained model on 127.0.0.1.")
    ap.add_argument("--run", default="run")
    ap.add_argument("--port", type=int, default=8000)
    args = ap.parse_args(argv)
    try:
        model, tokenizer, _ = M.read_model_file(os.path.join(args.run, "model.json"))
        default = "The "
        data_path = os.path.join(args.run, "data.json")
        if os.path.exists(data_path):
            with open(data_path, encoding="utf-8") as fh:
                default = json.load(fh).get("prompt") or default
        server = make_server(model, tokenizer, args.port, default)
    except (OSError, ValueError) as err:
        print("serve: " + str(err), file=sys.stderr)
        return 1
    port = server.server_address[1]
    print("Serving on http://127.0.0.1:%d  (this computer only). Stop with Ctrl+C." % port, flush=True)
    print('Try:  curl -s -X POST http://127.0.0.1:%d/generate -H "Content-Type: application/json" '
          '-d \'{"prompt": "The ", "tokens": 80}\'' % port, flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
