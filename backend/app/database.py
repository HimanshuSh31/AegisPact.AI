from typing import AsyncGenerator
from sqlalchemy import event
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession
from sqlalchemy.orm import sessionmaker
from sqlmodel import SQLModel
from app.config import settings

_is_sqlite = settings.DATABASE_URL.startswith("sqlite")

# Create database engine with pool hardening on Postgres/network DBs
_engine_kwargs = {"echo": False, "future": True}
if not _is_sqlite:
    _engine_kwargs.update(
        pool_pre_ping=True,
        pool_recycle=1800,
        pool_size=settings.DB_POOL_SIZE,
        max_overflow=settings.DB_MAX_OVERFLOW,
    )

engine = create_async_engine(settings.DATABASE_URL, **_engine_kwargs)

if _is_sqlite:
    @event.listens_for(engine.sync_engine, "connect")
    def _enable_sqlite_fk_pragma(dbapi_conn, _connection_record):
        cursor = dbapi_conn.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

# Async session factory
async_session_maker = sessionmaker(
    engine, class_=AsyncSession, expire_on_commit=False
)

# FastAPI Dependency for db session (avoids redundant commits on read-only queries)
async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with async_session_maker() as session:
        try:
            yield session
            if session.new or session.dirty or session.deleted:
                await session.commit()
            else:
                await session.rollback()
        except Exception:
            await session.rollback()
            raise
        finally:
            await session.close()

# DB Initialization
async def init_db() -> None:
    async with engine.begin() as conn:
        # Import models so they are registered on SQLModel.metadata
        from app import models  # noqa
        await conn.run_sync(SQLModel.metadata.create_all)

        # Self-healing migration for legacy schemas (dialect-aware for SQLite & PostgreSQL)
        def upgrade_schema(sync_conn):
            from sqlalchemy import inspect, text
            inspector = inspect(sync_conn)
            is_pg = sync_conn.dialect.name == "postgresql"
            bool_false = "FALSE" if is_pg else "0"
            bool_true = "TRUE" if is_pg else "1"
            ts_type = "TIMESTAMP" if is_pg else "DATETIME"
            pk_type = "SERIAL PRIMARY KEY" if is_pg else "INTEGER PRIMARY KEY AUTOINCREMENT"
            user_table_quoted = '"user"' if is_pg else "user"

            table_names = set(inspector.get_table_names())

            if "organization" in table_names:
                org_columns = [col["name"] for col in inspector.get_columns("organization")]
                if "slack_webhook_url" not in org_columns:
                    sync_conn.execute(text("ALTER TABLE organization ADD COLUMN slack_webhook_url TEXT"))
                if "notification_email" not in org_columns:
                    sync_conn.execute(text("ALTER TABLE organization ADD COLUMN notification_email VARCHAR(255)"))
                if "notify_on_complete" not in org_columns:
                    sync_conn.execute(text(f"ALTER TABLE organization ADD COLUMN notify_on_complete BOOLEAN DEFAULT {bool_true}"))

            # Check user session invalidation & RBAC columns
            if "user" in table_names:
                user_columns = [col["name"] for col in inspector.get_columns("user")]
                if "token_version" not in user_columns:
                    sync_conn.execute(text(f"ALTER TABLE {user_table_quoted} ADD COLUMN token_version INTEGER DEFAULT 1"))
                if "role" not in user_columns:
                    sync_conn.execute(text(f"ALTER TABLE {user_table_quoted} ADD COLUMN role VARCHAR(20) DEFAULT 'AUDITOR'"))
                    sync_conn.execute(text(f"UPDATE {user_table_quoted} SET role = 'ADMIN' WHERE is_admin = {bool_true}"))

            # Check document deduplication & index columns
            if "document" in table_names:
                doc_columns = [col["name"] for col in inspector.get_columns("document")]
                if "content_hash" not in doc_columns:
                    sync_conn.execute(text("ALTER TABLE document ADD COLUMN content_hash VARCHAR(64)"))

            # Check audit_job observability columns
            if "audit_job" in table_names:
                job_columns = [col["name"] for col in inspector.get_columns("audit_job")]
                if "error_message" not in job_columns:
                    sync_conn.execute(text("ALTER TABLE audit_job ADD COLUMN error_message TEXT"))
                if "telemetry" not in job_columns:
                    json_type = "JSON" if is_pg else "TEXT"
                    sync_conn.execute(text(f"ALTER TABLE audit_job ADD COLUMN telemetry {json_type}"))

            # Check audit_finding human override & remediation fields
            if "audit_finding" in table_names:
                columns = [col["name"] for col in inspector.get_columns("audit_finding")]
                if "remediation" not in columns:
                    sync_conn.execute(text("ALTER TABLE audit_finding ADD COLUMN remediation TEXT"))
                if "is_overridden" not in columns:
                    sync_conn.execute(text(f"ALTER TABLE audit_finding ADD COLUMN is_overridden BOOLEAN DEFAULT {bool_false}"))
                    sync_conn.execute(text("ALTER TABLE audit_finding ADD COLUMN overridden_status VARCHAR(50)"))
                    sync_conn.execute(text("ALTER TABLE audit_finding ADD COLUMN overridden_explanation TEXT"))
                    sync_conn.execute(text("ALTER TABLE audit_finding ADD COLUMN overridden_by_id INTEGER"))
                    sync_conn.execute(text(f"ALTER TABLE audit_finding ADD COLUMN overridden_at {ts_type}"))

            # Check compliance_framework tenant field
            if "compliance_framework" in table_names:
                fw_columns = [col["name"] for col in inspector.get_columns("compliance_framework")]
                if "organization_id" not in fw_columns:
                    sync_conn.execute(text("ALTER TABLE compliance_framework ADD COLUMN organization_id INTEGER"))

            # Check audit_schedule table and active/owner fields
            if "audit_schedule" not in table_names:
                sync_conn.execute(text(f"""
                    CREATE TABLE audit_schedule (
                        id {pk_type},
                        document_id INTEGER NOT NULL REFERENCES document(id),
                        framework_id INTEGER NOT NULL REFERENCES compliance_framework(id),
                        created_by_id INTEGER REFERENCES {user_table_quoted}(id),
                        cron_expression VARCHAR(100) DEFAULT '0 0 * * *',
                        is_active BOOLEAN DEFAULT {bool_true},
                        next_run_at {ts_type},
                        created_at {ts_type}
                    )
                """))
            else:
                sched_columns = [col["name"] for col in inspector.get_columns("audit_schedule")]
                if "is_active" not in sched_columns:
                    sync_conn.execute(text(f"ALTER TABLE audit_schedule ADD COLUMN is_active BOOLEAN DEFAULT {bool_true}"))
                if "created_by_id" not in sched_columns:
                    sync_conn.execute(text("ALTER TABLE audit_schedule ADD COLUMN created_by_id INTEGER"))

            # Check org_activity_log table
            if "org_activity_log" not in table_names:
                sync_conn.execute(text(f"""
                    CREATE TABLE org_activity_log (
                        id {pk_type},
                        organization_id INTEGER NOT NULL REFERENCES organization(id),
                        actor_id INTEGER REFERENCES {user_table_quoted}(id),
                        actor_email VARCHAR(255) NOT NULL,
                        action VARCHAR(100) NOT NULL,
                        resource_type VARCHAR(100) NOT NULL,
                        resource_id VARCHAR(100),
                        detail TEXT,
                        ip_address VARCHAR(64),
                        created_at {ts_type}
                    )
                """))

            # Ensure helpful secondary indexes exist on pre-existing schemas
            for idx_sql in (
                "CREATE INDEX IF NOT EXISTS ix_document_content_hash ON document (content_hash)",
                "CREATE INDEX IF NOT EXISTS ix_document_status ON document (status)",
                "CREATE INDEX IF NOT EXISTS ix_document_created_at ON document (created_at)",
                "CREATE INDEX IF NOT EXISTS ix_audit_job_status ON audit_job (status)",
                "CREATE INDEX IF NOT EXISTS ix_audit_job_started_at ON audit_job (started_at)",
                "CREATE INDEX IF NOT EXISTS ix_audit_schedule_active_next ON audit_schedule (is_active, next_run_at)",
                "CREATE INDEX IF NOT EXISTS ix_org_activity_log_org_created ON org_activity_log (organization_id, created_at)",
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_compliance_framework_global_name ON compliance_framework (name) WHERE organization_id IS NULL",
            ):
                sync_conn.execute(text(idx_sql))

        await conn.run_sync(upgrade_schema)
