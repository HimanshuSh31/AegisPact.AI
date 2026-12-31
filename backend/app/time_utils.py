from datetime import datetime, timezone


def utc_now() -> datetime:
    """Return a naive UTC datetime without calling deprecated datetime.utcnow()."""
    return datetime.now(timezone.utc).replace(tzinfo=None)
