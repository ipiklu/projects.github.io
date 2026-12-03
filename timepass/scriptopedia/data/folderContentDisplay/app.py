# app.py
import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# Change this to whichever folder holds the directories you want to list
# e.g. BASE_DIR = "/home/piklu" or BASE_DIR = "./home/piklu"
BASE_DIR = "/home/piklu/scripts"
HTML_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "index.html")
stop_event = threading.Event()


class Handler(BaseHTTPRequestHandler):
  def _send_json(self, status, payload):
    body = json.dumps(payload).encode("utf-8")
    self.send_response(status)
    self.send_header("Content-Type", "application/json")
    self.send_header("Content-Length", str(len(body)))
    self.end_headers()
    self.wfile.write(body)

  def do_GET(self):
    if self.path in ("/", "/index.html"):
      with open(HTML_FILE, "rb") as f:
        body = f.read()
      self.send_response(200)
      self.send_header("Content-Type", "text/html; charset=utf-8")
      self.send_header("Content-Length", str(len(body)))
      self.end_headers()
      self.wfile.write(body)
    elif self.path == "/api/directories":
      stop_event.clear()
      try:
        dirs = sorted(
            name
            for name in os.listdir(BASE_DIR)
            if os.path.isdir(os.path.join(BASE_DIR, name))
        )
      except PermissionError:
        dirs = []
      self._send_json(200, {"directories": dirs, "base_dir": BASE_DIR})
    else:
      self.send_response(404)
      self.end_headers()

  def do_POST(self):
    length = int(self.headers.get("Content-Length", 0))
    data = json.loads(self.rfile.read(length) or b"{}")

    if self.path == "/api/cancel":
      stop_event.set()
      self._send_json(200, {"status": "stopped"})
    elif self.path == "/api/extract":
      target = data.get("directory", "")
      if stop_event.is_set():
        self._send_json(200, {"status": "cancelled"})
        return
      self._send_json(200, {"status": "extracted", "directory": target})
    else:
      self.send_response(404)
      self.end_headers()


if __name__ == "__main__":
  server = ThreadingHTTPServer(("127.0.0.1", 8080), Handler)
  print("Serving on http://127.0.0.1:8080")
  try:
    server.serve_forever()
  except KeyboardInterrupt:
    print("\nServer stopped.")
  finally:
    server.server_close()
