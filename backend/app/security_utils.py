import asyncio
import ipaddress
import socket
from typing import Optional
from urllib.parse import urlsplit, urlunsplit

import httpx


def _is_forbidden_ip(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    )


def mask_webhook_url(url: Optional[str]) -> Optional[str]:
    """Return a non-secret display representation of a configured webhook URL."""
    if not url:
        return None
    try:
        parsed = urlsplit(url.strip())
        if not parsed.scheme or not parsed.netloc:
            return "••••"
        return urlunsplit((parsed.scheme, parsed.hostname or "", "/••••", "", ""))
    except Exception:
        return "••••"


def _resolve_and_validate(
    raw_url: str,
    *,
    allowed_ports: tuple[int, ...] = (443,),
    resolve_dns: bool = False,
) -> tuple[str, list[str]]:
    url = raw_url.strip()
    parsed = urlsplit(url)
    if parsed.scheme.lower() != "https" or not parsed.netloc or not parsed.hostname:
        raise ValueError("Webhook URL must use https:// with a valid hostname.")
    if parsed.username or parsed.password:
        raise ValueError("Webhook URL must not contain embedded user credentials.")

    try:
        port = parsed.port if parsed.port is not None else 443
    except ValueError as exc:
        raise ValueError("Webhook URL contains an invalid port.") from exc

    if allowed_ports and port not in allowed_ports:
        allowed_str = ", ".join(str(p) for p in allowed_ports)
        raise ValueError(f"Webhook URL port must be one of: {allowed_str}.")

    host = parsed.hostname.strip().lower().rstrip(".")
    if host in ("localhost", "localhost.localdomain") or host.endswith(".local") or host.endswith(".internal"):
        raise ValueError("Webhook URL cannot target local or internal hostnames.")

    is_literal_ip = False
    literal_ip: Optional[ipaddress.IPv4Address | ipaddress.IPv6Address] = None
    try:
        literal_ip = ipaddress.ip_address(host)
        is_literal_ip = True
    except ValueError:
        is_literal_ip = False

    if is_literal_ip and literal_ip is not None:
        if _is_forbidden_ip(literal_ip):
            raise ValueError("Webhook URL cannot target private or loopback IP addresses.")
        return url, [str(literal_ip)]

    resolved_ips: list[str] = []
    if resolve_dns:
        try:
            infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
        except socket.gaierror as exc:
            raise ValueError(f"Webhook hostname '{host}' could not be resolved.") from exc
        seen: set[str] = set()
        for info in infos:
            addr_str = info[4][0]
            try:
                resolved_ip = ipaddress.ip_address(addr_str)
            except ValueError:
                continue
            if _is_forbidden_ip(resolved_ip):
                raise ValueError("Webhook hostname resolved to a private or loopback IP address.")
            canonical = str(resolved_ip.ipv4_mapped if isinstance(resolved_ip, ipaddress.IPv6Address) and resolved_ip.ipv4_mapped else resolved_ip)
            if canonical not in seen:
                seen.add(canonical)
                resolved_ips.append(canonical)
        if not resolved_ips:
            raise ValueError(f"Webhook hostname '{host}' resolved to no usable IP addresses.")

    return url, resolved_ips


def validate_public_https_url(
    raw_url: str,
    resolve_dns: bool = False,
    allowed_ports: tuple[int, ...] = (443,),
) -> str:
    """Validate that a webhook URL uses HTTPS and targets a public host (SSRF guard)."""
    url, _ = _resolve_and_validate(raw_url, allowed_ports=allowed_ports, resolve_dns=resolve_dns)
    return url


async def async_validate_public_https_url(
    raw_url: str,
    resolve_dns: bool = True,
    allowed_ports: tuple[int, ...] = (443,),
) -> tuple[str, list[str]]:
    """Validate and resolve a webhook URL off the asyncio event loop."""
    return await asyncio.to_thread(
        _resolve_and_validate,
        raw_url,
        allowed_ports=allowed_ports,
        resolve_dns=resolve_dns,
    )


async def post_json_pinned_https(
    raw_url: str,
    payload: dict,
    *,
    timeout: float = 5.0,
    allowed_ports: tuple[int, ...] = (443,),
) -> httpx.Response:
    """
    Validate a webhook URL with DNS resolution off the event loop, then POST directly
    to a validated IP with explicit Host + TLS SNI to eliminate DNS-rebinding TOCTOU.
    """
    safe_url, resolved_ips = await async_validate_public_https_url(
        raw_url,
        resolve_dns=True,
        allowed_ports=allowed_ports,
    )
    parsed = urlsplit(safe_url)
    host = (parsed.hostname or "").strip().lower().rstrip(".")
    port = parsed.port if parsed.port is not None else 443
    pinned_ip = resolved_ips[0]
    ip_host = f"[{pinned_ip}]" if ":" in pinned_ip else pinned_ip
    netloc = f"{ip_host}:{port}" if port != 443 else ip_host
    pinned_url = urlunsplit(("https", netloc, parsed.path or "/", parsed.query, ""))
    host_header = f"{host}:{port}" if port != 443 else host

    async with httpx.AsyncClient(timeout=timeout, follow_redirects=False) as client:
        return await client.post(
            pinned_url,
            json=payload,
            headers={"Host": host_header},
            extensions={"sni_hostname": host},
        )
