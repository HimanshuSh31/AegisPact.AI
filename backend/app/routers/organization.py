from typing import List
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select

from app.activity import record_activity
from app.auth import require_admin
from app.database import get_db
from app.models import (
    OrgActivityLog,
    Organization,
    OrganizationSettingsRead,
    OrganizationSettingsUpdate,
    User,
)
from app.security_utils import async_validate_public_https_url, mask_webhook_url

router = APIRouter(tags=["Organization"])


def _serialize_org_settings(org: Organization) -> OrganizationSettingsRead:
    return OrganizationSettingsRead(
        id=org.id,
        name=org.name,
        slack_webhook_url=mask_webhook_url(org.slack_webhook_url),
        slack_webhook_configured=bool(org.slack_webhook_url),
        notification_email=org.notification_email,
        notify_on_complete=org.notify_on_complete,
    )


@router.get(
    "/organization/settings",
    response_model=OrganizationSettingsRead,
    summary="Get organization notification settings (Admin only)",
)
async def get_organization_settings(
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    org = await db.get(Organization, current_user.organization_id)
    if not org:
        raise HTTPException(status_code=404, detail="Organization not found")
    return _serialize_org_settings(org)


@router.put(
    "/organization/settings",
    response_model=OrganizationSettingsRead,
    summary="Update organization notification settings (Admin only)",
)
async def update_organization_settings(
    payload: OrganizationSettingsUpdate,
    request: Request,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    org = await db.get(Organization, current_user.organization_id)
    if not org:
        raise HTTPException(status_code=404, detail="Organization not found")

    if "slack_webhook_url" in payload.model_fields_set:
        if payload.slack_webhook_url:
            try:
                safe_url, _ = await async_validate_public_https_url(
                    payload.slack_webhook_url,
                    resolve_dns=True,
                )
            except ValueError as exc:
                raise HTTPException(status_code=422, detail=str(exc))
            org.slack_webhook_url = safe_url
        else:
            org.slack_webhook_url = None
    if "notification_email" in payload.model_fields_set:
        org.notification_email = payload.notification_email
    if payload.notify_on_complete is not None:
        org.notify_on_complete = payload.notify_on_complete

    db.add(org)
    await record_activity(
        db,
        organization_id=current_user.organization_id,
        actor_id=current_user.id,
        actor_email=current_user.email,
        action="organization.settings_updated",
        resource_type="organization",
        resource_id=org.id,
        detail=f"Updated alert settings (notify_on_complete={org.notify_on_complete}).",
        request=request,
    )
    await db.commit()
    await db.refresh(org)
    return _serialize_org_settings(org)


@router.get(
    "/activity",
    response_model=List[OrgActivityLog],
    summary="List organization security & compliance activity logs (Admin only)",
)
async def list_organization_activity(
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=50, ge=1, le=200),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    offset = (page - 1) * limit
    stmt = (
        select(OrgActivityLog)
        .where(OrgActivityLog.organization_id == current_user.organization_id)
        .order_by(OrgActivityLog.created_at.desc(), OrgActivityLog.id.desc())
        .offset(offset)
        .limit(limit)
    )
    return (await db.execute(stmt)).scalars().all()
