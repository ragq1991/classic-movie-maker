import http.server, socketserver, os, re, urllib.parse, mimetypes, sys
UI = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'ui')
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        if u.path == '/files':
            path = urllib.parse.parse_qs(u.query)['p'][0]
        else:
            path = os.path.join(UI, 'index.html' if u.path == '/' else u.path.lstrip('/'))
        if not os.path.isfile(path): self.send_error(404); return
        size = os.path.getsize(path)
        ctype = mimetypes.guess_type(path)[0] or 'application/octet-stream'
        if path.endswith('.mkv'): ctype = 'video/x-matroska'
        start, end, code = 0, size - 1, 200
        r = self.headers.get('Range')
        if r:
            m = re.match(r'bytes=(\d*)-(\d*)', r)
            if m.group(1): start = int(m.group(1))
            if m.group(2): end = min(int(m.group(2)), size - 1)
            code = 206
        self.send_response(code)
        self.send_header('Content-Type', ctype); self.send_header('Accept-Ranges', 'bytes')
        self.send_header('Content-Length', str(end - start + 1))
        if code == 206: self.send_header('Content-Range', f'bytes {start}-{end}/{size}')
        self.end_headers()
        try:
            with open(path, 'rb') as f:
                f.seek(start); self.wfile.write(f.read(end - start + 1))
        except Exception: pass
class S(socketserver.ThreadingMixIn, http.server.HTTPServer): daemon_threads = True
S(('127.0.0.1', 8765), H).serve_forever()
