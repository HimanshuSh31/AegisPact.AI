from typing import List
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select

from app.activity import record_activity
from app.auth import get_current_user, require_admin
from app.database import get_db
from app.models import (
    OrgActivityLog,
    Organization,
    OrganizationSettingsRead,
    OrganizationSettingsUpdate,
    User,
)

router = APIRouter(tags=["Organization"])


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
    return org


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
        org.slack_webhook_url = payload.slack_webhook_url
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
    return org


@router.get(
    "/activity",
    response_model=List[OrgActivityLog],
    summary="List organization security & compliance activity logs",
)
async def list_organization_activity(
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=50, ge=1, le=200),
    current_user: User = Depends(get_current_user),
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
