<div align="center">

<img src="https://img.shields.io/badge/AegisPact.AI-Enterprise%20Compliance-6366f1?style=for-the-badge&logo=shield&logoColor=white" alt="AegisPact.AI" />

# AegisPact.AI

### Automated Multi-Modal Contract & Compliance Auditor

[![CI](https://github.com/HimanshuSh31/AegisPact.AI/actions/workflows/test.yml/badge.svg)](https://github.com/HimanshuSh31/AegisPact.AI/actions/workflows/test.yml)
[![Python](https://img.shields.io/badge/Python-3.11-3776ab?logo=python&logoColor=white)](https://python.org)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.110.0-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com)
[![Next.js](https://img.shields.io/badge/Next.js-14-black?logo=nextdotjs&logoColor=white)](https://nextjs.org)
[![Deploy Pages](https://github.com/HimanshuSh31/AegisPact.AI/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/HimanshuSh31/AegisPact.AI/actions/workflows/deploy-pages.yml)

*An enterprise-grade legal technology platform that ingests complex multi-page contracts, extracts visual layout structure, runs Hybrid RAG compliance auditing, and evaluates quality using MLOps Ragas metrics — all served through a glassmorphic real-time dashboard.*

</div>

---

## ✨ Feature Overview

| Layer | Feature |
|---|---|
| 📄 **Document Ingestion** | Drag-and-drop upload · PDF/DOCX/TXT parsing · Visual layout extraction |
| 🔍 **Hybrid RAG Engine** | Dense embedding search + BM25 sparse retrieval fused via Reciprocal Rank Fusion |
| 🤖 **LLM Compliance Audit** | Structured schema prompting via Ollama (Llama3/Mistral) with citation + page tracking |
| 📊 **MLOps Ragas Metrics** | Faithfulness · Answer Relevance · Context Recall scorecards per audit job |
| ⚡ **Real-time Streaming** | SSE progress stream + WebSocket live updates for background Celery jobs |
| 🔐 **Auth & Multi-Tenancy** | JWT OAuth2 + HttpOnly refresh cookie rotation · `jti` revocation on logout/refresh · Org isolation · Admin RBAC |
| 🧩 **API v1 + Rate Limiting** | `/api/v1/` versioning · SlowAPI rate limits (200/min default, Redis/memory fallback) · `X-Request-ID` tracing |
| 🖨️ **PDF Scorecard Reports** | One-click ReportLab PDF export compiling metadata, stats, MLOps metrics, and color-coded findings |
| 🔍 **RAG Search Explorer** | Dense vector similarity retriever to search and extract verbatim citation paragraphs |
| 💬 **Conversational RAG Chat** | Grounded chat interface enabling interactive Q&A directly with contract clauses |
| 📄 **OCR Scanned Fallback** | Automated OCR layout extraction using `pytesseract` to parse scanned images and signed docs |
| 🔄 **Audit Version Compare** | Side-by-side versions scorecard diff comparing compliance scores, metrics, and rule verdicts |
| ✍️ **Verdict Overrides** | Human-in-the-loop audit overrides to update compliance scores with justification notes |
| 🏥 **Health & Metrics** | `GET /api/v1/health` probes DB, Redis, and Qdrant (with redacted URLs) · Prometheus `GET /metrics` |
| 📋 **Structured Logging** | JSON log lines via `structlog` with `event`, `level`, `timestamp` and context fields |
| 🔔 **Toast Notifications** | Slide-in success/error/warning/info toasts on every user action |
| 💀 **Skeleton Loaders** | Shimmer placeholders for stats, documents, findings, and audit headers |
| 📱 **Mobile Responsive** | Slide-over sidebar with hamburger menu · 44px touch targets · Responsive grid |
| 🧩 **Framework Builder** | Interactive UI to define, edit, and manage custom compliance checklists and rule severity |
| 📅 **Audit Scheduler** | 5-field Vixie cron scheduler + aliases (`cron.py`), batch audits, and formula-safe CSV / comparative PDF exports |
| 🚀 **CI/CD & Pages** | GitHub Actions — Backend tests, TypeScript + ESLint CI, and static GitHub Pages deploy |
| 🐳 **Docker Stack** | Nginx reverse proxy · Flower Celery monitor · Full compose orchestration |

---

## 🏛️ Architecture

```
┌─────────────────────────────────────────────────────────┐
│                    Nginx Reverse Proxy (:80)             │
│              /api/ → FastAPI   /  → Next.js              │
└────────────────────┬────────────────────────────────────┘
                     │
        ┌────────────┴──────────────┐
        ▼                           ▼
┌──────────────┐           ┌──────────────────┐
│  Next.js 14  │           │   FastAPI /api/v1 │
│  Dashboard   │◄──SSE/WS──│   + SlowAPI RL   │
│  :3000       │           │   :8000          │
└──────────────┘           └────────┬─────────┘
                                    │
              ┌─────────────────────┼──────────────────┐
              ▼                     ▼                   ▼
      ┌──────────────┐    ┌──────────────────┐  ┌────────────┐
      │  PostgreSQL  │    │  Celery Workers  │  │   Qdrant   │
      │  (SQLModel)  │    │  + Redis Broker  │  │  VectorDB  │
      └──────────────┘    └──────────────────┘  └────────────┘
                                    │
                        ┌───────────┴───────────┐
                        ▼                       ▼
               ┌──────────────┐       ┌──────────────────┐
               │  Stage A:    │       │  Stage B:        │
               │  Layout      │──────►│  Hybrid RAG +    │
               │  Parser      │       │  LLM Auditor     │
               └──────────────┘       └────────┬─────────┘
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
- Extracts reading-order text paragraphs, headers, and visual bounding-box coordinates
- Isolates tabular data and transforms it into Markdown grid structures for optimized LLM context injection
- Supports PDF (`pdfplumber` with `pytesseract` OCR fallback), DOCX (OOXML paragraph + table extraction), and plain text (`.txt`)

### 🔍 Stage B — Hybrid RAG & Verification Engine (`rag_engine.py`)
- **Semantic Chunker:** Dynamic semantic windowing (`_split_sentences`) preserving legal abbreviations and decimals so clauses stay intact
- **Dense Search:** Ollama embeddings (`nomic-embed-text`) indexed in Qdrant, with a deterministic token-hashed 384-dim unit vector and bounded 100-doc LRU cache fallback when offline
- **Sparse Search:** Self-contained BM25 term retriever for exact legal clause cross-references
- **Hybrid Routing:** Merges Dense + Sparse retrievers on `(page_number, text)` keys via **Reciprocal Rank Fusion (RRF)**
- **LLM Auditor:** Constrained `<contract_context>` prompting via Ollama (Llama3/Mistral) with Pydantic verdict normalization (`COMPLIANT`, `NON_COMPLIANT`, `WARNING`, `NOT_APPLICABLE`), citation/page tracking, and deterministic keyword fallback when Ollama is offline

### 📊 Stage C — MLOps Quality Evaluation (`evaluator.py`)
Runs post-audit scoring with **Ragas** (`datasets`) when available, and deterministic lexical overlap scoring (`eval_mode: "fallback"`) when LLM evaluators are offline:

| Metric | Description |
|---|---|
| **Faithfulness** | Factual groundedness — detects hallucinations |
| **Answer Relevance** | Precision of auditor explanations |
| **Context Recall** | Comprehensiveness of retrieved contract clauses |

---

## 🖥️ Dashboard Pages

### Compliance Workspace (Dashboard)
- Stat cards with skeleton loaders showing Contracts Ingested, Active Jobs, Completed Audits, Avg Score
- Drag-and-drop document uploader with live progress bar
- Search & status filters across the Audit Jobs Queue and Legal Contracts repository, plus a Parsed Contract Manifest modal viewer and Document/Audit Retry & Delete actions
- Compliance Score Trend SVG chart & per-job breakdowns inside the Ragas Monitor tab
- Audit trigger panel — select document + framework → dispatch to Celery
- Real-time SSE progress stream showing live pipeline steps

### Audit Findings Detail (`/audit?id=[id]`)
- **Score ring** — animated SVG compliance percentage with colour coding (green ≥80%, amber ≥50%, red <50%)
- **Per-verdict tiles** — Compliant / Non-Compliant / Warning / N/A counts
- **Ragas quality bars** — Faithfulness, Answer Relevance, Context Recall
- **Expandable finding cards** — each card shows the cited contract clause, human override controls, and AI reasoning
- **Download PDF** — one-click action to download styled ReportLab scorecards
- **Filter tabs** — filter by verdict type

### Conversational RAG Chat (`/chat`)
- Interactive multi-turn Q&A workspace grounded in indexed contract chunks with source page citations

### Custom Frameworks Builder (`/frameworks-builder`)
- Create, edit, and manage compliance frameworks and checklist rules directly in the browser

### Audit Scheduler & Exports (`/scheduler`)
- Configure recurring audit cron schedules, inspect active jobs, and trigger batch CSV/PDF exports

### RAG Citations Explorer (`/search`)
- Live vector search console to match semantic legal queries against parsed contract nodes
- Dynamic relevance percentage metrics showing cosine similarity confidence
- Source page references to instantly review original text bounds

### Audit Version Comparison (`/compare`)
- Select two historical audit runs side-by-side
- Full diffing analysis comparing compliance score differences, Ragas quality metrics, and rule verdict changes
- Verdict change indicators ("Improved!" / "Verdict Changed") highlighting redline revisions

### Team & Access Management (`/team`)
- Organization administrators can onboard reviewers or co-admins and toggle user active/role states in real time
- Self-service **Account Security** password update form for all signed-in users

### Login / Register
- Glassmorphic auth page with animated shield logo
- Tab-based Login / Register toggle

---

## 🛠️ Installation & Setup

### Option 1: Docker (Full Stack)

```bash
# Clone the repo
git clone https://github.com/HimanshuSh31/AegisPact.AI.git
cd AegisPact.AI

# Boot the full stack (Postgres + Redis + Qdrant + API + Celery Worker + Frontend + Flower + Nginx)
docker compose up --build -d
```

> **Production Note:** Override `JWT_SECRET` in your environment (or root `.env`) before deploying containers, and set `ENV=production` to enforce startup rejection of default fallback secrets.

| Service | URL | Notes |
|---|---|---|
| Nginx Gateway | http://localhost | Routes `/` → Frontend and `/api/`, `/docs`, `/redoc`, `/openapi.json`, `/ws/`, `/api/v1/ws/` → API (`55M` upload body limit) |
| Dashboard (Next.js) | http://localhost:3000 | Prefix-free static export (`NEXT_PUBLIC_BASE_PATH=""`) served via Nginx |
| API + Swagger Docs | http://localhost:8000/docs | Direct FastAPI endpoints & `http://localhost:8000/metrics` |
| Qdrant Vector DB | http://localhost:6333/dashboard | Vector store REST API & Web UI |
| Flower (Celery Monitor) | http://localhost:5555 | Protected via `FLOWER_BASIC_AUTH` (default `admin:aegispact2024`) |

### Option 2: Local Dev (No Docker)

> When Redis is offline, the API automatically uses an in-memory rate limiter store; set `CELERY_ALWAYS_EAGER=True` with SQLite for local inline task execution without Postgres or Celery workers.

#### Backend

```bash
cd backend

# Install dependencies
pip install -r requirements.txt

# Copy and configure environment
cp .env.example .env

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

# Run locally in development mode (http://localhost:3000)
npm run dev

# Prefix-free local static export (outputs to frontend/out)
# PowerShell: $env:NEXT_PUBLIC_BASE_PATH=""; npm run build
# Bash: NEXT_PUBLIC_BASE_PATH="" npm run build
```

---

## 🌐 GitHub Pages Deployment

The frontend dashboard is live on GitHub Pages at **https://himanshush31.github.io/AegisPact.AI/** and automatically deploys on every push modifying `frontend/**` or `deploy-pages.yml`:
- **Interactive Demo Mode:** Click **"Explore Interactive Demo (No Backend Required)"** on `/login` to explore sample contracts, compliance scorecards, interactive overrides, version comparisons, RAG search, conversational chat, policy builder, and CSV/PDF exports directly in the browser when no backend API is running.
- **Routing:** Uses client-side query string parameters (`/audit?id=[id]`) instead of dynamic path parameters to support static HTML hosting.
- **Base Prefix:** Production builds automatically prepend the `/AegisPact.AI` repository name prefix with `trailingSlash: true` (via `next.config.mjs`) and emit `.nojekyll` so `_next/static` assets and RSC prefetches serve cleanly on GitHub Pages, while local dev and Docker builds (`NEXT_PUBLIC_BASE_PATH=""`) remain prefix-free at `/`.
- **Workflow:** Deploys natively via `.github/workflows/deploy-pages.yml` (`actions/upload-pages-artifact@v5` + `actions/deploy-pages@v5`).

---

## 🔌 API Reference

All endpoints are versioned under `/api/v1/`. Interactive docs at **http://localhost:8000/docs**.

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/api/v1/auth/register` | Register user & organization |
| `POST` | `/api/v1/auth/token` | Login and obtain JWT access token (sets HttpOnly refresh cookie) |
| `POST` | `/api/v1/auth/refresh` | Rotate and issue new access/refresh tokens using HttpOnly cookie |
| `POST` | `/api/v1/auth/logout` | Logout user and clear HttpOnly refresh cookie |
| `POST` | `/api/v1/auth/change-password` | Update password, increment `token_version` to invalidate prior sessions, and rotate tokens |
| `GET` | `/api/v1/users` | List members in the current organization (Admin only) |
| `POST` | `/api/v1/users` | Add a team member to the current organization (Admin only) |
| `PATCH` | `/api/v1/users/{id}` | Activate/deactivate or update admin role for org member (Admin only) |
| `GET` | `/api/v1/documents` | List ingested documents (paginated) |
| `GET` | `/api/v1/documents/{id}` | Get document metadata and parsing status |
| `POST` | `/api/v1/documents/upload` | Upload a contract file (magic-byte validated, 50 MB limit) |
| `DELETE` | `/api/v1/documents/{id}` | Delete an unreferenced contract document and its vector index (Admin only) |
| `GET` | `/api/v1/documents/{id}/search` | Semantic vector cosine similarity + keyword chunk search |
| `POST` | `/api/v1/documents/{id}/chat` | Conversational RAG Chat with message history and citations |
| `GET` | `/api/v1/frameworks` | List compliance frameworks |
| `POST` | `/api/v1/frameworks` | Create a new framework + rules |
| `PUT` | `/api/v1/frameworks/{id}` | Update compliance framework metadata or checklist rules |
| `DELETE` | `/api/v1/frameworks/{id}` | Delete compliance framework configuration |
| `POST` | `/api/v1/audits/run` | Dispatch a single contract compliance audit job |
| `POST` | `/api/v1/audits/{id}/retry` | Re-run a completed or failed compliance audit job |
| `DELETE` | `/api/v1/audits/{id}` | Delete an audit job and its findings (Admin only) |
| `POST` | `/api/v1/audits/batch` | Dispatch parallel compliance audit jobs for multiple contracts |
| `GET` | `/api/v1/audits` | List historical compliance audit jobs |
| `GET` | `/api/v1/audits/compare` | Compare two audit jobs side-by-side |
| `GET` | `/api/v1/audits/compare/pdf` | Download side-by-side comparative PDF audit report |
| `GET` | `/api/v1/audits/export` | Export all completed compliance logs as a CSV file |
| `GET` | `/api/v1/audits/{id}` | Get audit job status + score |
| `GET` | `/api/v1/audits/{id}/findings` | Get per-rule findings |
| `GET` | `/api/v1/audits/{id}/pdf` | Download ReportLab styled PDF report scorecard |
| `POST` | `/api/v1/audits/{id}/findings/{finding_id}/override` | Submit a human verdict override justification |
| `GET` | `/api/v1/audits/{id}/stream` | Authenticated SSE real-time progress stream (`Authorization: Bearer` or `?token=`) |
| `WS` | `/api/v1/ws/audit/{job_id}` | Authenticated WebSocket live updates (`?token=` or `Authorization: Bearer`) |
| `POST` | `/api/v1/schedules` | Create recurring contract compliance audit cron schedule |
| `GET` | `/api/v1/schedules` | List active & paused recurring audit cron schedules |
| `PATCH` | `/api/v1/schedules/{id}` | Pause, resume, or update the cron frequency of a schedule (Admin only) |
| `DELETE` | `/api/v1/schedules/{id}` | Delete recurring audit schedule |
| `GET` | `/api/v1/health` | Health check (DB + Redis + Qdrant probes, internal URLs redacted) |
| `GET` | `/metrics` | Prometheus exposition scraper endpoint (optional `Bearer <METRICS_TOKEN>` auth) |

**Rate Limiting:** SlowAPI default `200 req/min` per IP (Redis-backed with automatic in-memory fallback), plus stricter endpoint limits (`10/min` on auth register/login & batch audits, `20/min` on token refresh & single audit runs, `30/min` on uploads & framework creation, `60/min` on reads & health). Headers: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`.

**Request Tracing:** Every response includes `X-Request-ID` for log correlation.

---

## 🧪 Testing

### Backend Suites

Each integration file configures its own isolated SQLite database (or `:memory:`) before importing `app.database`, so run each file in its own `pytest` invocation from `backend/` (matching [test.yml](.github/workflows/test.yml)):

```bash
cd backend

# PowerShell env defaults (in Bash, use `export VAR=...`)
$env:DATABASE_URL="sqlite+aiosqlite:///./test_contract_auditor.db"
$env:CELERY_ALWAYS_EAGER="True"
$env:JWT_SECRET="ci_test_secret_key_12345"

pytest tests/test_security_and_unit.py -v
pytest tests/test_integration.py -v
pytest tests/test_advanced_features.py -v
pytest tests/test_ocr_chat.py -v
pytest tests/test_polish.py -v
pytest tests/test_scheduler_exports.py -v
```

- **`test_security_and_unit.py`:** Cron parsing (`hourly`/`daily`/`weekly`, Vixie `OR` DOM/DOW, impossible-date rejection), DOCX/TXT parsing, sentence splitting/LRU eviction/validators, CSV & XML sanitization, fallback Ragas evaluator, RBAC (`is_admin`), cross-org isolation, JWT revocation on logout, magic-byte upload guards, and SSE JSON streaming.
- **`test_integration.py`:** Core 6-step pipeline — registration, framework creation, document ingestion, Stage A mocked PDF layout parser, Stage B hybrid RAG audit, and Ragas metric assertions.
- **`test_advanced_features.py`:** Verdict overrides, ReportLab PDF downloads, semantic chunk search explorer, and version diff comparisons.
- **`test_ocr_chat.py`:** Scanned document OCR text extraction fallback and grounded conversational RAG chat.
- **`test_polish.py` & `test_scheduler_exports.py`:** Refresh cookie rotation, logout cookie clearing, batch audits, `/metrics`, framework updates, comparative PDFs, CSV export, and cron schedules.
- **`run_live_demo.py`:** End-to-end live smoke script against a running server (`http://localhost:8000`).

### Frontend Checks

```bash
cd frontend
npx tsc --noEmit
npm run lint -- --max-warnings 0
```

**CI:** GitHub Actions runs all six backend `pytest` suites alongside frontend strict TypeScript compilation and zero-warning ESLint checks on pushes and PRs to `main`.

---

## 📁 Project Structure

```
AegisPact.AI/
├── backend/
│   ├── app/
│   │   ├── main.py          # FastAPI app, routes, middleware, WS Pub/Sub relay
│   │   ├── auth.py          # Stdlib PBKDF2-SHA256 + JWT & jti revocation
│   │   ├── config.py        # Environment settings
│   │   ├── cron.py          # 5-field cron parser & next-run scheduler
│   │   ├── database.py      # Async SQLAlchemy engine & dialect migrations
│   │   ├── logger.py        # Structured JSON logging (structlog)
│   │   ├── middleware.py    # X-Request-ID tracing
│   │   ├── models.py        # SQLModel ORM + Pydantic validators
│   │   ├── parser.py        # Stage A: Layout parser (PDF, DOCX, TXT, OCR)
│   │   ├── pdf_generator.py # ReportLab PDF generator
│   │   ├── rag_engine.py    # Stage B: Hybrid RAG engine
│   │   ├── evaluator.py     # Stage C: Ragas MLOps evaluator
│   │   ├── redis_pool.py    # Loop-scoped pooled async Redis helper
│   │   ├── time_utils.py    # UTC datetime helpers
│   │   └── worker.py        # Celery task definitions
│   ├── tests/
│   │   ├── test_security_and_unit.py
│   │   ├── test_integration.py
│   │   ├── test_advanced_features.py
│   │   ├── test_ocr_chat.py
│   │   ├── test_polish.py
│   │   ├── test_scheduler_exports.py
│   │   └── run_live_demo.py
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
│   ├── public/
│   │   └── .nojekyll            # Prevents GitHub Pages Jekyll from skipping _next/
│   └── src/
│       ├── app/
│       │   ├── page.tsx                 # Main compliance dashboard
│       │   ├── layout.tsx               # Root layout + ToastProvider
│       │   ├── icon.svg                 # App favicon
│       │   ├── globals.css              # Design tokens + animations
│       │   ├── login/page.tsx           # Auth page
│       │   ├── audit/
│       │   │   ├── page.tsx             # Query-param findings wrapper (/audit?id=...)
│       │   │   └── AuditDetailClient.tsx
│       │   ├── search/page.tsx          # RAG search explorer
│       │   ├── compare/page.tsx         # Audit compare page
│       │   ├── chat/page.tsx            # Conversational RAG chat page
│       │   ├── frameworks-builder/page.tsx # Custom framework builder
│       │   ├── scheduler/page.tsx       # Cron audit scheduler & exports
│       │   └── team/page.tsx            # Organization team & RBAC manager
│       ├── components/
│       │   └── SubpageHeader.tsx        # Shared navigation header & Demo Mode banner
│       └── lib/
│           ├── api.ts                   # Typed API client
│           ├── auth.ts                  # Auth hook, token store & Demo Mode toggle
│           ├── demo.ts                  # Stateful client-side Demo Mode data & exporters
│           ├── toast.tsx                # Toast notification system
│           └── skeletons.tsx            # Skeleton loading components
├── nginx/
│   └── nginx.conf
├── .github/
│   └── workflows/
│       ├── test.yml                     # Backend & frontend CI pipeline
│       └── deploy-pages.yml             # GitHub Pages static frontend deploy
├── .gitignore
├── docker-compose.yml
└── README.md
```

---

## 🔧 Environment Variables

Copy `backend/.env.example` and configure:

| Variable | Default | Description |
|---|---|---|
| `ENV` | `development` | Runtime mode (`production` rejects the default dev `JWT_SECRET` at startup) |
| `DATABASE_URL` | PostgreSQL URL | SQLAlchemy async connection string |
| `REDIS_URL` | `redis://localhost:6379/0` | Redis for Celery + rate limiting |
| `CELERY_ALWAYS_EAGER` | `False` | Force inline synchronous Celery execution (`True` for local/CI) |
| `QDRANT_URL` | `http://localhost:6333` | Qdrant vector database URL |
| `JWT_SECRET` | Dev fallback (rejected when `ENV=production`) | **Required in production.** Secret key for JWT signing |
| `JWT_ALGORITHM` | `HS256` | Signing algorithm used for access/refresh JWTs |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | `15` | Access token lifetime in minutes (refresh cookies valid for 7 days) |
| `OLLAMA_BASE_URL` | `http://localhost:11434` | Ollama inference server |
| `OLLAMA_MODEL` | `llama3:8b` | Model for compliance reasoning (`LLM_MODEL` alias supported) |
| `EMBED_MODEL` | `nomic-embed-text` | Ollama embedding model for dense search |
| `OLLAMA_TIMEOUT` | `30.0` | Timeout in seconds for Ollama LLM requests |
| `UPLOAD_DIR` | `./uploads` | Local file storage directory (`/workspace/uploads` shared volume in Docker) |
| `CORS_ORIGINS` | `http://localhost:3000,...` | Comma-separated allowed CORS origins for the API |
| `COOKIE_SAMESITE` | `lax` | Refresh cookie `SameSite` policy (`none` automatically sets `Secure`) |
| `COOKIE_SECURE` | `False` | Whether refresh token cookies require HTTPS |
| `METRICS_TOKEN` | `None` | Optional Bearer token required to scrape `GET /metrics` |
| `SLACK_WEBHOOK_URL` | `None` | (Optional) URL to post scorecards to a Slack channel |
| `SMTP_HOST` | `None` | (Optional) Mail server host for HTML report delivery |
| `SMTP_PORT` | `587` | Port for outgoing mail delivery |
| `SMTP_USER` | `None` | Username for mail authentication |
| `SMTP_PASSWORD` | `None` | Password for mail authentication |
| `SMTP_FROM` | `alerts@aegispact.ai` | Sender address for report emails |

Frontend build-time variables (`frontend/`):

| Variable | Default | Description |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | `http://localhost:8000/api/v1` | Backend API base URL used by the dashboard client |
| `NEXT_PUBLIC_BASE_PATH` | `""` (dev/Docker), `/AegisPact.AI` (prod) | Optional URL base path override for static exports |

Docker Compose stack variables (`docker-compose.yml`):

| Variable | Default | Description |
|---|---|---|
| `POSTGRES_DB` | `contract_auditor` | Postgres database name |
| `POSTGRES_USER` | `postgres` | Postgres username |
| `POSTGRES_PASSWORD` | `password123` | Postgres password |
| `FLOWER_BASIC_AUTH` | `admin:aegispact2024` | Basic auth credentials for Celery Flower (`:5555`) |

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
