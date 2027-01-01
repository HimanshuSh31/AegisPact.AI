import ipaddress
import re
import uuid
from typing import Iterable, List
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response

_SAFE_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")


class RequestIDMiddleware(BaseHTTPMiddleware):
    """
    Injects a unique X-Request-ID header on every request and response.
    If the client supplies a valid X-Request-ID header it is preserved;
    otherwise a new UUID4 is generated.
    Downstream handlers can read: request.state.request_id
    """

    async def dispatch(self, request: Request, call_next) -> Response:
        supplied = request.headers.get("X-Request-ID", "")
        request_id = supplied if _SAFE_REQUEST_ID_RE.fullmatch(supplied) else str(uuid.uuid4())
        request.state.request_id = request_id

        response: Response = await call_next(request)
        response.headers["X-Request-ID"] = request_id
        return response


class TrustedProxyHeadersMiddleware:
    """
    CIDR-aware ASGI middleware that resolves client IP and scheme from X-Forwarded-For,
    X-Real-IP, and X-Forwarded-Proto ONLY when the immediate TCP peer belongs to a trusted CIDR.
    """

    def __init__(self, app, trusted_cidrs: Iterable[str] | str = "127.0.0.1/32") -> None:
        self.app = app
        items = trusted_cidrs.split(",") if isinstance(trusted_cidrs, str) else list(trusted_cidrs)
        self.networks: List[ipaddress.IPv4Network | ipaddress.IPv6Network] = []
        self.always_trust = False
        for raw in items:
            token = raw.strip()
            if not token:
                continue
            if token == "*":
                self.always_trust = True
                continue
            try:
                self.networks.append(ipaddress.ip_network(token, strict=False))
            except ValueError:
                continue

    def _is_trusted(self, ip_str: str) -> bool:
        if self.always_trust:
            return True
        try:
            addr = ipaddress.ip_address(ip_str)
        except ValueError:
            return False
        return any(addr in net for net in self.networks)

    async def __call__(self, scope, receive, send) -> None:
        if scope.get("type") in ("http", "websocket"):
            client = scope.get("client")
            peer_ip = client[0] if client else ""
            if peer_ip and self._is_trusted(peer_ip):
                headers: dict[str, str] = {}
                for raw_k, raw_v in scope.get("headers", []):
                    k = raw_k.decode("latin-1").lower() if isinstance(raw_k, (bytes, bytearray)) else str(raw_k).lower()
                    v = raw_v.decode("latin-1") if isinstance(raw_v, (bytes, bytearray)) else str(raw_v)
                    headers[k] = f"{headers[k]}, {v}" if k in headers else v
                resolved_ip = None

                xff = headers.get("x-forwarded-for", "")
                if xff:
                    hops = [h.strip() for h in xff.split(",") if h.strip()]
                    for hop in reversed(hops):
                        if not self._is_trusted(hop):
                            try:
                                ipaddress.ip_address(hop)
                                resolved_ip = hop
                                break
                            except ValueError:
                                continue
                    if resolved_ip is None and hops:
                        try:
                            ipaddress.ip_address(hops[0])
                            resolved_ip = hops[0]
                        except ValueError:
                            pass

                if resolved_ip is None:
                    xri = headers.get("x-real-ip", "").strip()
                    if xri:
                        try:
                            ipaddress.ip_address(xri)
                            resolved_ip = xri
                        except ValueError:
                            pass

                if resolved_ip:
                    port = client[1] if client and len(client) > 1 else 0
                    scope["client"] = (resolved_ip, port)

                xfp = headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
                if xfp in ("http", "https", "ws", "wss"):
                    if scope.get("type") == "websocket" and xfp in ("http", "https"):
                        scope["scheme"] = "wss" if xfp == "https" else "ws"
                    else:
                        scope["scheme"] = xfp

        await self.app(scope, receive, send)
