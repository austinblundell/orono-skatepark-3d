#!/usr/bin/env python3
"""Serve the site folder for phone testing, and collect ?diag=1 reports.

    python3 tools/preview-diag-server.py --port 8411 --log ../out/preview-diag/diag.jsonl

Pages opened with ?diag=1 (crowns/park-diag.js) POST JSON to /__diag; each report is appended to the log
as one line. Files are sent with Cache-Control: no-cache so a phone always revalidates after an edit.
Bind to 127.0.0.1 and put Tailscale Serve (or similar) in front; nothing here is meant for the open internet.
"""
import argparse
import datetime
import functools
import http.server
import json
import os
import sys

MAX_BODY = 2_000_000


class Handler(http.server.SimpleHTTPRequestHandler):
    log_path = None

    def end_headers(self):
        if self.command in ('GET', 'HEAD'):
            self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def do_POST(self):
        if self.path.split('?')[0].rstrip('/').split('/')[-1] != '__diag':
            self.send_error(404)
            return
        length = int(self.headers.get('Content-Length') or 0)
        if length <= 0 or length > MAX_BODY:
            self.send_error(413)
            return
        raw = self.rfile.read(length)
        try:
            report = json.loads(raw)
        except ValueError:
            self.send_error(400)
            return
        report['received'] = datetime.datetime.now().isoformat(timespec='seconds')
        report['from'] = self.headers.get('X-Forwarded-For') or self.client_address[0]
        with open(self.log_path, 'a', encoding='utf-8') as f:
            f.write(json.dumps(report, separators=(',', ':')) + '\n')
        kinds = {}
        for e in report.get('events', []):
            kinds[e.get('kind')] = kinds.get(e.get('kind'), 0) + 1
        sys.stderr.write(f"[diag] {report.get('page')} {report.get('reason')} {kinds}\n")
        self.send_response(204)
        self.end_headers()

    def log_message(self, fmt, *args):
        if self.command == 'POST' or (args and str(args[1])[:1] in '45'):
            super().log_message(fmt, *args)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=8411)
    ap.add_argument('--bind', default='127.0.0.1')
    ap.add_argument('--root', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
    ap.add_argument('--log', required=True)
    a = ap.parse_args()
    os.makedirs(os.path.dirname(os.path.abspath(a.log)), exist_ok=True)
    Handler.log_path = os.path.abspath(a.log)
    handler = functools.partial(Handler, directory=os.path.abspath(a.root))
    server = http.server.ThreadingHTTPServer((a.bind, a.port), handler)
    sys.stderr.write(f'Serving {os.path.abspath(a.root)} on http://{a.bind}:{a.port}/ ; diag log {Handler.log_path}\n')
    server.serve_forever()


if __name__ == '__main__':
    main()
