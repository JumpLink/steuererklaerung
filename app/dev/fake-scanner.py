"""A scanner that speaks eSCL and has one JPEG on its glass, for beleg-scan-e2e.sh.

fake-scanner.py <photo.jpg> <file for the port>
"""

import http.server
import pathlib
import sys

PHOTO, PORT_FILE = map(pathlib.Path, sys.argv[1:3])
CAPABILITIES = b"""<?xml version="1.0"?><scan:ScannerCapabilities xmlns:scan="s" xmlns:pwg="p">
<pwg:Version>2.63</pwg:Version><scan:Platen><scan:PlatenInputCaps>
<scan:MaxWidth>2550</scan:MaxWidth><scan:MaxHeight>3508</scan:MaxHeight>
</scan:PlatenInputCaps></scan:Platen></scan:ScannerCapabilities>"""


class Scanner(http.server.BaseHTTPRequestHandler):
    def reply(self, status, body=b"", **headers):
        self.send_response(status)
        for name, value in {**headers, "Content-Length": len(body)}.items():
            self.send_header(name, str(value))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/eSCL/ScannerCapabilities":
            self.reply(200, CAPABILITIES)
        elif self.path == "/eSCL/ScanJobs/1/NextDocument":
            self.reply(200, PHOTO.read_bytes())
        else:
            self.reply(404)

    def do_POST(self):
        self.rfile.read(int(self.headers["Content-Length"]))
        self.reply(201, Location="http://scanner.invalid/eSCL/ScanJobs/1")

    def do_DELETE(self):
        self.reply(200)

    def log_message(self, *args):
        pass


server = http.server.HTTPServer(("127.0.0.1", 0), Scanner)
PORT_FILE.write_text(str(server.server_port))
server.serve_forever()
