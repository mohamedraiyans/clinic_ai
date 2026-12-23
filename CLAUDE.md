# Clinic AI

AI assistant for doctors. The doctor enters a patient's complaint and exam findings. The AI either asks the doctor clarifying questions or drafts likely conditions plus 2-3 medicines. The doctor edits and approves, and the app issues a digitally signed PDF prescription. **The AI drafts, the doctor decides.**

## Stack
- `backend/`: Python 3.12, FastAPI, SQLAlchemy, Postgres, ReportLab (PDF)
- `frontend/`: React + TypeScript (Vite), proxies `/api` to the api container
- Docker Compose runs `db` (Postgres 16), `api` (host :8001, container :8000), `web` (:5173)
- LLMs go through the OpenAI SDK: Azure OpenAI first (`AZURE_OPENAI_*`), Groq as fallback (`GROQ_*`). Groq retires models over time (llama-3.3-70b-versatile is gone); current default `openai/gpt-oss-120b`

## Commands
```bash
docker compose up -d --build     # start everything (http://localhost:5173, API :8001)
docker compose logs -f api       # backend logs
docker compose down              # stop (add -v to wipe the database)
cd frontend && npx tsc --noEmit  # type-check the frontend
docker compose --profile test run --rm tests   # backend test suite (about 1 minute)
```
Backend and `frontend/src` are bind-mounted, so edits reload automatically. Rebuild after changing `requirements.txt` or `package.json`. The DB is created and seeded on API startup (`backend/app/seed.py`).

## Layout
- `backend/app/main.py`: app setup only (startup, API-docs switch, router registration). Endpoints live in `backend/app/routers/`: `patients.py` (`/api/patients` GET/POST/PUT, `/history`, `/doctors`, `/care-team`; DELETE archives), `medicines.py` (formulary CRUD; DELETE archives), `analysis.py` (`/api/analyze`, `/api/agent/ask`), `prescriptions.py` (`/api/prescriptions`, `/pdf`), `verify.py` (`/api/verify/{id}`, `/verify/{id}`; CSS in `templates/verify.css`), `doctors.py` (`/api/doctors`: admin only, add, list, archive doctors). Request bodies are in `schemas.py`, the HMAC signature in `signing.py`.
- `backend/app/migrations.py`: the `MIGRATIONS` tuple. `create_all` never alters tables, so add new columns there as idempotent `ALTER TABLE ... IF NOT EXISTS`.
- `backend/app/auth.py`: Google OAuth login, allowlist, JWT session cookie, doctor profile, short-lived PDF link tokens, `current_doctor` dependency
- `backend/app/ai.py`: system prompt, provider fallback, JSON-mode call
- `backend/app/agent.py`, `agent_demo.py`, `frontend/src/AskPanel.tsx`: tool-calling assistant. On screen via `POST /api/agent/ask` (login required, history cleaned server-side) and as a CLI. Hand-written loop, 4 read-only tools, patient fixed by the caller. Rules: tools never write; the model never sees a name or ID or chooses the patient; safety verdicts come from `safety.py`; never let the model call a medicine "safe". Run: `docker compose exec api python -m app.agent_demo --patient 1 "question"`
- `backend/app/mcp_server.py`, `mcp_client.py`: the same four tools over MCP (stdio only, patient fixed by `--patient`, every call audited as `mcp_tool_call`), and a client that runs the `agent.py` loop through it. Never `print()` in the server (stdout is the protocol). An HTTP transport would need doctor login first.
- `backend/app/safety.py`: deterministic checks (allergy, pregnancy, min age, interactions)
- `backend/app/pdf.py`: prescription PDF with signature block and QR code
- `backend/app/models.py`, `seed.py`: tables and demo data (4 patients, 17 medicines, 1 demo doctor)
- `deploy/`: the Azure server version (prod compose with Caddy HTTPS, nginx web image, `deploy.sh` with rollback, runbook in `deploy/README.md`). **Never edit the root `docker-compose.yml` or the dev Dockerfiles for production needs**: add or change files in `deploy/` instead. `.github/workflows/deploy.yml` deploys only after `tests` passes on `main`, and is off unless the repo variable `DEPLOY_ENABLED` is `true`. Server settings live only in `deploy/.env` on the server (git-ignored); `DEV_LOGIN` must be 0 there. Test the prod stack locally with `docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.localtest up -d --build` (ports 8081/8444, runs next to the dev stack; env files need LF line endings). Validate workflow and script edits with actionlint, `bash -n` and shellcheck before pushing. GitHub's runner ships an **older shellcheck (0.9 to 0.10) than `koalaman/shellcheck:stable`**, and the older one reports extra notes (for example SC2015 on `A && B || C`), so also run `koalaman/shellcheck:v0.9.0` and write plain `if` statements. `deploy/setup-env.sh` creates the server's `deploy/.env` (hidden prompts, never print or paste that file); it is tested by `deploy/test-setup-env.sh`, which CI runs in the `deploy-scripts` job. Scripts that run on Linux must stay LF (see `.gitattributes`). The full runbook, including every real failure we hit, is `deploy/README.md`; keep it current when the deploy steps change.
- `frontend/src/`: `App.tsx` (login gate + workspace), `Login.tsx`, `PatientForm.tsx` (add/edit), `ProfileForm.tsx`, `api.ts` (client; 401 becomes `AuthError`). **The UI is Bootstrap 5 through React-Bootstrap, plus one small brand theme, `theme.css`** (cream, yellow, black pill buttons, serif headings), which only overrides Bootstrap's own variables. Build screens from its components (Modal, Offcanvas, Accordion, ListGroup, Toast, Form) and utility classes. Put colour and font changes in `theme.css`, don't write layout CSS, and don't use `window.confirm`: use `useConfirm()` (`Confirm.tsx`) for confirmations and `useToast()` (`Toasts.tsx`) for "saved" or error notices. Layout: a top navbar, a patient sidebar from `lg` up, and a slide-out patient drawer below that. Check new screens at 390, 820 and 1280 px wide. Changing `package.json` needs `docker compose build web`.

## Rules that must not be broken
1. **The LLM never does safety checks.** Allergies, pregnancy, age and interactions are checked in `safety.py`, in `/api/analyze` and again in `/api/prescriptions`. A blocked medicine can't be signed.
2. **The AI may only suggest medicines from the `medicines` table (the formulary).** Anything else is dropped in `/api/analyze`. Delete means archive (`archived_at`) for medicines and patients: read them with `active_medicines()` / `active_patient()` from `models.py`. Formulary changes go to `audit_log`, because their fields drive the safety checks.
3. **Send the LLM no patient identifiers.** `/api/analyze` strips `id` and `name`. Never add name, phone, address or national ID to the prompt.
4. **No numeric "% match" from the LLM.** It isn't calibrated. Use `most_likely` / `possible` / `less_likely` plus reasoning.
5. **Nothing is signed without explicit doctor approval**, and AI calls and signatures go into `audit_log`. The AI is optional: a doctor can write the prescription themselves ("Write prescription myself", `source: "manual"` on `POST /api/prescriptions`, recorded in the `rx_signed` audit row). That path uses the same formulary picker and the same server-side checks in `_validated_items`, so a hand-written prescription can never skip rules 1 and 2.
6. **Every `/api` route needs `Depends(current_doctor)`** except `/api/auth/*`, `/api/verify/{id}` and the HTML page `/verify/{id}` (public on purpose: QR target; must never show patient name or other identity; escape everything with `html.escape`). Only allowed emails may sign in; a Google account alone is not enough. Allowed = in `ALLOWED_DOCTOR_EMAILS` (permanent admins) or added by an admin in the app (`doctors` table, `role` doctor/admin, removing sets `archived_at`; archived doctors are signed out and refused). `/api/doctors` needs `Depends(current_admin)`. `DEV_LOGIN=1` is local testing only and must be `0` in production.
7. **Patient edits go to `audit_log`** with a before/after diff, because allergies and current medicines drive the safety checks. Doctors can't sign without `reg_no` and `clinic` in their profile.
8. **Run the test suite before saying work is done, and keep it green.** Tests live in `backend/tests/`, use their own `clinic_test` database (conftest refuses any name not ending in `_test`), and fake the LLM and Google, so never make a test call a real provider. A new route must require login or be added to `PUBLIC_API_ROUTES` in `test_auth.py`. When fixing a bug, add a test that fails without the fix. Changing a safety rule means updating `test_safety.py` too.
   CI is `.github/workflows/tests.yml`: runs on push, PR, every 6 hours and manually. Its `alert` job opens or updates a `ci-failure` issue assigned to the triggering user (GitHub emails them) and closes it when green again. Validate workflow edits with `docker run --rm -v "${PWD}:/repo" -w /repo rhysd/actionlint:latest` before pushing.
9. **Never commit or print `.env`.** It holds the API keys and `SIGNING_SECRET`. `.env.example` is the template.

## Known MVP shortcuts (good next tasks)
- Every doctor can open every patient. A patient can be assigned to several doctors (`patient_doctors` table): a doctor's new patient is assigned to them, any doctor can add or remove **themselves** (`POST/DELETE /api/patients/{id}/doctors/me`), and only admins assign other doctors (`PUT .../doctors`, `current_admin`). Changes go to `audit_log` as `patient_assigned`. `/care-team` shows the assigned doctors, doctors who signed prescriptions, and doctors who opened the record (from `history_viewed` audit rows). The assignment must never reach the LLM: it is only in `patient_out`, not `patient_dict`. Per-doctor or per-clinic patient scoping (hiding patients from other doctors) is not built, and the formulary can be edited by every doctor (only managing doctors is admin-only). Archived records cannot yet be restored from the screen. Google login needs a real OAuth client (`GOOGLE_CLIENT_ID/SECRET`) and was not tested against Google itself, only via dev login.
- Per-doctor signature images are not built (PDF prints the typed name).
- Vite polls for file changes (bind mounts on Windows send no events). `vite.config.ts` is baked into the web image, so rebuild `web` after editing it.
- Signature is HMAC-SHA256 (`SIGNING_SECRET`) plus a typed name. Real PAdES/certificate signing is future work.
- Formulary and interactions are a small demo set. Replace them with the clinic's real formulary or a drug-interaction API.
- Not tested yet: frontend components, end-to-end browser flow, real-model answer quality. Also not built: Alembic migrations (startup uses the `MIGRATIONS` list).
- Later ideas: voice dictation (Whisper), guideline RAG, patient app, pharmacy e-prescription, EHR integration.
