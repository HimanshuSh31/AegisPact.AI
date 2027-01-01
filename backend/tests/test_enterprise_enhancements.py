import asyncio
import os
import sys
import tempfile
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import patch

DB_FILE = "./test_enterprise_enhancements.db"
os.environ.setdefault("DATABASE_URL", f"sqlite+aiosqlite:///{DB_FILE}")
os.environ.setdefault("CELERY_ALWAYS_EAGER", "True")
os.environ.setdefault("JWT_SECRET", "ci_test_secret_key_12345")

if settings_db := os.environ.get("DATABASE_URL", ""):
    if settings_db.startswith("sqlite") and os.path.exists(DB_FILE):
        try:
            os.remove(DB_FILE)
        except OSError:
            pass

sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import httpx
import pytest
from sqlmodel import select

from app.auth import get_password_hash
from app.config import settings
from app.database import async_session_maker, init_db
from app.evaluator import AuditEvaluator
from app.main import app
from app.models import (
    AuditFinding,
    AuditJob,
    AuditSchedule,
    ComplianceFramework,
    Document,
    FindingStatus,
    JobStatus,
    OrgActivityLog,
    Organization,
    OrganizationSettingsUpdate,
    Severity,
    User,
    UserRole,
)
from app.rag_engine import (
    ComplianceAuditOutput,
    DenseRetriever,
    LLMAuditor,
    SemanticChunker,
    sanitize_error_message,
)
from app.security_utils import validate_public_https_url
from app.seed import STARTER_FRAMEWORKS, seed_starter_frameworks
from app.time_utils import utc_now
from app.worker import async_run_audit_job, dispatch_due_schedules


def test_chunker_headings_and_cross_page_overlap():
    chunker = SemanticChunker(target_chunk_size=12, overlap=8)
    manifest = {
        "pages": [
            {
                "page_number": 1,
                "text": "Section 1: Encryption. Customer data must be encrypted at rest.",
                "tables": [],
                "layout_elements": [{"element_index": 0, "type": "heading", "text": "Section 1: Encryption"}],
            },
            {
                "page_number": 2,
                "text": "Provider rotates keys quarterly without interruption.",
                "tables": [],
                "layout_elements": [],
            },
        ]
    }
    chunks = chunker.chunk_document(manifest)
    assert len(chunks) >= 2
    assert chunks[0]["section_heading"] == "Section 1: Encryption"
    # Cross-page overlap carries trailing context from Page 1 into Page 2 chunk
    assert "encrypted at rest" in chunks[-1]["text"].lower()


def test_multi_provider_embeddings_chat_judge_and_ssrf():
    # URL credential scrubbing
    scrubbed = sanitize_error_message("https://alice:secretpass@proxy.example.com/v1?key=AIza123 Bearer tok_abc")
    assert "secretpass" not in scrubbed
    assert "AIza123" not in scrubbed
    assert "tok_abc" not in scrubbed
    assert "https://[REDACTED]@proxy.example.com" in scrubbed

    # SSRF validation blocks private/non-https and accepts public https
    for bad in (
        "http://hooks.slack.com/services/T/B/X",
        "https://localhost/hook",
        "https://127.0.0.1/hook",
        "https://169.254.169.254/latest/meta-data",
        "https://10.0.0.5/webhook",
        "https://user:pass@hooks.slack.com/services/T/B/X",
    ):
        with pytest.raises(ValueError):
            validate_public_https_url(bad, resolve_dns=False)

    assert validate_public_https_url("https://hooks.slack.com/services/T00/B00/XXX", resolve_dns=False).startswith(
        "https://hooks.slack.com/"
    )

    async def _run_mocked_providers():
        import httpx as _httpx

        orig_openai_key = settings.OPENAI_API_KEY
        orig_gem_key = settings.GEMINI_API_KEY
        settings.OPENAI_API_KEY = "sk-test-openai-key"
        settings.GEMINI_API_KEY = "AIza-test-gemini-key"
        calls = []

        class FakeResp:
            def __init__(self, payload):
                self._payload = payload
                self.status_code = 200

            def raise_for_status(self):
                return None

            def json(self):
                return self._payload

        class FakeClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def post(self, url, **kwargs):
                calls.append((url, kwargs.get("headers", {}), kwargs.get("json", {})))
                if "/embeddings" in url:
                    return FakeResp({"data": [{"embedding": [0.1, 0.2, 0.3, 0.4]}]})
                if ":embedContent" in url:
                    return FakeResp({"embedding": {"values": [0.4, 0.3, 0.2, 0.1]}})
                if "/chat/completions" in url:
                    return FakeResp({
                        "choices": [{"message": {"content": '{"faithfulness": 0.92, "answer_relevance": 0.89, "context_recall": 0.95}'}}],
                        "usage": {"total_tokens": 120},
                    })
                if ":generateContent" in url:
                    return FakeResp({
                        "candidates": [{"content": {"parts": [{"text": "Gemini grounded response (Page 1)."}]}}],
                        "usageMetadata": {"totalTokenCount": 88},
                    })
                raise AssertionError(f"Unexpected URL {url}")

        orig_client = _httpx.AsyncClient
        _httpx.AsyncClient = FakeClient
        try:
            oa_ret = DenseRetriever("http://127.0.0.1:9", "http://127.0.0.1:9", provider="openai")
            vec_oa = await oa_ret.get_embedding("AES-256 encryption")
            assert vec_oa == [0.1, 0.2, 0.3, 0.4]

            gem_ret = DenseRetriever("http://127.0.0.1:9", "http://127.0.0.1:9", provider="gemini")
            vec_gem = await gem_ret.get_embedding("AES-256 encryption")
            assert vec_gem == [0.4, 0.3, 0.2, 0.1]
            assert any(h.get("x-goog-api-key") == "AIza-test-gemini-key" for _, h, _ in calls)

            gem_auditor = LLMAuditor("http://127.0.0.1:9", "gemini-2.0-flash", provider="gemini")
            chat_txt, chat_toks = await gem_auditor.generate_chat([{"role": "user", "content": "Summarize SLA"}])
            assert "Gemini grounded response" in chat_txt
            assert chat_toks == 88

            evaluator = AuditEvaluator("http://127.0.0.1:9", model_name="gpt-4o-mini", provider="openai")
            judge_scores = await evaluator.evaluate_audit(
                audit_job_id=501,
                questions=["Require encryption?"],
                retrieved_contexts=[["Customer data is encrypted using AES-256."]],
                answers=["Compliant per Section 6.1 AES-256."],
            )
            assert judge_scores["eval_mode"] == "llm_judge"
            assert judge_scores["faithfulness"] == 0.92
            assert judge_scores["context_recall"] == 0.95
        finally:
            _httpx.AsyncClient = orig_client
            settings.OPENAI_API_KEY = orig_openai_key
            settings.GEMINI_API_KEY = orig_gem_key

    asyncio.run(_run_mocked_providers())


async def _run_enterprise_endpoint_checks():
    await init_db()
    orig_upload_dir = settings.UPLOAD_DIR
    with tempfile.TemporaryDirectory() as tmp_uploads:
        settings.UPLOAD_DIR = tmp_uploads
        try:
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app),
                base_url="http://testserver",
            ) as client:
                # 1. Register admin & login
                reg = await client.post(
                    "/api/v1/auth/register",
                    json={
                        "email": "enterprise_admin@acme.test",
                        "password": "StrongPassword123!",
                        "full_name": "Enterprise Admin",
                        "organization_name": "Enterprise Org",
                    },
                )
                assert reg.status_code == 201, reg.text
                org_id = reg.json()["organization_id"]

                tok = (
                    await client.post(
                        "/api/v1/auth/token",
                        data={"username": "enterprise_admin@acme.test", "password": "StrongPassword123!"},
                    )
                ).json()["access_token"]
                hdr = {"Authorization": f"Bearer {tok}"}

                # 2. Seed starter frameworks (idempotent) + verify read-only protection for global templates
                seed_res = await client.post("/api/v1/frameworks/seed-defaults", headers=hdr)
                assert seed_res.status_code == 200
                assert seed_res.json()["created"] == len(STARTER_FRAMEWORKS)

                seed_again = await client.post("/api/v1/frameworks/seed-defaults", headers=hdr)
                assert seed_again.status_code == 200
                assert seed_again.json()["created"] == 0

                fw_list = (await client.get("/api/v1/frameworks", headers=hdr)).json()
                assert len(fw_list) >= len(STARTER_FRAMEWORKS)
                global_fw = next(f for f in fw_list if f["organization_id"] is None)

                edit_global = await client.put(
                    f"/api/v1/frameworks/{global_fw['id']}",
                    json={"name": "Mutated Global"},
                    headers=hdr,
                )
                assert edit_global.status_code == 403

                # 3. Org settings SSRF validation & valid save
                bad_cfg = await client.put(
                    "/api/v1/organization/settings",
                    json={"slack_webhook_url": "http://127.0.0.1:8080/hook"},
                    headers=hdr,
                )
                assert bad_cfg.status_code == 422

                with patch(
                    "app.security_utils.socket.getaddrinfo",
                    return_value=[(2, 1, 6, "", ("34.197.10.20", 443))],
                ):
                    ok_cfg = await client.put(
                        "/api/v1/organization/settings",
                        json={
                            "slack_webhook_url": "https://hooks.slack.com/services/T11/B22/Z33",
                            "notification_email": "legal-alerts@acme.test",
                            "notify_on_complete": True,
                        },
                        headers=hdr,
                    )
                assert ok_cfg.status_code == 200, ok_cfg.text
                assert ok_cfg.json()["notification_email"] == "legal-alerts@acme.test"

                get_cfg = await client.get("/api/v1/organization/settings", headers=hdr)
                assert get_cfg.status_code == 200
                cfg_json = get_cfg.json()
                assert cfg_json["slack_webhook_configured"] is True
                assert "T11/B22/Z33" not in (cfg_json["slack_webhook_url"] or "")
                assert "hooks.slack.com" in (cfg_json["slack_webhook_url"] or "")

                # GET /documents/{id} must not leak internal server file_path or content_hash
                # (Verified below after doc1 upload.)

                # 4. Upload deduplication shares disk file safely across two Document rows
                body = b"Section 1: Security\n\nCustomer data is encrypted with AES-256 and breach notice is 72 hours."
                up1 = await client.post(
                    "/api/v1/documents/upload",
                    files={"file": ("dedup_a.txt", body, "text/plain")},
                    headers=hdr,
                )
                up2 = await client.post(
                    "/api/v1/documents/upload",
                    files={"file": ("dedup_b.txt", body, "text/plain")},
                    headers=hdr,
                )
                assert up1.status_code == 200 and up2.status_code == 200
                doc1_id = up1.json()["id"]
                doc2_id = up2.json()["id"]

                doc_detail = await client.get(f"/api/v1/documents/{doc1_id}", headers=hdr)
                assert doc_detail.status_code == 200
                assert "file_path" not in doc_detail.json()
                assert "content_hash" not in doc_detail.json()

                async with async_session_maker() as db:
                    d1 = await db.get(Document, doc1_id)
                    d2 = await db.get(Document, doc2_id)
                    assert d1.file_path == d2.file_path
                    shared_path = d1.file_path

                del_d2 = await client.delete(f"/api/v1/documents/{doc2_id}", headers=hdr)
                assert del_d2.status_code == 200
                assert os.path.exists(shared_path)

                # 5. Parallel rule auditing with remediation field & PDF/findings surface
                custom_fw = (
                    await client.post(
                        "/api/v1/frameworks",
                        json={
                            "name": "Parallel Remediation Policy",
                            "description": "Tests parallel audit execution + remediation storage.",
                            "rules": [
                                {"rule_id": "R-ENC", "title": "Encryption", "description": "Must use AES-256."},
                                {"rule_id": "R-SLA", "title": "Breach SLA", "description": "Must notify within 48 hours."},
                            ],
                        },
                        headers=hdr,
                    )
                ).json()

                async def fake_audit_rule(rule, context_chunks):
                    if rule["rule_id"] == "R-ENC":
                        return ComplianceAuditOutput(
                            status="COMPLIANT",
                            clause_text="Customer data is encrypted with AES-256",
                            page_number=1,
                            explanation="AES-256 encryption is explicitly present.",
                            remediation=None,
                            severity="INFO",
                        )
                    return ComplianceAuditOutput(
                        status="NON_COMPLIANT",
                        clause_text="breach notice is 72 hours",
                        page_number=1,
                        explanation="72 hours exceeds the 48-hour threshold.",
                        remediation="Revise clause to require breach notification within 48 hours.",
                        severity="HIGH",
                    )

                with patch("app.worker.LLMAuditor.audit_rule", side_effect=fake_audit_rule):
                    run_res = await client.post(
                        "/api/v1/audits/run",
                        json={"document_id": doc1_id, "framework_id": custom_fw["id"]},
                        headers=hdr,
                    )
                    assert run_res.status_code == 202
                    job_id = run_res.json()["id"]

                findings_res = await client.get(f"/api/v1/audits/{job_id}/findings", headers=hdr)
                assert findings_res.status_code == 200
                f_list = findings_res.json()
                assert len(f_list) == 2
                non_comp = next(f for f in f_list if f["rule_id"] == "R-SLA")
                assert non_comp["remediation"] == "Revise clause to require breach notification within 48 hours."

                pdf_res = await client.get(f"/api/v1/audits/{job_id}/pdf", headers=hdr)
                assert pdf_res.status_code == 200
                assert pdf_res.content.startswith(b"%PDF")

                # 6. Hybrid Search Explorer returns normalized score + section heading, [] on zero-match gibberish
                search_res = await client.get(
                    f"/api/v1/documents/{doc1_id}/search",
                    params={"query": "AES-256 encryption", "top_k": 3},
                    headers=hdr,
                )
                assert search_res.status_code == 200
                assert len(search_res.json()) > 0
                assert "rrf_score" in search_res.json()[0]

                gibberish_res = await client.get(
                    f"/api/v1/documents/{doc1_id}/search",
                    params={"query": "zzzqqqxxxyyyunrelated", "top_k": 3},
                    headers=hdr,
                )
                assert gibberish_res.status_code == 200
                assert gibberish_res.json() == []

                # Chat response discloses fallback/mode explicitly when LLM is offline
                chat_res = await client.post(
                    f"/api/v1/documents/{doc1_id}/chat",
                    json={"message": "What is the encryption standard?", "history": []},
                    headers=hdr,
                )
                assert chat_res.status_code == 200
                assert chat_res.json()["mode"] in ("llm", "keyword_fallback")
                assert isinstance(chat_res.json()["fallback"], bool)

                # Batch audit deduplicates repeated document IDs
                with patch("app.worker.LLMAuditor.audit_rule", side_effect=fake_audit_rule):
                    batch_dup = await client.post(
                        "/api/v1/audits/batch",
                        json={"document_ids": [doc1_id, doc1_id], "framework_id": custom_fw["id"]},
                        headers=hdr,
                    )
                    assert batch_dup.status_code == 202
                    assert len(batch_dup.json()) == 1

                # Delete blocks active PENDING/PROCESSING jobs (409)
                async with async_session_maker() as db:
                    admin_row = (
                        await db.execute(select(User).where(User.email == "enterprise_admin@acme.test"))
                    ).scalar_one()
                    active_job = AuditJob(
                        document_id=doc1_id,
                        framework_id=custom_fw["id"],
                        status=JobStatus.PROCESSING,
                        run_by_id=admin_row.id,
                    )
                    db.add(active_job)
                    await db.commit()
                    await db.refresh(active_job)
                    active_job_id = active_job.id

                del_active = await client.delete(f"/api/v1/audits/{active_job_id}", headers=hdr)
                assert del_active.status_code == 409

                # Compare rejects incomplete jobs (409) and includes remediation fields on COMPLETED jobs
                cmp_incomplete = await client.get(
                    f"/api/v1/audits/compare?job_a={job_id}&job_b={active_job_id}",
                    headers=hdr,
                )
                assert cmp_incomplete.status_code == 409

                cmp_ok = await client.get(
                    f"/api/v1/audits/compare?job_a={job_id}&job_b={job_id}",
                    headers=hdr,
                )
                assert cmp_ok.status_code == 200
                assert any(r.get("remediation_a") for r in cmp_ok.json()["findings_comparison"])

                # VIEWER is blocked from /activity (admin-only audit log)
                viewer_create = await client.post(
                    "/api/v1/users",
                    json={
                        "email": "viewer_ent@acme.test",
                        "password": "ViewerPassword123!",
                        "full_name": "Viewer Ent",
                        "is_admin": False,
                        "role": "VIEWER",
                    },
                    headers=hdr,
                )
                assert viewer_create.status_code == 201
                v_tok = (
                    await client.post(
                        "/api/v1/auth/token",
                        data={"username": "viewer_ent@acme.test", "password": "ViewerPassword123!"},
                    )
                ).json()["access_token"]
                v_act = await client.get("/api/v1/activity", headers={"Authorization": f"Bearer {v_tok}"})
                assert v_act.status_code == 403

                # RequestIDMiddleware sanitizes unsafe client X-Request-ID values
                rid_res = await client.get("/api/v1/health/live", headers={"X-Request-ID": "bad\r\nheader!"})
                assert "\r" not in rid_res.headers["X-Request-ID"]
                assert rid_res.headers["X-Request-ID"] != "bad\r\nheader!"

                # Auth logout records auth.logout event
                await client.post("/api/v1/auth/logout", headers={"Authorization": f"Bearer {v_tok}"})

                # 7. Deactivated schedule creator falls back to active org admin
                async with async_session_maker() as db:
                    deactivated_member = User(
                        email="departed@acme.test",
                        hashed_password=get_password_hash("Password123!"),
                        full_name="Departed User",
                        organization_id=org_id,
                        is_admin=False,
                        role=UserRole.AUDITOR,
                        is_active=False,
                    )
                    db.add(deactivated_member)
                    await db.flush()
                    sched = AuditSchedule(
                        document_id=doc1_id,
                        framework_id=custom_fw["id"],
                        created_by_id=deactivated_member.id,
                        cron_expression="hourly",
                        is_active=True,
                        next_run_at=utc_now() - timedelta(minutes=2),
                    )
                    db.add(sched)
                    await db.commit()

                with patch("app.worker.LLMAuditor.audit_rule", side_effect=fake_audit_rule):
                    dispatched = await dispatch_due_schedules()
                    assert dispatched == 1

                async with async_session_maker() as db:
                    admin_user = (
                        await db.execute(select(User).where(User.email == "enterprise_admin@acme.test"))
                    ).scalar_one()
                    latest_job = (
                        await db.execute(select(AuditJob).order_by(AuditJob.id.desc()))
                    ).scalars().first()
                    assert latest_job.run_by_id == admin_user.id

                # 8. Activity log contains recorded security & compliance actions
                act_res = await client.get("/api/v1/activity", headers=hdr)
                assert act_res.status_code == 200
                actions = {row["action"] for row in act_res.json()}
                assert "user.registered" in actions
                assert "auth.login_succeeded" in actions
                assert "auth.logout" in actions
                assert "organization.settings_updated" in actions
                assert "document.uploaded" in actions
                assert "framework.created" in actions
                assert "audit.started" in actions
        finally:
            settings.UPLOAD_DIR = orig_upload_dir


def test_enterprise_endpoints_and_features():
    try:
        asyncio.run(_run_enterprise_endpoint_checks())
    finally:
        if os.environ.get("DATABASE_URL", "").startswith("sqlite") and os.path.exists(DB_FILE):
            try:
                os.remove(DB_FILE)
            except OSError:
                pass


def test_audit_hardening_regressions():
    from app.auth import claim_token_revocation, is_account_locked, record_login_failure, clear_login_failures
    from app.rag_engine import BM25Retriever
    from app.security_utils import mask_webhook_url

    # SSRF edge cases: IPv4-mapped IPv6, disallowed port, invalid port, masking
    for bad in (
        "https://[::ffff:127.0.0.1]/hook",
        "https://hooks.slack.com:22/services/T/B/X",
        "https://hooks.slack.com:99999/services/T/B/X",
    ):
        with pytest.raises(ValueError):
            validate_public_https_url(bad, resolve_dns=False)
    masked = mask_webhook_url("https://hooks.slack.com/services/T11/B22/Z33")
    assert masked and "T11" not in masked and "hooks.slack.com" in masked

    # ComplianceAuditOutput rejects garbage LLM status values instead of coercing to WARNING
    with pytest.raises(ValueError):
        ComplianceAuditOutput(status="TOTALLY_INVALID_STATUS", explanation="oops", severity="LOW")

    # LLMAuditor._extract_json handles fenced blocks & trailing prose safely
    parsed = LLMAuditor._extract_json('Here is the audit result:\n```json\n{"status": "COMPLIANT", "explanation": "ok"}\n```\nDone.')
    assert parsed["status"] == "COMPLIANT"
    parsed_bare = LLMAuditor._extract_json('Result: {"status": "WARNING", "explanation": "partial"} trailing text')
    assert parsed_bare["status"] == "WARNING"

    # BM25Retriever filters zero-score chunks cleanly
    bm25 = BM25Retriever([{"text": "Encryption AES-256 at rest", "page_number": 1}])
    assert bm25.search("zzzqqqnotpresent") == []

    # Mixed embedding dimensions fall back uniformly to 384-dim mock vectors
    async def _run_async_hardening():
        ret = DenseRetriever("http://127.0.0.1:9", "http://127.0.0.1:9", provider="openai")
        seq = [[0.1] * 8, [0.2] * 384]

        async def fake_get_embedding(_text, client=None):
            return seq.pop(0)

        with patch.object(ret, "get_embedding", side_effect=fake_get_embedding):
            await ret.index_chunks(
                9001,
                [
                    {"chunk_id": "c0", "text": "alpha clause", "page_number": 1},
                    {"chunk_id": "c1", "text": "beta clause", "page_number": 1},
                ],
            )
        cached = DenseRetriever._shared_mock_db["9001"]
        assert {len(c["vector"]) for c in cached} == {384}
        DenseRetriever.evict_document(9001)

        # Atomic refresh JTI claim blocks replay
        assert await claim_token_revocation("jti-test-atomic-1", 9999999999) is True
        assert await claim_token_revocation("jti-test-atomic-1", 9999999999) is False

        # Per-account brute-force lockout
        test_email = "lockout_check@example.test"
        await clear_login_failures(test_email)
        for _ in range(10):
            await record_login_failure(test_email)
        assert await is_account_locked(test_email) is True
        await clear_login_failures(test_email)
        assert await is_account_locked(test_email) is False

    asyncio.run(_run_async_hardening())
