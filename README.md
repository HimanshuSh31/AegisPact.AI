<div align="center">

<img src="https://img.shields.io/badge/AegisPact.AI-Enterprise%20Compliance-6366f1?style=for-the-badge&logo=shield&logoColor=white" alt="AegisPact.AI" />

# AegisPact.AI

### Automated Multi-Modal Contract & Compliance Auditor

[![CI](https://github.com/HimanshuSh31/AegisPact.AI/actions/workflows/test.yml/badge.svg)](https://github.com/HimanshuSh31/AegisPact.AI/actions/workflows/test.yml)
[![Python](https://img.shields.io/badge/Python-3.11%2B-3776ab?logo=python&logoColor=white)](https://python.org)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.110.0-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com)
[![Next.js](https://img.shields.io/badge/Next.js-14-black?logo=nextdotjs&logoColor=white)](https://nextjs.org)
[![Deploy Pages](https://github.com/HimanshuSh31/AegisPact.AI/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/HimanshuSh31/AegisPact.AI/actions/workflows/deploy-pages.yml)

*An enterprise-grade legal technology platform that ingests complex multi-page contracts, extracts visual layout structure, runs Hybrid RAG compliance auditing, and evaluates quality using MLOps Ragas metrics — all served through a glassmorphic real-time dashboard.*

</div>

---

## ✨ Feature Overview

| Layer | Feature |
|---|---|
| 📄 **Document Ingestion** | Multi-file drag-and-drop / keyboard upload with real XHR progress · PDF/DOCX/TXT parsing · Chunked decompression bomb guards · Zero-re-embed SHA-256 vector cloning |
| 🔍 **Hybrid RAG Engine** | Heading-aware cross-page semantic chunking + Dense (`Ollama`/`OpenAI`/`Gemini`) + BM25 LRU-cached sparse retrieval · Zero-match filtering & uniform-dimension fallback |
| 🤖 **Pluggable LLM Audits** | Parallel compliance auditing across **Ollama**, **OpenAI**, and **Gemini** (`x-goog-api-key` auth) with task cancellation on failure, citations, page tracking & suggested redlines |
| 📊 **MLOps Ragas Metrics** | Faithfulness · Answer Relevance · Context Recall via Ragas, injection-bounded multi-provider LLM Judge (`llm_judge`), or offline lexical fallback |
| ⚡ **Real-time Streaming** | Single-use atomic `GETDEL` `POST /auth/stream-ticket` WebSocket live progress with Pub/Sub reconnects, snapshot race guard & automatic SSE fallback |
| 🔐 **Auth & RBAC** | PBKDF2-SHA256 (600k rounds) · Timing-safe login + per-account lockout · Memory-only JWT + atomic refresh rotation & revocation · `ADMIN` / `AUDITOR` / `VIEWER` |
| 🧩 **API v1 & Edge Hardening** | Modular `/api/v1/` routers · SlowAPI per-endpoint rate limits (Redis + auto memory fallback) · CIDR `TrustedProxyHeadersMiddleware` · DNS-pinned SSRF-guarded webhooks · Sanitized `X-Request-ID` |
| 🖨️ **PDF & CSV Exports** | ReportLab scorecard & comparative PDFs (with suggested redlines) plus streaming, formula-safe CSV exports (capped at 5,000 rows, includes `Eval Mode` & `Error Message`) |
| 🔍 **RAG Search & Page Viewer** | Hybrid BM25 + Dense similarity explorer (empty array on zero-match queries) + multi-page clause viewer with text highlighting and bounding-box layout map |
| 💬 **Conversational RAG Chat** | Multi-turn Hybrid RAG contract Q&A across Ollama/OpenAI/Gemini with explicit `mode`/`fallback` indicator and mobile citations drawer |
| 📄 **OCR Scanned Fallback** | Automated OCR layout extraction using `pytesseract` (30s timeout) to parse scanned images and signed docs |
| 🔄 **Audit Version Compare** | Side-by-side scorecard diff (`COMPLETED` enforced) comparing compliance scores with dynamic delta colors, Ragas metrics, and remediations |
| ✍️ **Overrides & Audit Trail** | Immutable `OverrideAuditLog` preserved on retry (new `AuditJob`) + admin-only `OrgActivityLog` |
| 🏥 **Probes, Metrics & Migrations** | `GET /api/v1/health/live`, `/ready`, `/health` · Auth-gated Prometheus `GET /metrics` · Alembic migrations (`0001`–`0002`, partial unique global index) |
| 📋 **Structured Logging** | JSON log lines via `structlog` with scrubbed upstream credentials/secrets, `request_id`, `event`, and `level` |
| 🔔 **Alerts & Org Settings** | Per-organization masked HTTPS Slack webhook + notification email configuration alongside SMTP/SMTPS (`465`) alerts |
| 📱 **Mobile Responsive** | Slide-over sidebar & compact mobile navigation drawer · 44px touch targets · Accessible focus-trapped dialogs & confirmation modals |
| 🧩 **Framework Templates** | Built-in starter templates (SOC 2, GDPR, HIPAA, Mutual NDA) + Admin rule editor & template cloning |
| 📅 **Audit Scheduler** | 5-field Vixie cron scheduler + presets (`cron.py`), dedicated `celery-beat` service + token-checked Redis leader lock, inline custom cron editing & Admin-gated UI |
| 🚀 **CI/CD & Pages** | GitHub Actions — Backend SQLite + full 7-suite PostgreSQL 15 CI on Alembic schema, Compose checks, Vitest (29 tests) + ESLint, and GitHub Pages |
| 🐳 **Dev & Prod Docker Stacks** | Multi-stage slim backend images · Nginx gateway (`http2 on;`, tightened CSP, hidden `/docs` in prod) · Required `REDIS_PASSWORD` & fail-closed secrets in prod |

---

## 🏛️ Architecture

```
┌──────────────────────────────────────────────────────────┐
│            Nginx Reverse Proxy (:80 / :443 TLS)          │
│      limit_req_zone  ·  /api/ & /ws/ → FastAPI  ·  / → UI│
└───────────────────────────┬──────────────────────────────┘
                            │
        ┌───────────────────┴───────────────────┐
        ▼                                       ▼
┌──────────────┐                      ┌──────────────────────┐
│  Next.js 14  │                      │   FastAPI /api/v1    │
│  Dashboard   │◄──SSE / WS (ticket)──│ + TrustedProxy CIDR  │
│  :3000       │                      │ + SlowAPI (:8000)    │
└──────────────┘                      └──────────┬───────────┘
                                                 │
              ┌────────────────────────┬─────────┴──────────┐
              ▼                        ▼                    ▼
      ┌──────────────┐        ┌──────────────────┐  ┌────────────┐
      │  PostgreSQL  │        │  Celery Workers  │  │   Qdrant   │
      │  + Alembic   │        │  + Redis Broker  │  │  VectorDB  │
      └──────────────┘        └────────┬─────────┘  └────────────┘
                                       │
                        ┌──────────────┴──────────────┐
                        ▼                             ▼
               ┌──────────────┐              ┌──────────────────┐
               │  Stage A:    │              │  Stage B:        │
               │  Layout      │─────────────►│  Hybrid RAG +    │
               │  Parser      │              │  LLM Auditor     │
               └──────────────┘              └────────┬─────────┘
                                                      │
                                             ┌────────▼─────────┐
                                             │  Stage C:        │
                                             │  Ragas MLOps     │
                                             │  Evaluator       │
                                             └──────────────────┘
```

---

## 🚀 Key Pipelines

### 📋 Stage A — Multi-Modal Layout Parsing (`parser.py`)
- Extracts reading-order text paragraphs, headers, and visual bounding-box coordinates (`MAX_PDF_PAGES` bounded)
- Isolates tabular data and converts tables into Markdown grid format for LLM ingestion
- Supports PDF (`pdfplumber` with `pytesseract` OCR fallback, `timeout=30`), DOCX (streaming `64 KB` OOXML decompression capped by `MAX_DOCX_UNCOMPRESSED_BYTES` / `MAX_DOCX_ENTRIES` using `defusedxml`), and plain text (`.txt`)

### Stage B — Hybrid RAG & Verification Engine (`rag_engine.py`)
- **Semantic Chunker:** Heading-aware cross-page windowing (`_split_sentences`) preserving legal abbreviations and decimals so clauses stay intact
- **Dense Search:** Multi-provider embeddings (`Ollama`, `OpenAI`, `Gemini`) indexed in Qdrant, with deterministic 384-dim unit vectors, uniform-dimension fallback on partial provider failures, collection recreate on re-index, and zero-re-embed cloning for SHA-256 deduplicated uploads
- **Sparse Search:** Self-contained BM25 retriever (LRU-cached per document version) filtering zero-score chunks so unrelated queries return no spurious matches
- **Hybrid Routing:** Merges Dense + Sparse retrievers on `(page_number, text)` keys via **Reciprocal Rank Fusion (RRF)** + rerank bonus
- **LLM Auditor:** Unified `generate_chat` path with `<contract_context>` prompting across Ollama, OpenAI, or Gemini (`x-goog-api-key` header auth), strict Pydantic status validation (rejects unknown statuses), balanced JSON extraction, secret scrubbing, and explicit `ALLOW_MOCK_LLM` fallback mode

### Stage C — MLOps Quality Evaluation (`evaluator.py`)
Runs post-audit scoring with **Ragas** (`datasets`, when `LLM_PROVIDER=openai` with `OPENAI_API_KEY`), injection-bounded multi-provider LLM Judge (`eval_mode: "llm_judge"`), or deterministic lexical overlap scoring (`eval_mode: "fallback"`):

| Metric | Description |
|---|---|
| **Faithfulness** | Factual groundedness — detects hallucinations |
| **Answer Relevance** | Precision of auditor explanations |
| **Context Recall** | Comprehensiveness of retrieved contract clauses |

---

## 🖥️ Dashboard Pages & RBAC

Role permissions enforced across both FastAPI dependencies and frontend UI views:
- **`ADMIN`:** Full organization control — team/role management, framework creation/editing/deletion, schedule mutations, document/audit deletion, plus all Auditor capabilities
- **`AUDITOR`:** Upload contracts, dispatch/batch/retry compliance audits, submit finding verdict overrides, view scorecards, search, chat, and export reports
- **`VIEWER`:** Read-only access to dashboards, contracts, audit scorecards, override history, comparisons, search, chat, and self-service password updates (write/admin controls are hidden in UI and return `403` from the API)

### Compliance Workspace (`/`)
- Stat cards with skeleton loaders for Contracts Ingested, Active Jobs, Completed Audits, and Average Score
- Keyboard-accessible drag-and-drop uploader (`DropZone`) & multi-contract batch audit trigger (Auditor/Admin only)
- Search & status filters across the Audit Jobs Queue and Contracts repository, plus focus-trapped Parsed Manifest viewer modal and Retry/Delete controls
- Interactive Compliance Score Trend SVG chart & Ragas quality summaries

### Audit Findings Detail (`/audit?id=[id]`)
- **Score ring** — animated SVG compliance percentage with colour coding (green ≥80%, amber ≥50%, red <50%)
- **Per-verdict tiles** — Compliant / Non-Compliant / Warning / N/A counts
- **Ragas quality bars** — Faithfulness, Answer Relevance, Context Recall
- **Expandable finding cards** — cited clause, interactive Highlight on Page viewer modal, human override controls (`Auditor`/`Admin`), and persisted override audit trail
- **Download PDF** — one-click ReportLab scorecard export

### Additional Workspaces
- **Conversational RAG Chat (`/chat`):** Full-viewport split workspace with document switcher and mobile-friendly citations drawer
- **Custom Frameworks Builder (`/frameworks-builder`):** Admin rule checklist editor with `ConfirmDialog` deletion confirmation and non-admin read-only banner
- **Audit Scheduler & Exports (`/scheduler`):** Recurring cron audit manager, status toggles, and CSV / PDF exports
- **RAG Citations Explorer (`/search`):** Dense similarity search console with relevance scoring and page citations
- **Audit Version Comparison (`/compare`):** Side-by-side historical run selector (with document names), score deltas, and rule diff PDF export
- **Team & Access Management (`/team`):** Admin organization roster + role/status manager alongside self-service password change
- **Login / Register (`/login`):** Glassmorphic auth view + zero-backend **Interactive Demo Mode** switcher

---

## 🛠️ Installation & Setup

### Option 1: Docker (Dev & Production Stacks)

```bash
# Clone the repo
git clone https://github.com/HimanshuSh31/AegisPact.AI.git
cd AegisPact.AI

# Development stack (Postgres + Redis + Qdrant + API + Celery Worker + Celery Beat + Frontend + Flower + Nginx)
docker compose up --build -d

# Production hardened stack (TLS :443, internal-only DB/Redis/Qdrant ports, hidden /docs, fail-closed secrets)
# URL-encode special characters in POSTGRES_PASSWORD / REDIS_PASSWORD if present (e.g. @:/#%).
export POSTGRES_PASSWORD="strong_postgres_password"
export REDIS_PASSWORD="strong_redis_password"
export JWT_SECRET="replace_with_at_least_32_random_characters_secret"
export METRICS_TOKEN="strong_metrics_bearer_token"
export CORS_ORIGINS="https://your-domain.example"
export FLOWER_BASIC_AUTH="admin:strong_flower_password"
export TLS_CERT_DIR="./certs"   # contains fullchain.pem + privkey.pem
docker compose -f docker-compose.yml -f docker-compose.prod.yml up --build -d
```

| Service | Dev URL | Notes |
|---|---|---|
| Nginx Gateway | http://localhost | Routes `/` → Frontend and `/api/`, `/docs`, `/redoc`, `/openapi.json`, `/ws/`, `/api/v1/ws/` → API (`55M` upload limit + `limit_req` zones) |
| Dashboard (Next.js) | http://localhost:3000 | Prefix-free static export (`NEXT_PUBLIC_BASE_PATH=""`) served via Nginx |
| API + Swagger Docs | http://localhost:8000/docs | FastAPI REST + SSE/WS endpoints & `GET /metrics` |
| Qdrant Vector DB | http://localhost:6333/dashboard | Vector store REST API & Web UI (internal-only in prod compose) |
| Flower (Celery Monitor) | http://localhost:5555 | Protected via `FLOWER_BASIC_AUTH` (internal-only in prod compose) |

### Option 2: Local Dev (No Docker)

> When Redis is offline, the API automatically uses an in-memory rate limiter store; set `CELERY_ALWAYS_EAGER=True` with SQLite for local inline task execution without Postgres or Celery workers.

#### Backend

```bash
cd backend

# Install dependencies
pip install -r requirements.txt

# Copy and configure environment
cp .env.example .env

# Initialize database schema migrations
alembic upgrade head

# PowerShell: launch API (SQLite + eager Celery)
$env:DATABASE_URL="sqlite+aiosqlite:///./contract_auditor.db"
$env:CELERY_ALWAYS_EAGER="True"
$env:JWT_SECRET="your_secret_key_here"
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload

# Bash / Linux / macOS alternative:
# DATABASE_URL="sqlite+aiosqlite:///./contract_auditor.db" CELERY_ALWAYS_EAGER="True" JWT_SECRET="your_secret_key_here" python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

#### Frontend

```bash
cd frontend
npm install --legacy-peer-deps

# Development server (http://localhost:3000)
npm run dev

# Prefix-free local static export (outputs to frontend/out)
# PowerShell: $env:NEXT_PUBLIC_BASE_PATH=""; npm run build
# Bash: NEXT_PUBLIC_BASE_PATH="" npm run build
```

---

## 🌐 GitHub Pages Deployment

The static frontend dashboard deploys automatically via [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml) to **https://himanshush31.github.io/AegisPact.AI/**:
- **Interactive Demo Mode:** Click **"Explore Interactive Demo (No Backend Required)"** on `/login` to explore simulated contracts, compliance scorecards, interactive verdict overrides, comparisons, RAG search, contract chat, framework builder, and CSV/PDF exports directly in the browser without a backend server.
- **Static Routing & Base Path:** Uses query parameters (`/audit?id=[id]`), `trailingSlash: true`, `/AegisPact.AI` production base path in `next.config.mjs`, and `public/.nojekyll`.

---

## 🔌 API Reference

All API endpoints are versioned under `/api/v1/`. Interactive OpenAPI docs are served at `http://localhost:8000/docs`.

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/api/v1/auth/register` | Register user & organization (`ADMIN`) |
| `POST` | `/api/v1/auth/token` | Login and obtain JWT access token + HttpOnly refresh cookie |
| `GET` | `/api/v1/auth/me` | Return authenticated user profile & role |
| `POST` | `/api/v1/auth/refresh` | Rotate access/refresh tokens using HttpOnly cookie |
| `POST` | `/api/v1/auth/logout` | Revoke tokens and clear HttpOnly refresh cookie |
| `POST` | `/api/v1/auth/change-password` | Update password, bump `token_version`, and rotate session tokens |
| `POST` | `/api/v1/auth/stream-ticket` | Issue short-lived single-use `?ticket=` token for SSE/WebSocket streams |
| `GET` | `/api/v1/users` | List members in the current organization (Admin only) |
| `POST` | `/api/v1/users` | Onboard a user (`ADMIN` / `AUDITOR` / `VIEWER`) in the organization (Admin only) |
| `PATCH` | `/api/v1/users/{id}` | Toggle user active state/role with self-demotion guard (Admin only) |
| `GET` | `/api/v1/organization/settings` | Get masked org Slack webhook (`slack_webhook_configured`) & email settings (Admin only) |
| `PUT` | `/api/v1/organization/settings` | Update org alert settings with save-time DNS SSRF validation (Admin only) |
| `GET` | `/api/v1/activity` | List organization security & compliance activity log entries (Admin only) |
| `GET` | `/api/v1/documents` | List ingested documents (paginated) |
| `GET` | `/api/v1/documents/{id}` | Get sanitized document metadata & parsed layout manifest (`file_path`/`content_hash` omitted) |
| `POST` | `/api/v1/documents/upload` | Upload PDF/DOCX/TXT contract (magic-byte validated, 50 MB limit; SHA-256 vector cloning; Auditor/Admin) |
| `DELETE` | `/api/v1/documents/{id}` | Delete an unreferenced contract document and vector index (Admin only; `409` if referenced) |
| `GET` | `/api/v1/documents/{id}/pages/{page_number}` | Retrieve structured text, tables, and bounding boxes for a parsed page (`page_number >= 1`) |
| `GET` | `/api/v1/documents/{id}/search` | Hybrid BM25 + Dense RRF similarity explorer (`query` 1–500 chars; `[]` on zero match) |
| `POST` | `/api/v1/documents/{id}/chat` | Grounded Hybrid RAG chat across Ollama/OpenAI/Gemini (returns `mode` & `fallback`) |
| `GET` | `/api/v1/frameworks` | List compliance policy frameworks (org + global starter templates) |
| `POST` | `/api/v1/frameworks` | Create custom compliance framework (max 100 unique rules; Admin only) |
| `POST` | `/api/v1/frameworks/seed-defaults` | Ensure built-in compliance templates are seeded (Admin only) |
| `PUT` | `/api/v1/frameworks/{id}` | Update compliance framework metadata or rules (Admin only) |
| `DELETE` | `/api/v1/frameworks/{id}` | Delete compliance framework (Admin only; `409` if referenced) |
| `POST` | `/api/v1/audits/run` | Dispatch single contract compliance audit job (Auditor/Admin) |
| `POST` | `/api/v1/audits/batch` | Dispatch parallel batch audits (deduplicated, max 50 documents; Auditor/Admin) |
| `POST` | `/api/v1/audits/{id}/retry` | Retry audit cleanly — spawns a new `AuditJob` for completed/overridden runs to preserve `OverrideAuditLog`, atomically resets `FAILED` jobs (Auditor/Admin) |
| `DELETE` | `/api/v1/audits/{id}` | Cascade-delete a completed/failed audit job, override logs, and findings (Admin only; `409` if active) |
| `GET` | `/api/v1/audits` | List historical compliance audit jobs |
| `GET` | `/api/v1/audits/compare` | Compare two `COMPLETED` audit jobs side-by-side (includes `remediation_a`/`remediation_b`) |
| `GET` | `/api/v1/audits/compare/pdf` | Download comparative ReportLab PDF scorecard |
| `GET` | `/api/v1/audits/export` | Stream compliance audit logs as formula-safe CSV (max 5,000 rows; includes `Eval Mode` & `Error Message`) |
| `GET` | `/api/v1/audits/{id}` | Get audit job status + score |
| `GET` | `/api/v1/audits/{id}/findings` | Get per-rule findings |
| `GET` | `/api/v1/audits/{id}/override-history` | Fetch immutable `OverrideAuditLog` audit trail for a job |
| `GET` | `/api/v1/audits/{id}/pdf` | Download ReportLab styled PDF compliance scorecard |
| `POST` | `/api/v1/audits/{id}/findings/{finding_id}/override` | Submit a human verdict override justification (Auditor/Admin) |
| `GET` | `/api/v1/audits/{id}/stream` | Authenticated SSE real-time progress stream (`Authorization: Bearer` or `?ticket=`) |
| `WS` | `/api/v1/ws/audit/{job_id}` | Authenticated WebSocket live updates + initial snapshot (`Authorization: Bearer` or `?ticket=`) |
| `POST` | `/api/v1/schedules` | Create recurring contract compliance audit cron schedule (Admin only) |
| `GET` | `/api/v1/schedules` | List active & paused recurring audit cron schedules |
| `PATCH` | `/api/v1/schedules/{id}` | Pause, resume, or update cron expression of a schedule (Admin only) |
| `DELETE` | `/api/v1/schedules/{id}` | Delete recurring audit schedule (Admin only) |
| `GET` | `/api/v1/health/live` | Fast process liveness probe |
| `GET` | `/api/v1/health/ready` | Readiness check (DB + Redis + Qdrant probes) |
| `GET` | `/api/v1/health` | Aggregate health probe (internal URLs redacted) |
| `GET` | `/metrics` | Prometheus exposition endpoint (optional / prod-required `Bearer <METRICS_TOKEN>`) |

**Rate Limiting:** SlowAPI default `200 req/min` per client IP (resolved safely via `TrustedProxyHeadersMiddleware`, Redis-backed with `0.2s` socket timeouts and automatic in-memory fallback), plus stricter per-endpoint limits on auth (`10/min`–`20/min`), uploads (`30/min`), search (`30/min`), chat (`20/min`), audit dispatch (`10/min`–`20/min`), compare (`30/min`), PDF/CSV exports (`10/min`–`20/min`), overrides (`30/min`), and streams (`30/min`). Responses include `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, and `X-Request-ID`.

---

## 🧪 Testing

### Backend Suites & Migrations

Each integration test module configures its own isolated SQLite DB before importing `app.database`, so run each file in a separate `pytest` invocation from `backend/` (matching [`.github/workflows/test.yml`](.github/workflows/test.yml)):

```bash
cd backend

# PowerShell env defaults (in Bash, use `export VAR=...`)
$env:DATABASE_URL="sqlite+aiosqlite:///./test_contract_auditor.db"
$env:CELERY_ALWAYS_EAGER="True"
$env:JWT_SECRET="ci_test_secret_key_12345"

# Verify Alembic upgrade/downgrade cycle
alembic upgrade head
alembic downgrade base
alembic upgrade head

pytest tests/test_security_and_unit.py -v
pytest tests/test_integration.py -v
pytest tests/test_advanced_features.py -v
pytest tests/test_ocr_chat.py -v
pytest tests/test_polish.py -v
pytest tests/test_scheduler_exports.py -v
pytest tests/test_enterprise_enhancements.py -v
```

- **`test_security_and_unit.py` (9 tests):** PBKDF2-SHA256 & legacy rehash checks, cron parsing, TXT/DOCX parsing & chunked decompression limits, RAG chunker/embeddings/validators, CSV/XML sanitization, fallback Ragas evaluator, RBAC (`ADMIN` / `AUDITOR` / `VIEWER` + self-demotion guard), immutable `OverrideAuditLog` preservation on retry & FK cascade on delete, `TrustedProxyHeadersMiddleware` CIDR spoofing rejection, Gemini `x-goog-api-key` + error scrubbing, and Redis Pub/Sub client timeouts.
- **`test_enterprise_enhancements.py` (4 tests):** Heading-aware cross-page chunking, OpenAI/Gemini embeddings + chat + `llm_judge` evaluator, URL credential scrubbing, SSRF webhook rejection (incl. IPv4-mapped IPv6, disallowed/invalid ports, save-time DNS check & masking), idempotent starter template seeding & global read-only guards, SHA-256 shared file deletion safety, sanitized `DocumentDetailRead`, zero-match search `[]`, chat `mode`/`fallback`, batch deduplication, active-job delete guards, compare `409` + remediation fields, admin-only `/activity`, `auth.logout` logging, `X-Request-ID` sanitization, mixed-dim embedding guard, atomic refresh JTI claim, per-account login lockout, strict LLM status validation, and deactivated schedule owner fallback.
- **`test_integration.py`:** Core 6-step E2E pipeline — registration, framework creation, document ingestion, Stage A layout parsing, Stage B hybrid RAG audit, and Ragas metric assertions.
- **`test_advanced_features.py`:** Verdict overrides, ReportLab PDF downloads, semantic chunk search explorer, and version diff comparisons.
- **`test_ocr_chat.py`:** Scanned document OCR text extraction fallback and grounded conversational RAG chat.
- **`test_polish.py` & `test_scheduler_exports.py`:** Refresh cookie rotation, logout revocation, batch audits, `/metrics`, framework updates, comparative PDFs, CSV exports, and cron schedules.
- **`run_live_demo.py`:** End-to-end live smoke script against a running server (`http://localhost:8000`).

### Frontend Typecheck, Lint, Unit Tests & Build

```bash
cd frontend
npx tsc --noEmit
npm run lint -- --max-warnings 0
npm test
NEXT_PUBLIC_BASE_PATH="" npm run build
npm run build
```

Vitest (`npm test`) runs **29 unit/component tests across 4 suites**:
- `src/__tests__/api-and-auth.test.tsx` (15 tests): API error normalization, JWT expiry, memory-only JWT storage + cookie rehydration, transient-error session-hint preservation, staggered 401 refresh deduplication, stream-ticket WebSocket + single-shot SSE fallback, `DemoStore` zero-match search / webhook masking / wrappers, and `AuthProvider` races.
- `src/__tests__/components.test.tsx` (9 tests): `DropZone` multi-file validation + keyboard activation, `ConfirmDialog` Escape + focus trap/restoration, `ProgressStream` failure handling (including step-1 failures after later steps), `ToastProvider`, `SubpageHeader`, and Tailwind CSS utility scanning.
- `src/__tests__/audit-detail.test.tsx` (2 tests): Fail-closed `AuditDetailClient` override permissions across `null`, `VIEWER`, and `AUDITOR` users, plus remediation cards, LLM telemetry, `eval_mode` badges, and `FAILED` error banners.
- `src/__tests__/pages.test.tsx` (3 tests): Admin RBAC + `ConfirmDialog` in `SchedulerPage`, starter template badges/cloning/seeding in `PolicyBuilderPage`, and alert settings + org activity feed in `TeamPage`.

**CI:** GitHub Actions validates Backend SQLite & all 7 PostgreSQL 15 suites (against Alembic-migrated schemas), Docker Compose dev + prod configs and multi-stage image builds, TypeScript + zero-warning ESLint checks, Vitest suites, and both Next.js static export builds on every push/PR to `main`.

---

## 📁 Project Structure

```
AegisPact.AI/
├── backend/
│   ├── alembic/
│   │   ├── env.py
│   │   ├── script.py.mako
│   │   └── versions/
│   │       ├── 0001_initial_schema.py
│   │       └── 0002_enterprise_enhancements.py
│   ├── app/
│   │   ├── main.py          # FastAPI app, lifespan, middlewares, /metrics, legacy redirects
│   │   ├── deps.py          # Shared limiter, CORS origins, origin check & CSV sanitization
│   │   ├── routers/         # Modular API routers (auth, users, organization, documents, frameworks, audits, schedules, health)
│   │   ├── activity.py      # OrgActivityLog recorder helper
│   │   ├── auth.py          # PBKDF2-SHA256, JWT + jti revocation, stream tickets, RBAC
│   │   ├── config.py        # Pydantic Settings (LLM/embed providers, concurrency, proxy CIDRs)
│   │   ├── cron.py          # 5-field cron parser & next-run scheduler
│   │   ├── database.py      # Async SQLAlchemy engine, SQLite FK pragma & pool config
│   │   ├── evaluator.py     # Stage C: Ragas / LLM Judge evaluator + lexical fallback
│   │   ├── logger.py        # Structured JSON logging (structlog)
│   │   ├── middleware.py    # X-Request-ID & CIDR-aware TrustedProxyHeadersMiddleware
│   │   ├── models.py        # SQLModel ORM + Pydantic validators
│   │   ├── parser.py        # Stage A: Layout parser (PDF, streaming DOCX, TXT, OCR)
│   │   ├── pdf_generator.py # ReportLab PDF generator (scorecards, comparisons & redlines)
│   │   ├── rag_engine.py    # Stage B: Heading-aware chunker, Hybrid RAG, multi-provider LLM & scrubbing
│   │   ├── redis_pool.py    # Loop-scoped pooled Redis + Pub/Sub dedicated clients
│   │   ├── security_utils.py# Public HTTPS / SSRF validation for webhooks
│   │   ├── seed.py          # Built-in global starter compliance framework seeder
│   │   ├── streaming.py     # WebSocket AuditStreamManager + Redis Pub/Sub relay
│   │   ├── time_utils.py    # UTC datetime helpers
│   │   └── worker.py        # Parallel Celery task definitions, Beat scheduler & notifications
│   ├── tests/
│   │   ├── test_security_and_unit.py
│   │   ├── test_integration.py
│   │   ├── test_advanced_features.py
│   │   ├── test_ocr_chat.py
│   │   ├── test_polish.py
│   │   ├── test_scheduler_exports.py
│   │   ├── test_enterprise_enhancements.py
│   │   └── run_live_demo.py
│   ├── alembic.ini
│   ├── Dockerfile
│   ├── Dockerfile.worker
│   ├── .dockerignore
│   ├── requirements.txt
│   └── .env.example
├── frontend/
│   ├── Dockerfile               # Static Next.js export served via Nginx (:3000)
│   ├── .dockerignore
│   ├── .eslintrc.json
│   ├── next.config.mjs
│   ├── postcss.config.js
│   ├── tailwind.config.js
│   ├── tsconfig.json
│   ├── vitest.config.ts
│   ├── public/
│   │   └── .nojekyll            # Prevents GitHub Pages Jekyll from skipping _next/
│   └── src/
│       ├── app/
│       │   ├── page.tsx                 # Main compliance dashboard
│       │   ├── layout.tsx               # Root layout + ToastProvider
│       │   ├── icon.svg                 # App favicon
│       │   ├── globals.css              # Design tokens + animations
│       │   ├── login/page.tsx           # Auth & Demo Mode page
│       │   ├── audit/
│       │   │   ├── page.tsx             # Query-param findings wrapper (/audit?id=...)
│       │   │   └── AuditDetailClient.tsx
│       │   ├── search/page.tsx          # RAG search explorer
│       │   ├── compare/page.tsx         # Audit version comparison page
│       │   ├── chat/page.tsx            # Conversational RAG chat page
│       │   ├── frameworks-builder/page.tsx # Custom framework builder
│       │   ├── scheduler/page.tsx       # Cron audit scheduler & exports
│       │   └── team/page.tsx            # Organization team & RBAC manager
│   │   ├── components/
│   │   │   ├── dashboard/           # Modular WorkspaceHeader, Sidebar, AuditQueueTable & modal views
│   │   │   ├── ConfirmDialog.tsx        # Accessible confirmation modal
│   │   │   ├── DropZone.tsx             # Multi-file validated drag/keyboard contract uploader
│   │   │   ├── ProgressStream.tsx       # Live WebSocket (ticket) + SSE fallback progress widget
│   │   │   └── SubpageHeader.tsx        # Shared navigation header, role badge & Demo Mode banner
│   │   ├── lib/
│   │   │   ├── api.ts                   # Typed API client, memory JWT store & XHR upload progress
│   │   │   ├── auth.ts                  # Re-export of AuthProvider & useAuth
│   │   │   ├── auth-provider.tsx        # Race-safe auth state, cookie rehydration & Demo Mode
│   │   │   ├── demo.ts                  # Stateful client-side Demo Mode data & exporters
│   │   │   ├── nav.ts                   # Shared workspace navigation item definitions
│   │   │   ├── skeletons.tsx            # Skeleton loading components
│   │   │   ├── toast.tsx                # Accessible toast notification system
│   │   │   └── useDialogFocus.ts        # Shared modal focus trap & focus restoration hook
│   │   ├── test/
│   │   │   └── setup.ts                 # Vitest DOM + localStorage setup
│   │   └── __tests__/
│   │       ├── api-and-auth.test.tsx
│   │       ├── audit-detail.test.tsx
│   │       ├── components.test.tsx
│   │       └── pages.test.tsx
├── nginx/
│   ├── nginx.conf                       # Dev HTTP reverse proxy + rate limiting
│   └── nginx.prod.conf                  # Production HTTPS/TLS reverse proxy + HSTS
├── .github/
│   └── workflows/
│       ├── test.yml                     # Backend (SQLite + Postgres), Compose & Frontend CI
│       └── deploy-pages.yml             # GitHub Pages static frontend deploy
├── .gitignore
├── docker-compose.yml
├── docker-compose.prod.yml
└── README.md
```

---

## 🔧 Environment Variables

Copy `backend/.env.example` and configure:

| Variable | Default | Description |
|---|---|---|
| `ENV` | `development` | Runtime mode (`production` enforces non-default `JWT_SECRET` ≥32 chars at startup) |
| `DATABASE_URL` | PostgreSQL URL | SQLAlchemy async connection string (`sqlite+aiosqlite:///...` for local/CI) |
| `DB_POOL_SIZE` | `10` | SQLAlchemy Postgres connection pool size per process |
| `DB_MAX_OVERFLOW` | `5` | Maximum overflow connections above `DB_POOL_SIZE` |
| `REDIS_URL` | `redis://localhost:6379/0` | Redis for Celery, stream Pub/Sub, token revocation, and rate limiting |
| `CELERY_ALWAYS_EAGER` | `False` | Run Celery tasks inline in-process (`True` for local/CI without worker processes) |
| `ENABLE_IN_PROCESS_SCHEDULER` | `True` | Run FastAPI cron loop (set `False` in Compose where `celery-beat` handles scheduling) |
| `ALLOW_QUERY_TOKEN_AUTH` | `False` | Opt-in deprecated `?token=` stream auth in non-production only (always disabled in prod) |
| `QDRANT_URL` | `http://localhost:6333` | Qdrant vector database URL |
| `JWT_SECRET` | Dev fallback (rejected in `production`) | **Required in production (≥32 chars).** Signing secret for access/refresh JWTs |
| `JWT_ALGORITHM` | `HS256` | JWT signing algorithm |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | `15` | Access token lifetime in minutes (refresh cookies valid for 7 days) |
| `LLM_PROVIDER` | `ollama` | Inference backend: `ollama`, `openai`, or `gemini` |
| `OLLAMA_BASE_URL` | `http://localhost:11434` | Ollama inference server URL |
| `OLLAMA_MODEL` | `llama3:8b` | Model name for compliance auditing (`LLM_MODEL` alias supported) |
| `EMBED_MODEL` | `nomic-embed-text` | Ollama embedding model for dense search |
| `OPENAI_EMBED_MODEL` | `text-embedding-3-small` | OpenAI embedding model when `LLM_PROVIDER=openai` |
| `GEMINI_EMBED_MODEL` | `text-embedding-004` | Gemini embedding model when `LLM_PROVIDER=gemini` |
| `OLLAMA_TIMEOUT` | `30.0` | Request timeout in seconds for LLM API calls |
| `OPENAI_API_KEY` | `None` | API key when `LLM_PROVIDER=openai` |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | OpenAI-compatible API base URL |
| `GEMINI_API_KEY` | `None` | API key when `LLM_PROVIDER=gemini` (sent via `x-goog-api-key` header) |
| `ALLOW_MOCK_LLM` | `False` | Enable deterministic keyword fallback when the configured LLM provider is unreachable |
| `AUDIT_CONCURRENCY` | `4` | Max concurrent rule evaluations per audit job (clamped `1..10`) |
| `SEED_STARTER_FRAMEWORKS` | `True` | Auto-seed global starter compliance templates on API startup |
| `UPLOAD_DIR` | `./uploads` | Contract storage path (`/workspace/uploads` shared volume in Docker) |
| `MAX_UPLOAD_MB` | `50` | Maximum uploaded contract size in MB |
| `MAX_DOCX_UNCOMPRESSED_BYTES` | `26214400` | Maximum streamed uncompressed DOCX XML limit (25 MB) |
| `MAX_DOCX_ENTRIES` | `500` | Maximum ZIP entries permitted inside a `.docx` upload |
| `MAX_PDF_PAGES` | `250` | Maximum PDF page count processed by the parser |
| `CORS_ORIGINS` | `http://localhost:3000,...` | Comma-separated allowed CORS origins for the API |
| `TRUSTED_PROXY_CIDRS` | `127.0.0.1/32,::1/128,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16` | Trusted CIDR ranges for `X-Forwarded-For` / `X-Forwarded-Proto` resolution |
| `COOKIE_SAMESITE` | `lax` | Refresh cookie `SameSite` policy (`none` automatically enforces `Secure`) |
| `COOKIE_SECURE` | `False` | Whether refresh token cookies require HTTPS (`true` in production override) |
| `METRICS_TOKEN` | `None` | Bearer token for `GET /metrics` (fail-closed in production when unset) |
| `SLACK_WEBHOOK_URL` | `None` | (Optional) Slack webhook URL for audit completion alerts |
| `SMTP_HOST` | `None` | (Optional) Mail server host for HTML report delivery |
| `SMTP_PORT` | `587` | SMTP server port (`465` uses `SMTP_SSL`; `587`/others negotiate STARTTLS) |
| `SMTP_USER` | `None` | SMTP username |
| `SMTP_PASSWORD` | `None` | SMTP password |
| `SMTP_FROM` | `alerts@aegispact.ai` | Sender address for report emails |
| `SMTP_REQUIRE_TLS` | `False` | Require TLS negotiation (enforced on port `25` as well; forced `true` in prod Compose) |

Frontend build-time variables (`frontend/`):

| Variable | Default | Description |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | `http://localhost:8000/api/v1` | Backend API base URL used by the dashboard client |
| `NEXT_PUBLIC_BASE_PATH` | `""` (dev/Docker), `/AegisPact.AI` (prod) | Optional URL base path override for static exports |

Docker Compose stack variables (`docker-compose.yml` & `docker-compose.prod.yml`):

| Variable | Default | Description |
|---|---|---|
| `POSTGRES_DB` | `contract_auditor` | PostgreSQL database name |
| `POSTGRES_USER` | `postgres` | PostgreSQL username |
| `POSTGRES_PASSWORD` | `password123` (required in prod) | PostgreSQL password (no fallback in `docker-compose.prod.yml`; URL-encode special chars) |
| `REDIS_PASSWORD` | *(none in dev)* (required in prod) | Redis `--requirepass` secret required by `docker-compose.prod.yml` |
| `FLOWER_BASIC_AUTH` | `admin:aegispact2024` (required in prod) | Basic auth credentials (`user:pass`) for Celery Flower (`:5555`) |
| `TLS_CERT_DIR` | `./certs` | Directory mounted to `/etc/nginx/certs` in `docker-compose.prod.yml` |

---

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch: `git checkout -b feat/your-feature`
3. Commit your changes: `git commit -m "feat: description"`
4. Push and open a Pull Request

---

<div align="center">
  Built with ❤️ by <a href="https://github.com/HimanshuSh31">HimanshuSh31</a>
</div>
