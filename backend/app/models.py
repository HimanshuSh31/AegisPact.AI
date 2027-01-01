import re
from datetime import datetime
from enum import Enum
from typing import List, Optional, Dict, Any
from pydantic import field_validator
from sqlalchemy import Index, UniqueConstraint
from sqlmodel import SQLModel, Field, Relationship, JSON, Column
from app.security_utils import validate_public_https_url
from app.time_utils import utc_now

# Status Enums
class JobStatus(str, Enum):
    PENDING = "PENDING"
    PROCESSING = "PROCESSING"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"

class FindingStatus(str, Enum):
    COMPLIANT = "COMPLIANT"
    NON_COMPLIANT = "NON_COMPLIANT"
    WARNING = "WARNING"
    NOT_APPLICABLE = "NOT_APPLICABLE"

class Severity(str, Enum):
    HIGH = "HIGH"
    MEDIUM = "MEDIUM"
    LOW = "LOW"
    INFO = "INFO"

class UserRole(str, Enum):
    ADMIN = "ADMIN"
    AUDITOR = "AUDITOR"
    VIEWER = "VIEWER"

# Database Models
class Organization(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(index=True, unique=True)
    slack_webhook_url: Optional[str] = Field(default=None)
    notification_email: Optional[str] = Field(default=None)
    notify_on_complete: bool = Field(default=True)
    created_at: datetime = Field(default_factory=utc_now)

    # Relationships
    users: List["User"] = Relationship(back_populates="organization")
    documents: List["Document"] = Relationship(back_populates="organization")

class User(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    email: str = Field(index=True, unique=True, nullable=False)
    hashed_password: str = Field(nullable=False)
    full_name: str
    is_active: bool = Field(default=True)
    is_admin: bool = Field(default=False)
    role: UserRole = Field(default=UserRole.AUDITOR)
    token_version: int = Field(default=1)
    organization_id: int = Field(foreign_key="organization.id", index=True)
    created_at: datetime = Field(default_factory=utc_now)

    # Relationships
    organization: Organization = Relationship(back_populates="users")
    uploaded_documents: List["Document"] = Relationship(back_populates="uploader")
    audit_jobs: List["AuditJob"] = Relationship(back_populates="run_by")

class Document(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(index=True)
    file_path: str
    file_type: str
    size_bytes: int
    content_hash: Optional[str] = Field(default=None, index=True)
    organization_id: int = Field(foreign_key="organization.id", index=True)
    uploader_id: int = Field(foreign_key="user.id", index=True)
    created_at: datetime = Field(default_factory=utc_now, index=True)
    status: JobStatus = Field(default=JobStatus.PENDING, index=True)
    
    # Store parsed JSON layout maps and extracted tables
    # Structure: {"pages": [{"page_number": 1, "text": "...", "tables": [...]}]}
    parsing_result: Optional[Dict[str, Any]] = Field(default=None, sa_column=Column(JSON))

    # Relationships
    organization: Organization = Relationship(back_populates="documents")
    uploader: User = Relationship(back_populates="uploaded_documents")
    audit_jobs: List["AuditJob"] = Relationship(back_populates="document")

class ComplianceFramework(SQLModel, table=True):
    __tablename__ = "compliance_framework"  # pluralizing issue in SQLModel
    __table_args__ = (
        UniqueConstraint("organization_id", "name", name="uq_framework_org_name"),
    )
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(index=True)
    description: str
    organization_id: Optional[int] = Field(default=None, foreign_key="organization.id", index=True)
    created_at: datetime = Field(default_factory=utc_now)
    
    # Store the set of audit criteria rules/controls
    # Structure: [{"rule_id": "GDPR-Art6", "title": "Lawfulness of processing", "description": "Verify that consent or legitimate interest is explicitly outlined."}]
    rules: List[Dict[str, Any]] = Field(default=[], sa_column=Column(JSON))

    # Relationships
    audit_jobs: List["AuditJob"] = Relationship(back_populates="framework")

class AuditJob(SQLModel, table=True):
    __tablename__ = "audit_job"
    id: Optional[int] = Field(default=None, primary_key=True)
    document_id: int = Field(foreign_key="document.id", index=True)
    framework_id: int = Field(foreign_key="compliance_framework.id", index=True)
    status: JobStatus = Field(default=JobStatus.PENDING, index=True)
    score: Optional[float] = Field(default=0.0)  # Compliance Score (0-100%, None while pending/failed)
    started_at: datetime = Field(default_factory=utc_now, index=True)
    completed_at: Optional[datetime] = Field(default=None)
    run_by_id: int = Field(foreign_key="user.id", index=True)
    error_message: Optional[str] = Field(default=None)
    
    # Ragas evaluation outcomes and LLM telemetry stored directly on job metadata
    eval_result: Optional[Dict[str, Any]] = Field(default=None, sa_column=Column(JSON))
    telemetry: Optional[Dict[str, Any]] = Field(default=None, sa_column=Column(JSON))

    # Relationships
    document: Document = Relationship(back_populates="audit_jobs")
    framework: ComplianceFramework = Relationship(back_populates="audit_jobs")
    run_by: User = Relationship(back_populates="audit_jobs")
    findings: List["AuditFinding"] = Relationship(back_populates="audit_job")

class AuditFinding(SQLModel, table=True):
    __tablename__ = "audit_finding"
    id: Optional[int] = Field(default=None, primary_key=True)
    audit_job_id: int = Field(foreign_key="audit_job.id", index=True)
    rule_id: str = Field(index=True)  # References framework rule_id
    status: FindingStatus = Field(default=FindingStatus.COMPLIANT)
    clause_text: Optional[str] = Field(default=None)  # Extracted citation text from contract
    page_number: Optional[int] = Field(default=None)  # Citation page number
    explanation: str  # Legal auditor's reasoning
    remediation: Optional[str] = Field(default=None)  # Suggested redline / remediation guidance
    severity: Severity = Field(default=Severity.INFO)

    # Relationships
    audit_job: AuditJob = Relationship(back_populates="findings")

    # Human-in-the-loop overrides
    is_overridden: bool = Field(default=False)
    overridden_status: Optional[FindingStatus] = Field(default=None)
    overridden_explanation: Optional[str] = Field(default=None)
    overridden_by_id: Optional[int] = Field(default=None, foreign_key="user.id")
    overridden_at: Optional[datetime] = Field(default=None)


class OverrideAuditLog(SQLModel, table=True):
    __tablename__ = "override_audit_log"
    id: Optional[int] = Field(default=None, primary_key=True)
    audit_job_id: int = Field(foreign_key="audit_job.id", index=True)
    finding_id: int = Field(foreign_key="audit_finding.id", index=True)
    actor_id: int = Field(foreign_key="user.id", index=True)
    actor_email: str
    previous_status: FindingStatus
    new_status: FindingStatus
    previous_explanation: Optional[str] = Field(default=None)
    new_explanation: str
    created_at: datetime = Field(default_factory=utc_now, index=True)


class OrgActivityLog(SQLModel, table=True):
    __tablename__ = "org_activity_log"
    id: Optional[int] = Field(default=None, primary_key=True)
    organization_id: int = Field(foreign_key="organization.id", index=True)
    actor_id: Optional[int] = Field(default=None, foreign_key="user.id", index=True)
    actor_email: str
    action: str = Field(index=True)
    resource_type: str
    resource_id: Optional[str] = Field(default=None)
    detail: Optional[str] = Field(default=None)
    ip_address: Optional[str] = Field(default=None)
    created_at: datetime = Field(default_factory=utc_now, index=True)


# Pydantic schemas for request / response serialization
def _validate_rules_list(rules: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    if len(rules) > 100:
        raise ValueError("Framework cannot contain more than 100 rules.")
    seen_ids: set[str] = set()
    for idx, rule in enumerate(rules):
        if not isinstance(rule, dict):
            raise ValueError(f"Rule at index {idx} must be an object.")
        max_lens = {"rule_id": 100, "title": 300, "description": 2000}
        for required_key in ("rule_id", "title", "description"):
            val = rule.get(required_key)
            if not isinstance(val, str) or not val.strip():
                raise ValueError(f"Rule at index {idx} must include a non-empty '{required_key}' string.")
            if len(val.strip()) > max_lens[required_key]:
                raise ValueError(f"Rule '{required_key}' at index {idx} exceeds {max_lens[required_key]} characters.")
        rid = rule["rule_id"].strip()
        if rid in seen_ids:
            raise ValueError(f"Duplicate rule_id '{rid}' in framework rules.")
        seen_ids.add(rid)
    return rules


def _normalize_email(v: str) -> str:
    v = v.strip().lower()
    if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", v):
        raise ValueError("Invalid email address format.")
    return v


def _validate_password_strength(v: str) -> str:
    if len(v) < 8:
        raise ValueError("Password must be at least 8 characters long.")
    if len(v) > 128:
        raise ValueError("Password must not exceed 128 characters.")
    return v


def _strip_non_empty(v: str) -> str:
    v = v.strip()
    if not v:
        raise ValueError("Field cannot be empty.")
    return v


class UserCreate(SQLModel):
    email: str
    password: str
    full_name: str
    organization_name: str

    @field_validator("email")
    @classmethod
    def _validate_email(cls, v: str) -> str:
        return _normalize_email(v)

    @field_validator("password")
    @classmethod
    def _validate_password(cls, v: str) -> str:
        return _validate_password_strength(v)

    @field_validator("full_name", "organization_name")
    @classmethod
    def _validate_non_empty(cls, v: str) -> str:
        return _strip_non_empty(v)


class TeamMemberCreate(SQLModel):
    email: str
    password: str
    full_name: str
    is_admin: bool = False
    role: Optional[UserRole] = None

    @field_validator("email")
    @classmethod
    def _validate_email(cls, v: str) -> str:
        return _normalize_email(v)

    @field_validator("password")
    @classmethod
    def _validate_password(cls, v: str) -> str:
        return _validate_password_strength(v)

    @field_validator("full_name")
    @classmethod
    def _validate_non_empty(cls, v: str) -> str:
        return _strip_non_empty(v)


class TeamMemberUpdate(SQLModel):
    is_active: Optional[bool] = None
    is_admin: Optional[bool] = None
    role: Optional[UserRole] = None


class PasswordChangeRequest(SQLModel):
    current_password: str
    new_password: str

    @field_validator("new_password")
    @classmethod
    def _validate_new_password(cls, v: str) -> str:
        return _validate_password_strength(v)


class OrganizationSettingsRead(SQLModel):
    id: int
    name: str
    slack_webhook_url: Optional[str] = None
    slack_webhook_configured: bool = False
    notification_email: Optional[str] = None
    notify_on_complete: bool = True


class OrganizationSettingsUpdate(SQLModel):
    slack_webhook_url: Optional[str] = None
    notification_email: Optional[str] = None
    notify_on_complete: Optional[bool] = None

    @field_validator("slack_webhook_url")
    @classmethod
    def _validate_webhook(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            return None
        return validate_public_https_url(cleaned, resolve_dns=False)

    @field_validator("notification_email")
    @classmethod
    def _validate_notif_email(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            return None
        return _normalize_email(cleaned)


class UserLogin(SQLModel):
    email: str
    password: str

class Token(SQLModel):
    access_token: str
    token_type: str

class TokenData(SQLModel):
    email: Optional[str] = None
    user_id: Optional[int] = None

class UserRead(SQLModel):
    id: int
    email: str
    full_name: str
    organization_id: int
    is_admin: bool
    is_active: bool = True
    role: UserRole = UserRole.AUDITOR

class OrganizationRead(SQLModel):
    id: int
    name: str

class DocumentRead(SQLModel):
    id: int
    name: str
    file_type: str
    size_bytes: int
    status: JobStatus
    created_at: datetime


class DocumentDetailRead(DocumentRead):
    organization_id: int
    uploader_id: int
    parsing_result: Optional[Dict[str, Any]] = None


class FrameworkCreate(SQLModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(min_length=1, max_length=2000)
    rules: List[Dict[str, Any]]

    @field_validator("name", "description")
    @classmethod
    def _validate_non_empty_fw(cls, v: str) -> str:
        return _strip_non_empty(v)

    @field_validator("rules")
    @classmethod
    def _validate_rules(cls, v: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        return _validate_rules_list(v)

class AuditJobCreate(SQLModel):
    document_id: int
    framework_id: int

class AuditJobBatchCreate(SQLModel):
    document_ids: List[int] = Field(min_length=1, max_length=50)
    framework_id: int

class AuditFindingOverride(SQLModel):
    status: FindingStatus
    explanation: str

    @field_validator("explanation")
    @classmethod
    def _validate_explanation(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Override explanation cannot be empty.")
        return v


class AuditSchedule(SQLModel, table=True):
    __tablename__ = "audit_schedule"
    __table_args__ = (
        Index("ix_audit_schedule_active_next", "is_active", "next_run_at"),
        UniqueConstraint("document_id", "framework_id", name="uq_schedule_doc_fw"),
    )
    id: Optional[int] = Field(default=None, primary_key=True)
    document_id: int = Field(foreign_key="document.id", index=True)
    framework_id: int = Field(foreign_key="compliance_framework.id", index=True)
    created_by_id: Optional[int] = Field(default=None, foreign_key="user.id")
    cron_expression: str = Field(default="0 0 * * *")  # cron scheduler string
    is_active: bool = Field(default=True)
    next_run_at: datetime = Field(default_factory=utc_now)
    created_at: datetime = Field(default_factory=utc_now)


class AuditScheduleCreate(SQLModel):
    document_id: int
    framework_id: int
    cron_expression: str = "0 0 * * *"


class AuditScheduleUpdate(SQLModel):
    cron_expression: Optional[str] = None
    is_active: Optional[bool] = None


class FrameworkUpdate(SQLModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    description: Optional[str] = Field(default=None, min_length=1, max_length=2000)
    rules: Optional[List[Dict[str, Any]]] = None

    @field_validator("name", "description")
    @classmethod
    def _validate_non_empty_opt(cls, v: Optional[str]) -> Optional[str]:
        if v is not None:
            return _strip_non_empty(v)
        return v

    @field_validator("rules")
    @classmethod
    def _validate_rules(cls, v: Optional[List[Dict[str, Any]]]) -> Optional[List[Dict[str, Any]]]:
        if v is not None:
            return _validate_rules_list(v)
        return v
