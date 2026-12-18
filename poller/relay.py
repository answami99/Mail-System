"""Authenticated, loopback-only CONNECT adapter for fixed-destination EWS.
The local socket carries Exchange TLS unchanged across a WSS transport."""
import atexit
import os
import re
import socket
import socketserver
import threading
from urllib.parse import urlparse, quote

DEST = "mail.rajasthan.gov.in:443"
RELAY_URL = "wss://mail-ews-india-probe.answami99.workers.dev/ews-transport"
_LOCK = threading.Lock()
_SERVER = None
AUDIENCE = 'https://mail-ews-india-probe.answami99.workers.dev/ews-transport'


def get_oidc_token():
    """Acquire a short-lived token only from the GitHub Actions identity service."""
    import requests
    url = os.environ['ACTIONS_ID_TOKEN_REQUEST_URL']
    parsed = urlparse(url)
    if (parsed.scheme != 'https' or not parsed.hostname or not parsed.hostname.endswith('.actions.githubusercontent.com')
            or parsed.username or parsed.password or parsed.fragment or parsed.port not in (None,443)):
        raise ValueError('Invalid identity service URL')
    response = requests.get(url + ('&' if parsed.query else '?') + 'audience=' + quote(AUDIENCE, safe=''),
        headers={'Authorization': 'Bearer ' + os.environ['ACTIONS_ID_TOKEN_REQUEST_TOKEN']}, timeout=15, allow_redirects=False)
    if response.status_code != 200:
        raise RuntimeError('Identity service unavailable')
    token = response.json()['value']
    if not isinstance(token,str) or len(token)>8185 or not re.fullmatch(r'[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+',token):
        raise RuntimeError('Invalid identity response')
    return token


class _Server(socketserver.ThreadingTCPServer):
    daemon_threads = True
    allow_reuse_address = True


class _ConnectHandler(socketserver.BaseRequestHandler):
    def handle(self):
        self.request.settimeout(90)
        ws = None
        worker = None
        try:
            buf = bytearray()
            while b"\r\n\r\n" not in buf:
                chunk = self.request.recv(4096)
                if not chunk:
                    return
                buf.extend(chunk)
                if len(buf) > 8192:
                    return
            header, carry = bytes(buf).split(b"\r\n\r\n", 1)
            start = header.split(b"\r\n", 1)[0].split()
            if (len(start) != 3 or start[0] != b"CONNECT"
                    or start[1].lower() != DEST.encode()
                    or start[2] not in (b"HTTP/1.0", b"HTTP/1.1")):
                self.request.sendall(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n")
                return
            import websocket
            try:
                ws = websocket.create_connection(
                    RELAY_URL, timeout=30,
                    header={"Authorization": "Bearer " + get_oidc_token()},
                    suppress_origin=True, enable_multithread=True,
                )
            except Exception:
                self.request.sendall(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n")
                return
            ws.settimeout(90)
            self.request.sendall(b"HTTP/1.1 200 Connection Established\r\n\r\n")
            if carry:
                ws.send_binary(carry)

            def upload():
                try:
                    while True:
                        data = self.request.recv(65536)
                        if not data:
                            break
                        ws.send_binary(data)
                except Exception:
                    pass
                finally:
                    try:
                        ws.abort()
                    except Exception:
                        pass

            worker = threading.Thread(target=upload, daemon=True)
            worker.start()
            while True:
                opcode, data = ws.recv_data()
                if opcode == websocket.ABNF.OPCODE_CLOSE:
                    break
                if opcode == websocket.ABNF.OPCODE_BINARY:
                    self.request.sendall(data)
                elif opcode == websocket.ABNF.OPCODE_TEXT:
                    break
        except (OSError, Exception):
            # Never log traffic, authorization headers or exception details.
            pass
        finally:
            try:
                self.request.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            if ws is not None:
                try:
                    ws.close(timeout=1)
                except Exception:
                    pass
            if worker is not None:
                worker.join(timeout=1)


def proxy_url():
    """Start one in-process proxy bound strictly to localhost."""
    global _SERVER
    if os.environ.get("EWS_RELAY_URL") != RELAY_URL:
        raise ValueError("Invalid Exchange relay URL")
    if not os.environ.get("ACTIONS_ID_TOKEN_REQUEST_URL") or not os.environ.get("ACTIONS_ID_TOKEN_REQUEST_TOKEN"):
        raise ValueError("GitHub OIDC authentication not configured")
    with _LOCK:
        if _SERVER is None:
            _SERVER = _Server(("127.0.0.1", 0), _ConnectHandler)
            threading.Thread(target=_SERVER.serve_forever, daemon=True).start()
            server = _SERVER
            def stop():
                server.shutdown()
                server.server_close()
            atexit.register(stop)
        return "http://127.0.0.1:" + str(_SERVER.server_address[1])
