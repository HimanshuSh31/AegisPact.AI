"""Enterprise enhancements: org notification settings, activity log, remediation, schedule owner

Revision ID: 0002_enterprise_enhancements
Revises: 0001_initial_schema
Create Date: 2027-01-01 00:00:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0002_enterprise_enhancements"
down_revision: Union[str, None] = "0001_initial_schema"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())
    is_pg = bind.dialect.name == "postgresql"

    if "organization" in tables:
        org_cols = {c["name"] for c in inspector.get_columns("organization")}
        with op.batch_alter_table("organization") as batch_op:
            if "slack_webhook_url" not in org_cols:
                batch_op.add_column(sa.Column("slack_webhook_url", sa.String(), nullable=True))
            if "notification_email" not in org_cols:
                batch_op.add_column(sa.Column("notification_email", sa.String(), nullable=True))
            if "notify_on_complete" not in org_cols:
                batch_op.add_column(
                    sa.Column("notify_on_complete", sa.Boolean(), nullable=False, server_default=sa.true())
                )

    if "audit_finding" in tables:
        finding_cols = {c["name"] for c in inspector.get_columns("audit_finding")}
        if "remediation" not in finding_cols:
            with op.batch_alter_table("audit_finding") as batch_op:
                batch_op.add_column(sa.Column("remediation", sa.Text(), nullable=True))

    if "audit_schedule" in tables:
        sched_cols = {c["name"] for c in inspector.get_columns("audit_schedule")}
        if "created_by_id" not in sched_cols:
            with op.batch_alter_table("audit_schedule") as batch_op:
                batch_op.add_column(sa.Column("created_by_id", sa.Integer(), nullable=True))
                batch_op.create_foreign_key("fk_audit_schedule_created_by_id", "user", ["created_by_id"], ["id"])

    if "org_activity_log" not in tables:
        op.create_table(
            "org_activity_log",
            sa.Column("id", sa.Integer(), primary_key=True, nullable=False),
            sa.Column("organization_id", sa.Integer(), sa.ForeignKey("organization.id"), nullable=False),
            sa.Column("actor_id", sa.Integer(), sa.ForeignKey("user.id"), nullable=True),
            sa.Column("actor_email", sa.String(), nullable=False),
            sa.Column("action", sa.String(), nullable=False),
            sa.Column("resource_type", sa.String(), nullable=False),
            sa.Column("resource_id", sa.String(), nullable=True),
            sa.Column("detail", sa.Text(), nullable=True),
            sa.Column("ip_address", sa.String(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False),
        )
        op.create_index("ix_org_activity_log_organization_id", "org_activity_log", ["organization_id"])
        op.create_index("ix_org_activity_log_actor_id", "org_activity_log", ["actor_id"])
        op.create_index("ix_org_activity_log_action", "org_activity_log", ["action"])
        op.create_index("ix_org_activity_log_created_at", "org_activity_log", ["created_at"])
        op.create_index("ix_org_activity_log_org_created", "org_activity_log", ["organization_id", "created_at"])
    else:
        existing_idx = {idx["name"] for idx in inspector.get_indexes("org_activity_log")}
        if "ix_org_activity_log_actor_id" not in existing_idx:
            op.create_index("ix_org_activity_log_actor_id", "org_activity_log", ["actor_id"])
        if "ix_org_activity_log_org_created" not in existing_idx:
            op.create_index("ix_org_activity_log_org_created", "org_activity_log", ["organization_id", "created_at"])

    if "compliance_framework" in tables:
        existing_fw_idx = {idx["name"] for idx in inspector.get_indexes("compliance_framework")}
        if "uq_compliance_framework_global_name" not in existing_fw_idx:
            if is_pg:
                op.execute(
                    "CREATE UNIQUE INDEX IF NOT EXISTS uq_compliance_framework_global_name "
                    "ON compliance_framework (name) WHERE organization_id IS NULL"
                )
            else:
                op.create_index(
                    "uq_compliance_framework_global_name",
                    "compliance_framework",
                    ["name"],
                    unique=True,
                    sqlite_where=sa.text("organization_id IS NULL"),
                )


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if "compliance_framework" in tables:
        existing_fw_idx = {idx["name"] for idx in inspector.get_indexes("compliance_framework")}
        if "uq_compliance_framework_global_name" in existing_fw_idx:
            op.drop_index("uq_compliance_framework_global_name", table_name="compliance_framework")

    if "org_activity_log" in tables:
        op.drop_table("org_activity_log")

    if "audit_schedule" in tables:
        sched_cols = {c["name"] for c in inspector.get_columns("audit_schedule")}
        if "created_by_id" in sched_cols:
            fks = {fk.get("name") for fk in inspector.get_foreign_keys("audit_schedule")}
            with op.batch_alter_table("audit_schedule") as batch_op:
                if "fk_audit_schedule_created_by_id" in fks:
                    batch_op.drop_constraint("fk_audit_schedule_created_by_id", type_="foreignkey")
                batch_op.drop_column("created_by_id")

    if "audit_finding" in tables:
        finding_cols = {c["name"] for c in inspector.get_columns("audit_finding")}
        if "remediation" in finding_cols:
            with op.batch_alter_table("audit_finding") as batch_op:
                batch_op.drop_column("remediation")

    if "organization" in tables:
        org_cols = {c["name"] for c in inspector.get_columns("organization")}
        with op.batch_alter_table("organization") as batch_op:
            if "notify_on_complete" in org_cols:
                batch_op.drop_column("notify_on_complete")
            if "notification_email" in org_cols:
                batch_op.drop_column("notification_email")
            if "slack_webhook_url" in org_cols:
                batch_op.drop_column("slack_webhook_url")
