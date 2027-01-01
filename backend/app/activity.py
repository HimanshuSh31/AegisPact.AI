from typing import Optional
from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.logger import get_logger
from app.models import OrgActivityLog

log = get_logger(__name__)


async def record_activity(
    db: AsyncSession,
    *,
    organization_id: int,
    actor_email: str,
    action: str,
    resource_type: str,
    actor_id: Optional[int] = None,
    resource_id: Optional[str | int] = None,
    detail: Optional[str] = None,
    request: Optional[Request] = None,
) -> None:
    """Append an entry to the organization's security/compliance activity log."""
    ip_address = None
    if request is not None and request.client is not None:
        ip_address = request.client.host

    entry = OrgActivityLog(
        organization_id=organization_id,
        actor_id=actor_id,
        actor_email=actor_email,
        action=action,
        resource_type=resource_type,
        resource_id=str(resource_id) if resource_id is not None else None,
        detail=detail,
        ip_address=ip_address,
    )
    db.add(entry)
    log.info(
        "org_activity",
        organization_id=organization_id,
        actor_email=actor_email,
        action=action,
        resource_type=resource_type,
        resource_id=entry.resource_id,
    )
