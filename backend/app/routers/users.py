import asyncio
from typing import List
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select

from app.activity import record_activity
from app.auth import get_password_hash, require_admin
from app.database import get_db
from app.deps import limiter
from app.models import TeamMemberCreate, TeamMemberUpdate, User, UserRead, UserRole

router = APIRouter(prefix="/users", tags=["Users"])


@router.get(
    "",
    response_model=List[UserRead],
    summary="List users in the current organization (Admin only)",
)
@limiter.limit("60/minute")
async def list_organization_users(
    request: Request,
    response: Response,
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=20, ge=1, le=100),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    offset = (page - 1) * limit
    stmt = (
        select(User)
        .where(User.organization_id == current_user.organization_id)
        .order_by(User.id.asc())
        .offset(offset)
        .limit(limit)
    )
    users = (await db.execute(stmt)).scalars().all()
    response.headers["X-Page"] = str(page)
    response.headers["X-Limit"] = str(limit)
    return users


@router.post(
    "",
    response_model=UserRead,
    status_code=status.HTTP_201_CREATED,
    summary="Create a team member inside the current organization (Admin only)",
)
@limiter.limit("20/minute")
async def create_organization_user(
    request: Request,
    response: Response,
    member_data: TeamMemberCreate,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    existing = (await db.execute(select(User).where(User.email == member_data.email))).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=400, detail="Email already registered")

    resolved_role = UserRole.ADMIN if member_data.is_admin else (member_data.role or UserRole.AUDITOR)
    resolved_is_admin = resolved_role == UserRole.ADMIN
    user_pw_hash = await asyncio.to_thread(get_password_hash, member_data.password)
    try:
        user = User(
            email=member_data.email,
            hashed_password=user_pw_hash,
            full_name=member_data.full_name,
            organization_id=current_user.organization_id,
            is_admin=resolved_is_admin,
            role=resolved_role,
            is_active=True,
        )
        db.add(user)
        await db.flush()

        await record_activity(
            db,
            organization_id=current_user.organization_id,
            actor_id=current_user.id,
            actor_email=current_user.email,
            action="team.member_created",
            resource_type="user",
            resource_id=user.id,
            detail=f"Added {user.email} with role {resolved_role.value}.",
            request=request,
        )

        await db.commit()
        await db.refresh(user)
        return user
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status_code=400, detail="Email already registered")


@router.patch(
    "/{id}",
    response_model=UserRead,
    summary="Update a team member's active status or admin role (Admin only)",
)
async def update_organization_user(
    id: int,
    payload: TeamMemberUpdate,
    request: Request,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    target = await db.get(User, id)
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    if target.organization_id != current_user.organization_id:
        raise HTTPException(status_code=403, detail="Not authorized to modify users outside your organization")

    if target.id == current_user.id:
        if payload.is_active is False:
            raise HTTPException(status_code=400, detail="Admins cannot deactivate their own account.")
        if payload.is_admin is False or (payload.role is not None and payload.role != UserRole.ADMIN):
            raise HTTPException(status_code=400, detail="Admins cannot remove their own administrator role.")

    if payload.is_active is not None:
        target.is_active = payload.is_active
    if payload.role is not None:
        target.role = payload.role
        target.is_admin = payload.role == UserRole.ADMIN
    elif payload.is_admin is not None:
        target.is_admin = payload.is_admin
        target.role = UserRole.ADMIN if payload.is_admin else UserRole.AUDITOR

    db.add(target)
    await record_activity(
        db,
        organization_id=current_user.organization_id,
        actor_id=current_user.id,
        actor_email=current_user.email,
        action="team.member_updated",
        resource_type="user",
        resource_id=target.id,
        detail=f"Updated {target.email}: role={target.role.value}, active={target.is_active}.",
        request=request,
    )
    await db.commit()
    await db.refresh(target)
    return target
