import ipaddress
import socket
from urllib.parse import urlparse


def _is_forbidden_ip(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    return (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    )


def validate_public_https_url(raw_url: str, resolve_dns: bool = False) -> str:
    """Validate that a webhook URL uses HTTPS and targets a public host (SSRF guard)."""
    url = raw_url.strip()
    parsed = urlparse(url)
    if parsed.scheme.lower() != "https" or not parsed.netloc or not parsed.hostname:
        raise ValueError("Webhook URL must use https:// with a valid hostname.")
    if parsed.username or parsed.password:
        raise ValueError("Webhook URL must not contain embedded user credentials.")

    host = parsed.hostname.strip().lower().rstrip(".")
    if host in ("localhost", "localhost.localdomain") or host.endswith(".local") or host.endswith(".internal"):
        raise ValueError("Webhook URL cannot target local or internal hostnames.")

    try:
        ip = ipaddress.ip_address(host)
        if _is_forbidden_ip(ip):
            raise ValueError("Webhook URL cannot target private or loopback IP addresses.")
        return url
    except ValueError as exc:
        if "cannot target" in str(exc):
            raise

    if resolve_dns:
        try:
            infos = socket.getaddrinfo(host, parsed.port or 443, type=socket.SOCK_STREAM)
        except socket.gaierror as exc:
            raise ValueError(f"Webhook hostname '{host}' could not be resolved.") from exc
        for info in infos:
            addr_str = info[4][0]
            try:
                resolved_ip = ipaddress.ip_address(addr_str)
            except ValueError:
                continue
            if _is_forbidden_ip(resolved_ip):
                raise ValueError("Webhook hostname resolved to a private or loopback IP address.")

    return url
