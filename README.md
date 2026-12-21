# NEXUS AI — Enterprise Autonomous AI Agent Platform (`NEXUS WORKSPACE`)

A real-time, multi-agent, vendor-independent autonomous AI platform built with **FastAPI**, **SQLAlchemy**, **React + TypeScript + Vite**, **Tailwind CSS**, **Framer Motion**, and **Recharts**.

> **Honesty Guarantee:** No fake API connections, no fabricated token counts, no hardcoded offline AI responses disguised as live reasoning, and no simulated workflow animations.

## 1. Key Capabilities

- **Multi-Vendor Real LLM Architecture (`backend/app/llm/`)**: Official SDK adapters for **OpenAI**, **Google Gemini (`google-genai`)**, and **Anthropic Claude** with real async requests, streaming, model selection, latency measurement, error classification (`connected`, `not_configured`, `auth_failed`, `rate_limited`, `unavailable`), and provider-supplied token usage.
- **Explicit Dev Mode Separation**: `DevEchoProvider` is **disabled by default** (`NEXUS_ENABLE_DEV_ECHO=false`) and clearly labelled `[DEV_MODE_NO_LLM]` when explicitly enabled for pipeline smoke testing.
- **7 Real Specialized Agents (`backend/app/agents/`)**:
  1. `Orchestrator` — Coordinates execution DAG, retries, cancellation, human approval pauses, final streaming synthesis.
  2. `Planning Agent` — Uses real connected LLM (JSON mode) to create DAG plans with tool assignments and approval gates.
  3. `Research Agent` — Calls real Tavily Search API (`TAVILY_API_KEY`) and records verified source URLs.
  4. `Document Intelligence Agent` — Extracts PDF, DOCX, TXT, CSV, XLSX, performs page-aware chunking and RAG (real OpenAI/Gemini embeddings when configured, explicitly labelled lexical TF-IDF fallback when not).
  5. `Execution Agent` — Runs RBAC-checked, schema-validated tools (Pandas profiling, cleaning, read-only SQL, report generation, email drafting/sending, AST analysis, restricted Python sandbox, task creation).
  6. `Verification Agent` — Audits outputs against tool results and original instructions via LLM.
  7. `Memory Agent` — Retrieves approved preferences and past task summaries; persists searchable vault entries.
- **Real-Time SSE Streaming**: Live `EventSource` endpoint (`/api/workflows/{id}/stream`) with DB replay, live agent events, step durations, and real token streaming.
- **Enterprise Security**: PBKDF2-SHA256 password hashing, JWT authentication, RBAC (`admin` / `operator` / `viewer`), Fernet encryption for saved API keys (never returned to the browser), secret redaction in logs/audits, prompt-injection detection, AST-restricted Python execution sandbox, read-only SQL enforcement, and mandatory human approval before sensitive actions (`email_send`).
- **11 Distinct Redesigned UI Sections**: Command Centre, Agent Workspace (interactive neural mesh), Workflow Studio (DAG node flow), Approval Centre, Document Intelligence, Data Lab, Memory Centre, Monitoring Centre (honest telemetry), Audit Centre (CSV export), Connection Centre (live test probes), and Settings.

## 2. Configure Real API Credentials

Copy `backend/.env.example` to `backend/.env` and set any providers you want to use — **or** configure them encrypted via the **Connection Centre** inside the UI:

```env
NEXUS_LLM_PROVIDER=openai
NEXUS_LLM_MODEL=gpt-4o-mini
OPENAI_API_KEY=<your-openai-key>
GEMINI_API_KEY=<your-gemini-key>
ANTHROPIC_API_KEY=<your-anthropic-key>
TAVILY_API_KEY=<your-tavily-search-key>
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USERNAME=<your-email>
SMTP_PASSWORD=<your-app-password>
SMTP_FROM_EMAIL=<your-email>
```

Never commit `.env` files or API keys to Git.

## 3. Running Locally

### Option A — One-Click (Windows)
Run `start_nexus.bat` (opens backend on `http://127.0.0.1:8000` and frontend on `http://localhost:5173`).

### Option B — Manual
**Backend:**
```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

**Frontend:**
```powershell
cd frontend
npm.cmd run dev
```

Open **http://localhost:5173**, register the first account (automatically granted `admin` role), open **Connection Centre**, add your real API key, and click **Test Connection**.

## 4. Docker Deployment
```bash
cp backend/.env.example backend/.env
docker compose up --build
```

## 5. Running Tests
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```
