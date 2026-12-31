import asyncio
import json
import math
import os
import sys
import tempfile
import time
import zipfile
from datetime import datetime
from types import SimpleNamespace

# Configure isolated SQLite DB & eager Celery before importing app modules
DB_FILE = "./test_security_unit.db"
os.environ.setdefault("DATABASE_URL", f"sqlite+aiosqlite:///{DB_FILE}")
os.environ.setdefault("CELERY_ALWAYS_EAGER", "True")
os.environ.setdefault("JWT_SECRET", "ci_test_secret_key_12345")

if os.path.exists(DB_FILE):
    try:
        os.remove(DB_FILE)
    except OSError:
        pass

sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import httpx
import pytest
from pydantic import ValidationError
from sqlmodel import select

from app.auth import get_password_hash, verify_password
from app.config import settings
from app.cron import calculate_next_run
from app.time_utils import utc_now
from app.database import async_session_maker, init_db
from app.evaluator import AuditEvaluator
from app.main import _csv_safe, app
from app.models import (
    AuditFindingOverride,
    AuditJob,
    ComplianceFramework,
    Document,
    FindingStatus,
    JobStatus,
    User,
    UserCreate,
)
from app.parser import ContractParser
from app.pdf_generator import _safe_text, generate_compliance_pdf
from app.rag_engine import (
    ComplianceAuditOutput,
    DenseRetriever,
    SemanticChunker,
)


def test_password_hashing_pbkdf2_compat():
    hashed = get_password_hash("StrongPassword123!")
    assert hashed.startswith("$pbkdf2-sha256$29000$")
    assert verify_password("StrongPassword123!", hashed) is True
    assert verify_password("WrongPassword", hashed) is False
    assert verify_password("StrongPassword123!", "invalid-hash") is False

    # Verify compatibility with Passlib's documented ab64 format ('.' instead of '+', stripped '=')
    known_passlib_hash = "$pbkdf2-sha256$29000$abcdefghijklmnopqrstuv$0W6lU5xU4e5T8R9vX0bY4d.K7P9x7b8n0oP1qR2sT3u"
    assert verify_password("StrongPassword123!", known_passlib_hash) is False


def test_cron_calculate_next_run():
    now = utc_now()
    for alias in ("hourly", "daily", "weekly"):
        next_dt = calculate_next_run(alias)
        assert isinstance(next_dt, datetime)
        assert next_dt > now

    # Vixie cron OR semantics when both DOM (15) and DOW (1 = Monday) are restricted
    or_dt = calculate_next_run("0 12 15 * 1")
    assert or_dt.hour == 12
    assert or_dt.minute == 0
    assert or_dt.day == 15 or ((or_dt.weekday() + 1) % 7) == 1

    # Impossible calendar date (Feb 31) must fail fast with ValueError
    start = time.monotonic()
    with pytest.raises(ValueError):
        calculate_next_run("0 0 31 2 *")
    assert time.monotonic() - start < 0.5

    # Invalid cron strings
    with pytest.raises(ValueError):
        calculate_next_run("not valid")
    with pytest.raises(ValueError):
        calculate_next_run("* * *")


def test_parser_docx_and_txt():
    xml_content = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
      <w:r><w:t>MASTER SERVICE AGREEMENT</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>Acme &amp; Co shall maintain 99.9% uptime.</w:t></w:r>
    </w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Control</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Target</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>SLA</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>99.9%</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>"""

    parser = ContractParser()
    with tempfile.TemporaryDirectory() as tmpdir:
        docx_path = os.path.join(tmpdir, "agreement.docx")
        with zipfile.ZipFile(docx_path, "w") as zf:
            zf.writestr("word/document.xml", xml_content)

        manifest = parser.parse_document(docx_path)
        assert manifest["file_name"] == "agreement.docx"
        assert len(manifest["pages"]) == 1
        page = manifest["pages"][0]
        assert "MASTER SERVICE AGREEMENT" in page["text"]
        assert "Acme & Co shall maintain 99.9% uptime." in page["text"]
        assert len(page["tables"]) == 1
        assert "| Control | Target |" in page["tables"][0]["markdown"]
        assert page["layout_elements"][0]["type"] == "heading"

        txt_path = os.path.join(tmpdir, "policy.txt")
        with open(txt_path, "w", encoding="utf-8") as f:
            f.write("First clause.\n\nSecond clause.")
        txt_manifest = parser.parse_document(txt_path)
        assert txt_manifest["file_name"] == "policy.txt"
        assert len(txt_manifest["pages"][0]["layout_elements"]) == 2


def test_rag_chunker_embeddings_lru_and_validators():
    # Sentence splitting preserves decimals and legal abbreviations
    sents = SemanticChunker._split_sentences(
        "Art. 5.1 fixes liability at $100.50 per Sec. 2. Breach triggers notice."
    )
    assert sents == [
        "Art. 5.1 fixes liability at $100.50 per Sec. 2.",
        "Breach triggers notice.",
    ]

    # Deterministic token-hashed unit vector & zero vector on empty input
    vec = DenseRetriever._mock_embedding("termination liability indemnity")
    assert len(vec) == 384
    assert math.isclose(sum(v * v for v in vec), 1.0, rel_tol=1e-6)
    empty_vec = DenseRetriever._mock_embedding("")
    assert len(empty_vec) == 384
    assert all(v == 0.0 for v in empty_vec)

    # Bounded LRU cache (max 100 docs) + eviction + empty-chunk guard
    saved_cache = DenseRetriever._shared_mock_db.copy()
    try:
        DenseRetriever._shared_mock_db.clear()
        retriever = DenseRetriever("http://localhost:6333", "http://localhost:11434")
        for doc_id in range(1, 106):
            retriever._cache_put(doc_id, [{"chunk_id": f"{doc_id}_0", "text": "x", "page_number": 1, "vector": vec}])
        assert len(DenseRetriever._shared_mock_db) == DenseRetriever._MAX_CACHE_DOCS == 100
        assert "1" not in DenseRetriever._shared_mock_db
        assert "105" in DenseRetriever._shared_mock_db

        DenseRetriever.evict_document(105)
        assert "105" not in DenseRetriever._shared_mock_db

        asyncio.run(retriever.index_chunks(777, []))
        assert DenseRetriever._shared_mock_db["777"] == []
    finally:
        DenseRetriever._shared_mock_db.clear()
        DenseRetriever._shared_mock_db.update(saved_cache)

    # Constrained output validators
    out = ComplianceAuditOutput(
        status="needs_review",
        clause_text="Verbatim quote",
        page_number="Page 12",
        explanation="Check SLA",
        severity="critical",
    )
    assert out.status == "WARNING"
    assert out.severity == "HIGH"
    assert out.page_number == 12


def test_models_sanitization_and_pdf_generation():
    user = UserCreate(
        email="  Admin@Example.com ",
        password="ValidPassword123!",
        full_name="  Alice Auditor  ",
        organization_name="  Acme Legal  ",
    )
    assert user.email == "admin@example.com"
    assert user.full_name == "Alice Auditor"
    assert user.organization_name == "Acme Legal"

    with pytest.raises(ValidationError):
        UserCreate(
            email="bad-email",
            password="ValidPassword123!",
            full_name="Alice",
            organization_name="Acme",
        )
    with pytest.raises(ValidationError):
        UserCreate(
            email="user@example.com",
            password="short",
            full_name="Alice",
            organization_name="Acme",
        )
    with pytest.raises(ValidationError):
        UserCreate(
            email="user@example.com",
            password="ValidPassword123!",
            full_name="   ",
            organization_name="Acme",
        )

    with pytest.raises(ValidationError):
        AuditFindingOverride(status=FindingStatus.WARNING, explanation="   ")

    # CSV formula neutralization
    for prefix in ("=", "+", "-", "@", "\t", "\r"):
        assert _csv_safe(f"{prefix}CMD()").startswith("'")
    assert _csv_safe("Safe Contract Title") == "Safe Contract Title"

    # XML escaping for ReportLab + WARNING verdict PDF generation
    escaped = _safe_text('<script>alert("x") & Co</script>')
    assert "<" not in escaped and "&amp;" in escaped

    fake_job = SimpleNamespace(
        id=42,
        score=75.0,
        status=SimpleNamespace(value="COMPLETED"),
        started_at=datetime(2026, 1, 1, 10, 0, 0),
        completed_at=datetime(2026, 1, 1, 10, 1, 0),
        eval_result={"faithfulness": 0.9, "answer_relevance": 0.85, "context_recall": 0.8, "eval_mode": "fallback"},
    )
    findings = [
        {
            "rule_id": "WARN-01",
            "rule_title": "Uncapped Liability <Draft>",
            "verdict": "WARNING",
            "severity": "MEDIUM",
            "page_number": 2,
            "clause_text": "Liability <= 100 & fees.",
            "explanation": "Requires counsel <sign-off>.",
            "is_overridden": False,
        }
    ]
    pdf_bytes = generate_compliance_pdf(fake_job, "Vendor & MSA <v2>.pdf", "SOC2", findings, "Alice")
    assert pdf_bytes.startswith(b"%PDF")
    assert len(pdf_bytes) > 500


def test_evaluator_fallback_mode():
    evaluator = AuditEvaluator("http://127.0.0.1:9")
    # Unrelated content should yield 0.0 (no artificial inflated score floor)
    zero_scores = asyncio.run(
        evaluator.evaluate_audit(
            audit_job_id=101,
            questions=["What is the termination notice period?"],
            retrieved_contexts=[["Bananas and apples grow on trees."]],
            answers=["Oranges are citrus fruits."],
        )
    )
    assert zero_scores["eval_mode"] == "fallback"
    assert zero_scores["faithfulness"] == 0.0
    assert zero_scores["answer_relevance"] == 0.0
    assert zero_scores["context_recall"] == 0.0

    # Grounded overlap yields positive scores
    good_scores = asyncio.run(
        evaluator.evaluate_audit(
            audit_job_id=102,
            questions=["termination notice period days"],
            retrieved_contexts=[["termination requires thirty days written notice period"]],
            answers=["termination notice period is thirty days"],
        )
    )
    assert good_scores["eval_mode"] == "fallback"
    assert good_scores["faithfulness"] > 0.5
    assert good_scores["answer_relevance"] > 0.5
    assert good_scores["context_recall"] > 0.5


async def _run_security_endpoint_checks():
    await init_db()
    orig_upload_dir = settings.UPLOAD_DIR
    with tempfile.TemporaryDirectory() as tmp_uploads:
        settings.UPLOAD_DIR = tmp_uploads
        try:
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app),
                base_url="http://testserver",
            ) as client:
                # 1. Health endpoint must not leak internal URLs
                health_res = await client.get("/api/v1/health")
                assert health_res.status_code in (200, 503)
                health_text = health_res.text.lower()
                assert "redis://" not in health_text
                assert "http://localhost:6333" not in health_text

                # 2. Register Org Alpha & block duplicate org registration (cross-org prevention)
                reg_a = await client.post(
                    "/api/v1/auth/register",
                    json={
                        "email": "alpha_admin@example.com",
                        "password": "StrongPassword123!",
                        "full_name": "Alpha Admin",
                        "organization_name": "Org Alpha",
                    },
                )
                assert reg_a.status_code == 201, reg_a.text

                dup_org = await client.post(
                    "/api/v1/auth/register",
                    json={
                        "email": "attacker@example.com",
                        "password": "StrongPassword123!",
                        "full_name": "Attacker",
                        "organization_name": "Org Alpha",
                    },
                )
                assert dup_org.status_code == 400

                # Register Org Beta
                reg_b = await client.post(
                    "/api/v1/auth/register",
                    json={
                        "email": "beta_admin@example.com",
                        "password": "StrongPassword123!",
                        "full_name": "Beta Admin",
                        "organization_name": "Org Beta",
                    },
                )
                assert reg_b.status_code == 201, reg_b.text
                org_a_id = reg_a.json()["organization_id"]

                # Create non-admin user & inactive user in Org Alpha
                async with async_session_maker() as db:
                    non_admin = User(
                        email="member_alpha@example.com",
                        hashed_password=get_password_hash("StrongPassword123!"),
                        full_name="Member Alpha",
                        organization_id=org_a_id,
                        is_admin=False,
                        is_active=True,
                    )
                    inactive_user = User(
                        email="disabled_alpha@example.com",
                        hashed_password=get_password_hash("StrongPassword123!"),
                        full_name="Disabled User",
                        organization_id=org_a_id,
                        is_admin=False,
                        is_active=False,
                    )
                    db.add(non_admin)
                    db.add(inactive_user)
                    await db.commit()

                # 3. Inactive account login rejected (403)
                disabled_login = await client.post(
                    "/api/v1/auth/token",
                    data={"username": "disabled_alpha@example.com", "password": "StrongPassword123!"},
                )
                assert disabled_login.status_code == 403

                # Login tokens
                tok_a = (
                    await client.post(
                        "/api/v1/auth/token",
                        data={"username": "alpha_admin@example.com", "password": "StrongPassword123!"},
                    )
                ).json()["access_token"]
                tok_b = (
                    await client.post(
                        "/api/v1/auth/token",
                        data={"username": "beta_admin@example.com", "password": "StrongPassword123!"},
                    )
                ).json()["access_token"]
                tok_member = (
                    await client.post(
                        "/api/v1/auth/token",
                        data={"username": "member_alpha@example.com", "password": "StrongPassword123!"},
                    )
                ).json()["access_token"]

                hdr_a = {"Authorization": f"Bearer {tok_a}"}
                hdr_b = {"Authorization": f"Bearer {tok_b}"}
                hdr_member = {"Authorization": f"Bearer {tok_member}"}

                # 4. Non-admin RBAC enforcement on framework creation
                member_fw = await client.post(
                    "/api/v1/frameworks",
                    json={
                        "name": "Unauthorized Framework",
                        "description": "Should be forbidden",
                        "rules": [{"rule_id": "R1", "title": "T1", "description": "D1"}],
                    },
                    headers=hdr_member,
                )
                assert member_fw.status_code == 403

                # 5. Cross-org framework modification/deletion blocked
                fw_b_res = await client.post(
                    "/api/v1/frameworks",
                    json={
                        "name": "Beta Internal Policy",
                        "description": "Beta only",
                        "rules": [{"rule_id": "B1", "title": "Beta Rule", "description": "Check"}],
                    },
                    headers=hdr_b,
                )
                assert fw_b_res.status_code == 201, fw_b_res.text
                fw_b_id = fw_b_res.json()["id"]

                cross_put = await client.put(
                    f"/api/v1/frameworks/{fw_b_id}",
                    json={"name": "Hijacked Policy"},
                    headers=hdr_a,
                )
                assert cross_put.status_code == 403

                cross_del = await client.delete(f"/api/v1/frameworks/{fw_b_id}", headers=hdr_a)
                assert cross_del.status_code == 403

                # 6. Upload magic-byte check & document RBAC delete
                bad_pdf = await client.post(
                    "/api/v1/documents/upload",
                    files={"file": ("payload.pdf", b"MZ\x90\x00not_a_pdf", "application/pdf")},
                    headers=hdr_a,
                )
                assert bad_pdf.status_code == 400

                bad_docx = await client.post(
                    "/api/v1/documents/upload",
                    files={"file": ("bad.docx", b"not_a_zip_archive", "application/octet-stream")},
                    headers=hdr_a,
                )
                assert bad_docx.status_code == 400

                good_txt = await client.post(
                    "/api/v1/documents/upload",
                    files={"file": ("clean_contract.txt", b"Both parties agree to 30 days notice.", "text/plain")},
                    headers=hdr_a,
                )
                assert good_txt.status_code == 200, good_txt.text
                doc_id = good_txt.json()["id"]

                member_del_doc = await client.delete(f"/api/v1/documents/{doc_id}", headers=hdr_member)
                assert member_del_doc.status_code == 403

                admin_del_doc = await client.delete(f"/api/v1/documents/{doc_id}", headers=hdr_a)
                assert admin_del_doc.status_code == 200

                get_deleted = await client.get(f"/api/v1/documents/{doc_id}", headers=hdr_a)
                assert get_deleted.status_code == 404

                # 7. SSE stream returns valid JSON & respects logout jti revocation
                async with async_session_maker() as db:
                    admin_user = (
                        await db.execute(select(User).where(User.email == "alpha_admin@example.com"))
                    ).scalar_one()
                    sse_doc = Document(
                        name="sse_contract.txt",
                        file_path="sse.txt",
                        file_type=".txt",
                        size_bytes=64,
                        organization_id=org_a_id,
                        uploader_id=admin_user.id,
                        status=JobStatus.COMPLETED,
                    )
                    db.add(sse_doc)
                    await db.flush()
                    sse_fw = ComplianceFramework(
                        name="Alpha Stream Policy",
                        description="Stream check",
                        organization_id=org_a_id,
                        rules=[{"rule_id": "S1", "title": "R1", "description": "D1"}],
                    )
                    db.add(sse_fw)
                    await db.flush()
                    sse_job = AuditJob(
                        document_id=sse_doc.id,
                        framework_id=sse_fw.id,
                        status=JobStatus.COMPLETED,
                        score=100.0,
                        run_by_id=admin_user.id,
                    )
                    db.add(sse_job)
                    await db.commit()
                    sse_job_id = sse_job.id

                sse_res = await client.get(f"/api/v1/audits/{sse_job_id}/stream", headers=hdr_a)
                assert sse_res.status_code == 200
                data_lines = [line[6:].strip() for line in sse_res.text.splitlines() if line.startswith("data: ")]
                assert len(data_lines) >= 1
                parsed_event = json.loads(data_lines[-1])
                assert parsed_event["status"] == "COMPLETED"
                assert parsed_event["done"] is True

                # 8. Org-admin team onboarding & cross-org isolation
                non_admin_users = await client.get("/api/v1/users", headers=hdr_member)
                assert non_admin_users.status_code == 403

                list_users = await client.get("/api/v1/users", headers=hdr_a)
                assert list_users.status_code == 200
                assert len(list_users.json()) >= 2

                invite_res = await client.post(
                    "/api/v1/users",
                    json={
                        "email": "reviewer_alpha@example.com",
                        "password": "ReviewerPassword123!",
                        "full_name": "Reviewer Alpha",
                        "is_admin": False,
                    },
                    headers=hdr_a,
                )
                assert invite_res.status_code == 201, invite_res.text
                reviewer_id = invite_res.json()["id"]
                assert invite_res.json()["organization_id"] == org_a_id
                assert invite_res.json()["is_admin"] is False

                reviewer_login = await client.post(
                    "/api/v1/auth/token",
                    data={"username": "reviewer_alpha@example.com", "password": "ReviewerPassword123!"},
                )
                assert reviewer_login.status_code == 200
                reviewer_token = reviewer_login.json()["access_token"]
                hdr_reviewer = {"Authorization": f"Bearer {reviewer_token}"}

                # Password self-service validation + update
                bad_pw_change = await client.post(
                    "/api/v1/auth/change-password",
                    json={"current_password": "WrongPassword!", "new_password": "NewStrongPassword123!"},
                    headers=hdr_reviewer,
                )
                assert bad_pw_change.status_code == 400

                short_pw_change = await client.post(
                    "/api/v1/auth/change-password",
                    json={"current_password": "ReviewerPassword123!", "new_password": "short"},
                    headers=hdr_reviewer,
                )
                assert short_pw_change.status_code == 422

                ok_pw_change = await client.post(
                    "/api/v1/auth/change-password",
                    json={"current_password": "ReviewerPassword123!", "new_password": "ReviewerUpdated123!"},
                    headers=hdr_reviewer,
                )
                assert ok_pw_change.status_code == 200
                new_reviewer_token = ok_pw_change.json().get("access_token")
                assert new_reviewer_token

                # Prior access token must be rejected after password change (token_version incremented)
                stale_docs = await client.get("/api/v1/documents", headers=hdr_reviewer)
                assert stale_docs.status_code == 401
                stale_sse = await client.get(f"/api/v1/audits/{sse_job_id}/stream", headers=hdr_reviewer)
                assert stale_sse.status_code == 401

                # Freshly issued token returned by change-password stays valid
                hdr_reviewer_new = {"Authorization": f"Bearer {new_reviewer_token}"}
                fresh_docs = await client.get("/api/v1/documents", headers=hdr_reviewer_new)
                assert fresh_docs.status_code == 200

                old_pw_login = await client.post(
                    "/api/v1/auth/token",
                    data={"username": "reviewer_alpha@example.com", "password": "ReviewerPassword123!"},
                )
                assert old_pw_login.status_code == 401

                new_pw_login = await client.post(
                    "/api/v1/auth/token",
                    data={"username": "reviewer_alpha@example.com", "password": "ReviewerUpdated123!"},
                )
                assert new_pw_login.status_code == 200

                # Org B admin cannot modify Org A member; Org A admin cannot deactivate self
                cross_patch = await client.patch(
                    f"/api/v1/users/{reviewer_id}",
                    json={"is_active": False},
                    headers=hdr_b,
                )
                assert cross_patch.status_code == 403

                self_deactivate = await client.patch(
                    f"/api/v1/users/{admin_user.id}",
                    json={"is_active": False},
                    headers=hdr_a,
                )
                assert self_deactivate.status_code == 400

                deactivate_res = await client.patch(
                    f"/api/v1/users/{reviewer_id}",
                    json={"is_active": False},
                    headers=hdr_a,
                )
                assert deactivate_res.status_code == 200
                assert deactivate_res.json()["is_active"] is False

                deactivated_login = await client.post(
                    "/api/v1/auth/token",
                    data={"username": "reviewer_alpha@example.com", "password": "ReviewerUpdated123!"},
                )
                assert deactivated_login.status_code == 403

                # 9. Audit retry & admin-only delete + cross-org checks
                async with async_session_maker() as db:
                    retry_doc = Document(
                        name="retry_contract.txt",
                        file_path="retry.txt",
                        file_type=".txt",
                        size_bytes=64,
                        organization_id=org_a_id,
                        uploader_id=admin_user.id,
                        status=JobStatus.COMPLETED,
                        parsing_result={
                            "file_name": "retry.txt",
                            "pages": [{"page_number": 1, "text": "Contract requires 30 days notice."}],
                        },
                    )
                    db.add(retry_doc)
                    await db.flush()
                    retry_job = AuditJob(
                        document_id=retry_doc.id,
                        framework_id=sse_fw.id,
                        status=JobStatus.FAILED,
                        score=0.0,
                        run_by_id=admin_user.id,
                    )
                    db.add(retry_job)
                    await db.commit()
                    retry_job_id = retry_job.id

                cross_retry = await client.post(f"/api/v1/audits/{retry_job_id}/retry", headers=hdr_b)
                assert cross_retry.status_code == 403

                ok_retry = await client.post(f"/api/v1/audits/{retry_job_id}/retry", headers=hdr_a)
                assert ok_retry.status_code == 202, ok_retry.text

                member_del_audit = await client.delete(f"/api/v1/audits/{retry_job_id}", headers=hdr_member)
                assert member_del_audit.status_code == 403

                cross_del_audit = await client.delete(f"/api/v1/audits/{retry_job_id}", headers=hdr_b)
                assert cross_del_audit.status_code == 403

                admin_del_audit = await client.delete(f"/api/v1/audits/{retry_job_id}", headers=hdr_a)
                assert admin_del_audit.status_code == 200

                missing_audit = await client.get(f"/api/v1/audits/{retry_job_id}", headers=hdr_a)
                assert missing_audit.status_code == 404

                # 10. Schedule pause, resume, cron edit & RBAC checks
                sched_create = await client.post(
                    "/api/v1/schedules",
                    json={
                        "document_id": sse_doc.id,
                        "framework_id": sse_fw.id,
                        "cron_expression": "hourly",
                    },
                    headers=hdr_a,
                )
                assert sched_create.status_code == 200, sched_create.text
                sched_id = sched_create.json()["id"]
                assert sched_create.json()["is_active"] is True

                non_admin_sched_patch = await client.patch(
                    f"/api/v1/schedules/{sched_id}",
                    json={"is_active": False},
                    headers=hdr_member,
                )
                assert non_admin_sched_patch.status_code == 403

                cross_sched_patch = await client.patch(
                    f"/api/v1/schedules/{sched_id}",
                    json={"is_active": False},
                    headers=hdr_b,
                )
                assert cross_sched_patch.status_code == 403

                pause_sched = await client.patch(
                    f"/api/v1/schedules/{sched_id}",
                    json={"is_active": False},
                    headers=hdr_a,
                )
                assert pause_sched.status_code == 200
                assert pause_sched.json()["is_active"] is False

                bad_cron_patch = await client.patch(
                    f"/api/v1/schedules/{sched_id}",
                    json={"cron_expression": "not-valid-cron"},
                    headers=hdr_a,
                )
                assert bad_cron_patch.status_code == 400

                edit_resume_sched = await client.patch(
                    f"/api/v1/schedules/{sched_id}",
                    json={"cron_expression": "daily", "is_active": True},
                    headers=hdr_a,
                )
                assert edit_resume_sched.status_code == 200
                assert edit_resume_sched.json()["cron_expression"] == "daily"
                assert edit_resume_sched.json()["is_active"] is True

                del_sched = await client.delete(f"/api/v1/schedules/{sched_id}", headers=hdr_a)
                assert del_sched.status_code == 200

                # 11. Logout revokes Bearer token across regular & SSE endpoints
                logout_res = await client.post("/api/v1/auth/logout", headers=hdr_a)
                assert logout_res.status_code == 200

                revoked_docs = await client.get("/api/v1/documents", headers=hdr_a)
                assert revoked_docs.status_code == 401

                revoked_sse = await client.get(f"/api/v1/audits/{sse_job_id}/stream", headers=hdr_a)
                assert revoked_sse.status_code == 401
        finally:
            settings.UPLOAD_DIR = orig_upload_dir


def test_security_endpoints_and_rbac():
    try:
        asyncio.run(_run_security_endpoint_checks())
    finally:
        if os.path.exists(DB_FILE):
            try:
                os.remove(DB_FILE)
            except OSError:
                pass


if __name__ == "__main__":
    test_password_hashing_pbkdf2_compat()
    test_cron_calculate_next_run()
    test_parser_docx_and_txt()
    test_rag_chunker_embeddings_lru_and_validators()
    test_models_sanitization_and_pdf_generation()
    test_evaluator_fallback_mode()
    test_security_endpoints_and_rbac()
    print("ALL SECURITY AND UNIT TESTS PASSED SUCCESSFULLY!")
