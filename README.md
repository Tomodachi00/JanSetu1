# JanSetu — Autonomous Multi-Agent Grievance Redressal Ecosystem (HackFusion 4)

JanSetu transforms conventional submit-and-wait grievance portals into an autonomous, policy-guarded, multi-agent redressal platform covering 16 talukas, 20 departments, 30 categories, and 800 historical grievance cases.

## Implemented Capabilities

1. **Conversational Multilingual Intake**: Accepts text and browser-recorded voice complaints in **English, Hindi (हिन्दी), and Marathi (मराठी)** via server-side `gemini-helium` multimodal intake. Extracts category, subcategory, taluka, landmark, urgency, sentiment, confidence, and missing details, requiring explicit citizen confirmation before creating a ticket.
2. **Safety & Policy Gatekeeper**: Enforces `grievance_category_master.csv` as the single source of truth alongside confidence thresholds (`0.75`). **Hard rule:** sensitive cases (`is_sensitive=true` or flagged confidential keywords) can **never** be auto-closed or auto-rejected and always mask citizen identity (`ANON-xxxx`) when `identity_hidden=true`.
3. **Case Memory (RAG)**: Indexes all 800 historical records from `mock_grievance_history.csv` locally using cross-lingual TF-IDF cosine similarity (no per-row live embedding API calls). Live submissions call `gemini-embedding-2` once per ticket to enrich duplicate matching. Retrieved cases serve strictly as supporting evidence.
4. **Duplicate Detection & Grouping**: Clusters semantically similar active complaints within the same taluka and a 48-hour time window into a shared Root Incident ID (`INC-2026-xxx`). Uses separate calibrated thresholds: **`0.78`** when comparing dense `gemini-embedding-2` vectors and **`0.42`** when falling back to lexical similarity. Every citizen grievance keeps its own unique reference number (`GRV-2026-xxxx`) and receives updates (zero silent drops).
5. **Predictive SLA Intelligence**: Compares open elapsed hours, duplicate cluster surge size, and dispute status against historical P50/P90 resolution hours and department SLA targets to trigger pre-emptive alerts before deadlines pass.
6. **Real-World Actions, Auth Persistence, Audit Logging & Observability**: Persists state and SHA-256 hashed officer sessions (`officer_auth`, `officer_sessions`) to **PostgreSQL** when `DATABASE_URL` is configured (or `/data/jansetu_db.json` locally), writes downloadable CSVs to `/data/`, triggers mock department webhooks and Email/WhatsApp notifications, logs every action with `{ actor, model, confidence, timestamp, reasoning }`, and automatically exports live submission traces to Langfuse v4 OpenTelemetry (`/api/public/otel/v1/traces`) when Langfuse keys are configured.

## 7-Phase Build Checklist

- [x] **Phase 1**: Folder structure, environment setup (`.env.example`), and seeded 3 CSV datasets (`grievance_category_master.csv` 30 rows, `department_directory.csv` 20 depts / 16 talukas, `mock_grievance_history.csv` 800 rows).
- [x] **Phase 2**: Cross-lingual RAG Vector Retriever and 48-hour Duplicate Incident Grouping helper.
- [x] **Phase 3**: Multilingual Voice + Text Intake Agent (`gemini-helium`) with draft confirmation flow.
- [x] **Phase 4**: Deterministic Policy Gatekeeper, Predictive SLA Engine, and Immutable Audit Logger.
- [x] **Phase 5**: Mock Webhook Dispatcher, WhatsApp/Email Outbox, and Langfuse-compatible Trace Inspector.
- [x] **Phase 6**: Citizen Chat Portal (Confirm / Dispute auto-reopen loop) and Officer/Admin Triage Dashboard.
- [x] **Phase 7**: Unit tests (`src/core/grievanceLogic.test.ts`), end-to-end verification of all 3 demo scenarios, and README checklist.

## 3 Demo Scenarios

1. **Routine Streetlight (Dispatched)**: Non-sensitive Marathi LED streetlight complaint in Nanded. Dispatched automatically, webhook fired, marked `Dispatched` until repair is confirmed, citizen can confirm or dispute anytime.
2. **Sensitive Bribery Case (Human Review Hold)**: Confidential Hindi bribery complaint in Degloor. Policy gate blocks auto-close, masks identity (`ANON-xxxx`), and holds strictly for Human Officer Review.
3. **Duplicate Water Burst & SLA Escalation**: Burst drinking water pipeline report in Nanded Ward 4. Links automatically into an active Root Incident cluster (`INC-2026-xxx`) while preserving its unique `GRV-2026-xxxx` ID and escalating SLA risk.

## Running Locally & Unit Tests

```bash
npm install
npm run dev
npm test
```

Set `GEMINI_API_KEY` in your environment (or AI Studio Secrets) for live multilingual voice/text intake and semantic embeddings. Optionally set `LANGFUSE_BASE_URL` (e.g. `https://jp.cloud.langfuse.com`), `LANGFUSE_SECRET_KEY`, and `LANGFUSE_PUBLIC_KEY` (or `LANGFUSE_PROJECT_ID`) to automatically export OpenTelemetry traces from every live submission to Langfuse Cloud v4; synced traces display a clickable public URL inside **Traces & Audit**.

## Deploying to Render with Managed PostgreSQL

This repository includes a `render.yaml` Blueprint that provisions both a managed PostgreSQL database (`jansetu-db`) and the production Node.js web service (`jansetu-web`) wired together via `DATABASE_URL`.

1. Push this project to a GitHub repository.
2. In Render, click **New + -> Blueprint** and select your repository.
3. Enter your environment secrets when prompted: `GEMINI_API_KEY`, and optionally `LANGFUSE_SECRET_KEY`, `LANGFUSE_PUBLIC_KEY`, and `LANGFUSE_PROJECT_ID`.
4. Render automatically runs `npm install --include=dev && npm run build`, which builds both the frontend (`vite build`) and backend bundle (`npm run build:server` → `dist-server/server.mjs`, now gitignored so stale builds cannot be committed). It then starts with `node dist-server/server.mjs`, creates the PostgreSQL tables (including `officer_auth` and `officer_sessions` so officer logins survive restarts), seeds the demo scenarios on first boot, and checks `/api/health`.
5. Check `GET /api/health` after deploy — it should return `"database": "postgres"`.

> **Note:** Render's free PostgreSQL tier expires after 30 days unless upgraded to a paid plan.

## Split Deployment: Frontend on Vercel + Backend on Render (Instant Loading Card)

To show the branded JanSetu loading preview immediately with zero Render "waking up" page:

1. Deploy the backend on Render as above and copy its URL (for example, `https://jansetu-web.onrender.com`).
2. Import the same GitHub repository into **Vercel** (`vercel.json` is already configured for Vite).
3. In Vercel **Project Settings → Environment Variables**, add:
   - `VITE_API_BASE_URL` = `https://<your-render-service>.onrender.com` (no trailing slash)
4. Deploy Vercel and copy your Vercel URL (for example, `https://jansetu.vercel.app`).
5. In Render **Environment**, set:
   - `CORS_ALLOWED_ORIGINS` = `https://<your-vercel-app>.vercel.app` (comma-separated if adding custom domains)
   - Optionally set `ALLOW_VERCEL_PREVIEWS` = `true` to allow `https://*.vercel.app` preview deployments.
6. Redeploy/restart Render. Visitors now see the JanSetu preview card instantaneously from Vercel's CDN while the app automatically retries and wakes the Render backend in the background.


