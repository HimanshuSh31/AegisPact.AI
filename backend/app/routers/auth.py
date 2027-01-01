import asyncio
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.security import OAuth2PasswordRequestForm
from jose import JWTError, jwt
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select

from app.activity import record_activity
from app.auth import (
    claim_token_revocation,
    clear_login_failures,
    create_access_token,
    create_refresh_token,
    get_current_user,
    get_dummy_password_hash,
    get_password_hash,
    is_account_locked,
    is_token_revoked,
    issue_stream_ticket,
    needs_password_rehash,
    record_login_failure,
    revoke_token,
    verify_password,
)
from app.config import settings
from app.database import get_db
from app.deps import limiter, verify_cookie_origin
from app.logger import get_logger
from app.models import (
    AuditJob,
    Document,
    Organization,
    PasswordChangeRequest,
    Token,
    User,
    UserCreate,
    UserRead,
    UserRole,
)

log = get_logger(__name__)
router = APIRouter(prefix="/auth", tags=["Auth"])


@router.post(
    "/register",
    response_model=UserRead,
    status_code=status.HTTP_201_CREATED,
    summary="Register a new user",
)
@limiter.limit("10/minute")
async def register(
    request: Request,
    response: Response,
    user_data: UserCreate,
    db: AsyncSession = Depends(get_db),
):
    stmt = select(User).where(User.email == user_data.email)
    existing_user = (await db.execute(stmt)).scalar_one_or_none()
    if existing_user:
        raise HTTPException(status_code=400, detail="Email already registered")

    org_stmt = select(Organization).where(Organization.name == user_data.organization_name)
    existing_org = (await db.execute(org_stmt)).scalar_one_or_none()
    if existing_org:
        raise HTTPException(
            status_code=400,
            detail="Organization already exists. Please choose a different organization name.",
        )

    try:
        org = Organization(name=user_data.organization_name)
        db.add(org)
        await db.flush()

        hashed_pw = await asyncio.to_thread(get_password_hash, user_data.password)
        user = User(
            email=user_data.email,
            hashed_password=hashed_pw,
            full_name=user_data.full_name,
            organization_id=org.id,
            is_admin=True,
            role=UserRole.ADMIN,
        )
        db.add(user)
        await db.flush()

        await record_activity(
            db,
            organization_id=org.id,
            actor_id=user.id,
            actor_email=user.email,
            action="user.registered",
            resource_type="organization",
            resource_id=org.id,
            detail=f"Organization '{org.name}' initialized by {user.email}.",
            request=request,
        )

        await db.commit()
        await db.refresh(user)
        return user
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status_code=400, detail="Email or organization already registered.")


@router.post(
    "/token",
    response_model=Token,
    summary="Login and obtain a JWT access token",
)
@limiter.limit("10/minute")
async def login_for_access_token(
    request: Request,
    response: Response,
    form_data: OAuth2PasswordRequestForm = Depends(),
    db: AsyncSession = Depends(get_db),
):
    normalized_email = form_data.username.strip().lower()
    if await is_account_locked(normalized_email):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many failed login attempts. Please wait and try again.",
        )

    stmt = select(User).where(User.email == normalized_email)
    user = (await db.execute(stmt)).scalar_one_or_none()
    pw_hash = user.hashed_password if user else get_dummy_password_hash()
    pw_valid = await asyncio.to_thread(verify_password, form_data.password, pw_hash)
    if not user or not pw_valid:
        await record_login_failure(normalized_email)
        if user:
            await record_activity(
                db,
                organization_id=user.organization_id,
                actor_id=user.id,
                actor_email=user.email,
                action="auth.login_failed",
                resource_type="user",
                resource_id=user.id,
                detail="Invalid password attempt.",
                request=request,
            )
            await db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User account is disabled",
        )
    await clear_login_failures(normalized_email)
    if needs_password_rehash(user.hashed_password):
        user.hashed_password = await asyncio.to_thread(get_password_hash, form_data.password)
        db.add(user)

    await record_activity(
        db,
        organization_id=user.organization_id,
        actor_id=user.id,
        actor_email=user.email,
        action="auth.login_succeeded",
        resource_type="user",
        resource_id=user.id,
        detail="User signed in.",
        request=request,
    )
    await db.commit()

    access_token = create_access_token(data={"sub": user.email, "user_id": user.id, "tv": user.token_version})
    refresh_token = create_refresh_token(data={"sub": user.email, "user_id": user.id, "tv": user.token_version})

    response.set_cookie(
        key="refresh_token",
        value=refresh_token,
        httponly=True,
        max_age=7 * 24 * 60 * 60,
        expires=7 * 24 * 60 * 60,
        samesite=settings.COOKIE_SAMESITE,
        secure=settings.COOKIE_SECURE,
    )
    return {"access_token": access_token, "token_type": "bearer"}


@router.get(
    "/me",
    response_model=UserRead,
    summary="Get authenticated user profile",
)
async def get_auth_me(current_user: User = Depends(get_current_user)):
    return current_user


@router.post(
    "/refresh",
    response_model=Token,
    summary="Refresh access token using HTTP-only cookie",
)
@limiter.limit("20/minute")
async def refresh_access_token(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    verify_cookie_origin(request)
    refresh_token = request.cookies.get("refresh_token")
    if not refresh_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token missing",
        )
    try:
        payload = jwt.decode(refresh_token, settings.JWT_SECRET, algorithms=[settings.JWT_ALGORITHM])
        email: str = payload.get("sub")
        user_id: int = payload.get("user_id")
        token_type: str = payload.get("type")
        jti = payload.get("jti")
        exp = payload.get("exp")
        token_ver = payload.get("tv")
        if email is None or user_id is None or token_type != "refresh" or token_ver is None or await is_token_revoked(jti):
            raise HTTPException(status_code=401, detail="Invalid refresh token")
    except JWTError:
        raise HTTPException(status_code=401, detail="Expired or invalid refresh token")

    stmt = select(User).where(User.id == user_id)
    user = (await db.execute(stmt)).scalar_one_or_none()
    if not user or not user.is_active:
        raise HTTPException(status_code=401, detail="User not found or inactive")
    if token_ver != user.token_version:
        raise HTTPException(status_code=401, detail="Session invalidated; please log in again")

    claimed = await claim_token_revocation(jti, exp)
    if not claimed:
        log.warning("refresh_token_reuse_detected", user_id=user.id, jti=jti)
        raise HTTPException(status_code=401, detail="Refresh token already used or revoked")

    new_access_token = create_access_token(data={"sub": user.email, "user_id": user.id, "tv": user.token_version})
    new_refresh_token = create_refresh_token(data={"sub": user.email, "user_id": user.id, "tv": user.token_version})

    response.set_cookie(
        key="refresh_token",
        value=new_refresh_token,
        httponly=True,
        max_age=7 * 24 * 60 * 60,
        expires=7 * 24 * 60 * 60,
        samesite=settings.COOKIE_SAMESITE,
        secure=settings.COOKIE_SECURE,
    )
    return {"access_token": new_access_token, "token_type": "bearer"}


@router.post(
    "/logout",
    summary="Logout user and clear refresh token cookie",
)
async def logout_user(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    verify_cookie_origin(request)
    actor_user_id = None
    refresh_token = request.cookies.get("refresh_token")
    if refresh_token:
        try:
            payload = jwt.decode(refresh_token, settings.JWT_SECRET, algorithms=[settings.JWT_ALGORITHM])
            actor_user_id = actor_user_id or payload.get("user_id")
            await revoke_token(payload.get("jti"), payload.get("exp"))
        except JWTError:
            pass

    auth_header = request.headers.get("Authorization", "")
    if auth_header.lower().startswith("bearer "):
        access_token = auth_header.split(" ", 1)[1].strip()
        try:
            payload = jwt.decode(access_token, settings.JWT_SECRET, algorithms=[settings.JWT_ALGORITHM])
            actor_user_id = actor_user_id or payload.get("user_id")
            await revoke_token(payload.get("jti"), payload.get("exp"))
        except JWTError:
            pass

    if actor_user_id:
        user_record = await db.get(User, actor_user_id)
        if user_record:
            await record_activity(
                db,
                organization_id=user_record.organization_id,
                actor_id=user_record.id,
                actor_email=user_record.email,
                action="auth.logout",
                resource_type="user",
                resource_id=user_record.id,
                detail="User signed out.",
                request=request,
            )
            await db.commit()

    response.delete_cookie(
        key="refresh_token",
        httponly=True,
        samesite=settings.COOKIE_SAMESITE,
        secure=settings.COOKIE_SECURE,
    )
    return {"detail": "Logged out successfully"}


@router.post(
    "/change-password",
    summary="Update current user's password",
)
@limiter.limit("10/minute")
async def change_password(
    request: Request,
    response: Response,
    payload: PasswordChangeRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    verify_cookie_origin(request)
    current_ok = await asyncio.to_thread(verify_password, payload.current_password, current_user.hashed_password)
    if not current_ok:
        raise HTTPException(status_code=400, detail="Current password is incorrect.")
    if payload.current_password == payload.new_password:
        raise HTTPException(status_code=400, detail="New password must differ from current password.")

    user_record = await db.get(User, current_user.id)
    if not user_record:
        raise HTTPException(status_code=401, detail="Could not validate credentials")

    old_refresh = request.cookies.get("refresh_token")
    if old_refresh:
        try:
            ref_payload = jwt.decode(old_refresh, settings.JWT_SECRET, algorithms=[settings.JWT_ALGORITHM])
            await revoke_token(ref_payload.get("jti"), ref_payload.get("exp"))
        except JWTError:
            pass

    auth_header = request.headers.get("Authorization", "")
    if auth_header.lower().startswith("bearer "):
        raw_access = auth_header.split(" ", 1)[1].strip()
        try:
            acc_payload = jwt.decode(raw_access, settings.JWT_SECRET, algorithms=[settings.JWT_ALGORITHM])
            await revoke_token(acc_payload.get("jti"), acc_payload.get("exp"))
        except JWTError:
            pass

    user_record.hashed_password = await asyncio.to_thread(get_password_hash, payload.new_password)
    user_record.token_version = (user_record.token_version or 1) + 1
    db.add(user_record)

    await record_activity(
        db,
        organization_id=user_record.organization_id,
        actor_id=user_record.id,
        actor_email=user_record.email,
        action="auth.password_changed",
        resource_type="user",
        resource_id=user_record.id,
        detail="User updated password and rotated sessions.",
        request=request,
    )

    await db.commit()
    await db.refresh(user_record)

    new_access_token = create_access_token(
        data={"sub": user_record.email, "user_id": user_record.id, "tv": user_record.token_version}
    )
    new_refresh_token = create_refresh_token(
        data={"sub": user_record.email, "user_id": user_record.id, "tv": user_record.token_version}
    )
    response.set_cookie(
        key="refresh_token",
        value=new_refresh_token,
        httponly=True,
        max_age=7 * 24 * 60 * 60,
        expires=7 * 24 * 60 * 60,
        samesite=settings.COOKIE_SAMESITE,
        secure=settings.COOKIE_SECURE,
    )
    return {
        "status": "success",
        "message": "Password updated successfully.",
        "access_token": new_access_token,
        "token_type": "bearer",
    }


@router.post(
    "/stream-ticket",
    summary="Issue short-lived single-use ticket for SSE or WebSocket authentication",
)
@limiter.limit("30/minute")
async def create_stream_ticket(
    request: Request,
    response: Response,
    job_id: int = Query(..., ge=1),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    job = await db.get(AuditJob, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Audit Job not found")
    doc = await db.get(Document, job.document_id)
    if not doc or doc.organization_id != current_user.organization_id:
        raise HTTPException(status_code=403, detail="Not authorized to stream this audit job")
    ticket = await issue_stream_ticket(current_user, job_id, ttl_seconds=30)
    return {"ticket": ticket, "expires_in": 30}
