from typing import AsyncGenerator
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession
from sqlalchemy.orm import sessionmaker
from sqlmodel import SQLModel
from app.config import settings

# Create database engine
engine = create_async_engine(
    settings.DATABASE_URL,
    echo=False,
    future=True
)

# Async session factory
async_session_maker = sessionmaker(
    engine, class_=AsyncSession, expire_on_commit=False
)

# FastAPI Dependency for db session
async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with async_session_maker() as session:
        try:
            yield session
            await session.commit()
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

            # Check user session invalidation column
            if "user" in table_names:
                user_columns = [col["name"] for col in inspector.get_columns("user")]
                if "token_version" not in user_columns:
                    sync_conn.execute(text(f"ALTER TABLE {user_table_quoted} ADD COLUMN token_version INTEGER DEFAULT 1"))

            # Check audit_finding human override fields
            if "audit_finding" in table_names:
                columns = [col["name"] for col in inspector.get_columns("audit_finding")]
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

            # Check audit_schedule table and active toggle
            if "audit_schedule" not in table_names:
                sync_conn.execute(text(f"""
                    CREATE TABLE audit_schedule (
                        id {pk_type},
                        document_id INTEGER NOT NULL,
                        framework_id INTEGER NOT NULL,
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
                
        await conn.run_sync(upgrade_schema)
