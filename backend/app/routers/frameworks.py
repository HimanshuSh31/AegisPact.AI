from typing import List
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import or_, select

from app.activity import record_activity
from app.auth import get_current_user, require_admin
from app.database import get_db
from app.deps import limiter
from app.models import AuditJob, AuditSchedule, ComplianceFramework, FrameworkCreate, FrameworkUpdate, User
from app.seed import seed_starter_frameworks

router = APIRouter(prefix="/frameworks", tags=["Frameworks"])


@router.post(
    "",
    response_model=ComplianceFramework,
    status_code=status.HTTP_201_CREATED,
    summary="Create a compliance policy framework",
)
@limiter.limit("30/minute")
async def create_framework(
    request: Request,
    response: Response,
    framework_data: FrameworkCreate,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    if not framework_data.rules:
        raise HTTPException(status_code=400, detail="Framework must contain at least one compliance rule.")

    dup_stmt = select(ComplianceFramework).where(
        ComplianceFramework.name == framework_data.name,
        or_(
            ComplianceFramework.organization_id == current_user.organization_id,
            ComplianceFramework.organization_id.is_(None),
        ),
    )
    if (await db.execute(dup_stmt)).scalar_one_or_none():
        raise HTTPException(status_code=400, detail="A compliance framework with this name already exists.")

    try:
        framework = ComplianceFramework(
            name=framework_data.name,
            description=framework_data.description,
            organization_id=current_user.organization_id,
            rules=framework_data.rules,
        )
        db.add(framework)
        await db.flush()
        await record_activity(
            db,
            organization_id=current_user.organization_id,
            actor_id=current_user.id,
            actor_email=current_user.email,
            action="framework.created",
            resource_type="framework",
            resource_id=framework.id,
            detail=f"Created framework '{framework.name}' ({len(framework.rules)} rules).",
            request=request,
        )
        await db.commit()
        await db.refresh(framework)
        return framework
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status_code=400, detail="A compliance framework with this name already exists.")


@router.post(
    "/seed-defaults",
    summary="Ensure built-in compliance framework templates are available (Admin only)",
)
async def seed_default_frameworks_endpoint(
    request: Request,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    created = await seed_starter_frameworks(db)
    await record_activity(
        db,
        organization_id=current_user.organization_id,
        actor_id=current_user.id,
        actor_email=current_user.email,
        action="framework.seeded_defaults",
        resource_type="framework",
        detail=f"Ensured global starter templates ({created} created).",
        request=request,
    )
    await db.commit()
    return {"status": "success", "created": created}


@router.get(
    "",
    response_model=List[ComplianceFramework],
    summary="List compliance frameworks (paginated)",
)
@limiter.limit("60/minute")
async def list_frameworks(
    request: Request,
    response: Response,
    page: int = Query(default=1, ge=1, description="Page number"),
    limit: int = Query(default=20, ge=1, le=100, description="Results per page"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    offset = (page - 1) * limit
    stmt = (
        select(ComplianceFramework)
        .where(
            or_(
                ComplianceFramework.organization_id == current_user.organization_id,
                ComplianceFramework.organization_id.is_(None),
            )
        )
        .order_by(ComplianceFramework.id.asc())
        .offset(offset)
        .limit(limit)
    )
    frameworks = (await db.execute(stmt)).scalars().all()
    response.headers["X-Page"] = str(page)
    response.headers["X-Limit"] = str(limit)
    return frameworks


@router.put(
    "/{id}",
    response_model=ComplianceFramework,
    summary="Update a compliance framework",
)
async def update_framework(
    id: int,
    payload: FrameworkUpdate,
    request: Request,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    fw = await db.get(ComplianceFramework, id)
    if not fw:
        raise HTTPException(status_code=404, detail="Framework not found")
    if fw.organization_id != current_user.organization_id:
        raise HTTPException(status_code=403, detail="Not authorized to modify this framework")

    if payload.name is not None and payload.name != fw.name:
        dup_stmt = select(ComplianceFramework).where(
            ComplianceFramework.name == payload.name,
            ComplianceFramework.id != id,
            or_(
                ComplianceFramework.organization_id == current_user.organization_id,
                ComplianceFramework.organization_id.is_(None),
            ),
        )
        if (await db.execute(dup_stmt)).scalar_one_or_none():
            raise HTTPException(status_code=400, detail="A compliance framework with this name already exists.")
        fw.name = payload.name
    if payload.description is not None:
        fw.description = payload.description
    if payload.rules is not None:
        if not payload.rules:
            raise HTTPException(status_code=400, detail="Rules list cannot be empty")
        fw.rules = payload.rules

    try:
        db.add(fw)
        await record_activity(
            db,
            organization_id=current_user.organization_id,
            actor_id=current_user.id,
            actor_email=current_user.email,
            action="framework.updated",
            resource_type="framework",
            resource_id=fw.id,
            detail=f"Updated framework '{fw.name}'.",
            request=request,
        )
        await db.commit()
        await db.refresh(fw)
        return fw
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status_code=400, detail="A compliance framework with this name already exists.")


@router.delete(
    "/{id}",
    summary="Delete a compliance framework",
)
async def delete_framework(
    id: int,
    request: Request,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    fw = await db.get(ComplianceFramework, id)
    if not fw:
        raise HTTPException(status_code=404, detail="Framework not found")
    if fw.organization_id != current_user.organization_id:
        raise HTTPException(status_code=403, detail="Not authorized to delete this framework")

    jobs_stmt = select(AuditJob).where(AuditJob.framework_id == id)
    if (await db.execute(jobs_stmt)).scalars().first():
        raise HTTPException(status_code=400, detail="Cannot delete framework currently referenced by audit jobs.")

    sched_stmt = select(AuditSchedule).where(AuditSchedule.framework_id == id)
    if (await db.execute(sched_stmt)).scalars().first():
        raise HTTPException(status_code=400, detail="Cannot delete framework currently referenced by audit schedules.")

    fw_name = fw.name
    try:
        await db.delete(fw)
        await record_activity(
            db,
            organization_id=current_user.organization_id,
            actor_id=current_user.id,
            actor_email=current_user.email,
            action="framework.deleted",
            resource_type="framework",
            resource_id=id,
            detail=f"Deleted framework '{fw_name}'.",
            request=request,
        )
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status_code=409, detail="Cannot delete framework because it is referenced by audit jobs or schedules.")
    return {"status": "success", "message": f"Framework #{id} deleted successfully."}
