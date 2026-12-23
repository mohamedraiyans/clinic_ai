# Clinic AI

An AI assistant for doctors. The doctor types a patient's complaint and exam findings. The AI either asks the doctor for the missing information or drafts the likely conditions and 2-3 medicines. The doctor reviews and edits the draft, then approves it. The app then issues a digitally signed PDF prescription and saves the visit in the patient's history.

> **The AI drafts, the doctor decides.** This is a decision-support prototype, not a medical device. It has not been clinically validated and must not be used on real patients without clinical, legal and regulatory review.

## Tech stack

| Part | Technology |
|---|---|
| Frontend | React + TypeScript (Vite) |
| Backend | Python 3.12, FastAPI, SQLAlchemy |
| Database | PostgreSQL 16 |
| PDF | ReportLab (with QR code) |
| AI | Azure OpenAI (primary), Groq / gpt-oss-120b (fallback), through the OpenAI SDK |
| Runtime | Docker Compose |

## Quick start

```bash
cp .env.example .env        # then fill in your keys (see below)
docker compose up -d --build
```

- App: http://localhost:5173
- API docs: http://localhost:8001/docs

`.env` needs: the database login, the Azure OpenAI endpoint/key/deployment, the Groq key, `SIGNING_SECRET` and `JWT_SECRET` (generate each with `openssl rand -hex 32`), the doctor allowlist and the Google OAuth client. `.env` is git-ignored. **Never commit it.**

### Doctor login (Google)

1. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials) create an **OAuth client ID** of type *Web application*.
2. Add this **Authorized redirect URI**: `http://localhost:8001/api/auth/google/callback`
3. Put the client ID and secret in `.env` (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`).
4. Put the **admin** Gmail address(es) in `ALLOWED_DOCTOR_EMAILS` (comma-separated). These accounts are permanent admins. Admins add other doctors in the app (**Doctors** link, top left): type the doctor's Gmail address and they can sign in with that Google account, no restart needed. **Only these accounts can sign in.** Everyone else is refused, even with a valid Google account. Removing a doctor archives them (signed out at once, past prescriptions stay valid) and an admin can restore them.
5. On first login a doctor fills in a profile (name, registration number, clinic). It is printed on every prescription they sign.

For local testing without Google, set `DEV_LOGIN=1`. The login page then shows an email box that still honours the allowlist. **Set it to `0` anywhere real.**

The database is created and filled with demo data on first start: 4 patients, 17 medicines and 1 demo doctor.

## How it works

```
Doctor                 Frontend              Backend (FastAPI)                 LLM
  | pick patient          |                        |                            |
  |---------------------->| GET /api/patients      |                            |
  | type complaint        |                        |                            |
  |---------------------->| POST /api/analyze ---->| 1. load patient + last visits
  |                       |                        | 2. remove name/ID (de-identify)
  |                       |                        | 3. send patient facts,    |
  |                       |                        |    complaint, formulary ->|
  |                       |                        |<-- JSON: questions OR     |
  |                       |                        |    conditions + medicines |
  |                       |                        | 4. safety-check each drug |
  |<-- questions / draft -|<-----------------------|                            |
  | answer, edit, approve |                        |                            |
  |---------------------->| POST /api/prescriptions| 5. re-check safety, sign,
  |                       |                        |    save, audit log
  |<-- signed PDF + QR ---|<-----------------------|
```

### 1. Analyze (`/api/analyze`)
- Loads the patient (age, sex, weight, pregnancy, allergies, conditions, current medicines) and their last 5 visits.
- **Strips name and ID before calling the AI.** The model never sees who the patient is.
- Sends the complaint and the clinic **formulary** (the list of allowed medicines) to the LLM and asks for JSON only.
- The AI returns one of two things:
  - `needs_info`: 1-3 short questions for the doctor. The doctor answers, and the AI runs again with the answers. After 6 answered questions it must give a final answer.
  - `ready`: ranked conditions (`most_likely` / `possible` / `less_likely` with reasoning), 2-3 medicines (dose, frequency, duration, instructions) and `red_flags` for urgent findings.

### 2. Safety checks (plain code, not AI)
After the AI answers, `backend/app/safety.py` checks every suggested medicine:

| Check | Result |
|---|---|
| Medicine not in the formulary | Dropped (AI can't invent drugs) |
| Patient allergy (name or drug class) | **Blocked** |
| Pregnant and medicine unsafe in pregnancy | **Blocked** |
| Patient below the medicine's minimum age | **Blocked** |
| Interaction with a current medicine (e.g. NSAID + warfarin) | **Warning** shown to the doctor |

Blocked medicines are not shown as options, only listed as "Blocked" with the reason. The same checks run again when the doctor signs, so edits can't bypass them.

### 3. Sign and store (`/api/prescriptions`)
- The doctor can edit or remove any medicine before approving.
- The server builds a signature with HMAC-SHA256 over the prescription (ID, patient, doctor, medicines, time) using `SIGNING_SECRET`.
- The prescription is saved in Postgres. The PDF is **built on demand** from that data, so there are no files to lose.
- The PDF has the clinic and doctor header, patient details, allergies, complaint, medicines, signature block and a **QR code**. Scanning it opens `/verify/{id}`, which recomputes the signature and shows whether the prescription is genuine and unaltered. The signature covers the prescription ID, patient, doctor, medicines and issue time. It does not cover the complaint text. For the QR to work from a phone, set `PUBLIC_BASE_URL` to the server's real address (not `localhost`).

### 4. Doctors and patients
- Doctors sign in with Google. The server checks the email against the allowlist and sets an HttpOnly session cookie (JWT, 12 hours). Every API route except `/api/verify` requires it.
- Any signed-in doctor can **add or edit patients** (name, age, sex, weight, pregnancy, allergies, conditions, current medicines). Input is validated and cleaned (duplicates dropped, a male patient can't be pregnant), and every change is saved in the audit log with a before/after diff, because allergies and current medicines drive the safety checks.
- PDFs open through a short-lived link (10 minutes) so they work in a new tab or an external PDF viewer.

### 5. Patient history
Every signed prescription appears in the patient's **Visit history** card (date, complaint, diagnoses, medicines, PDF link). The last 5 visits are also given to the AI, so it can notice repeated problems or treatments that did not work.

## Design rules

1. **The LLM never does safety checks.** Code does.
2. **Only formulary medicines** can be suggested.
3. **No patient identifiers go to the LLM.**
4. **No fake percentage scores.** LLM confidence numbers are not calibrated, so the AI gives ranked likelihood plus reasoning instead.
5. **Nothing is signed without the doctor's approval.** AI calls, history views and signatures are written to an `audit_log` table.
6. **Provider fallback:** if Azure OpenAI fails, the request goes to Groq.

## Project layout

```
backend/app/
  main.py      endpoints
  ai.py        prompt, provider fallback, JSON call
  safety.py    allergy / pregnancy / age / interaction checks
  pdf.py       prescription PDF + QR
  models.py    tables: doctors, patients, medicines, prescriptions, audit_log
  seed.py      demo data
frontend/src/
  App.tsx      the UI (patients, history, analyze, questions, prescription editor)
  api.ts       API client and types
docker-compose.yml   db + api + web
```

### API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/auth/google/login` | start Google sign-in |
| GET/PUT | `/api/auth/me` | current doctor / update profile |
| POST | `/api/auth/logout` | sign out |
| GET | `/api/patients` | list patients |
| POST | `/api/patients` | add a patient |
| PUT | `/api/patients/{id}` | edit a patient |
| GET | `/api/patients/{id}/history` | a patient's signed visits |
| POST | `/api/analyze` | AI draft or follow-up questions |
| POST | `/api/agent/ask` | ask the read-only assistant a question about one patient (tool calling) |
| POST | `/api/prescriptions` | approve, sign, save |
| GET | `/api/prescriptions/{id}/pdf` | signed PDF |
| GET | `/verify/{id}` | public page the QR code opens: green "Authentic" with doctor, registration, date and medicines (no patient identity), or red "Not valid" |
| GET | `/api/verify/{id}` | same check as JSON |

## Ask the assistant: a doctor's chat that calls tools

A **tool-calling agent** the doctor can talk to **on screen**. Select a patient, open the **Ask the assistant** card under the patient details, and ask in plain words (for example "Is amoxicillin safe for this patient?" and then "What about azithromycin instead?"). The model may call read-only tools to look facts up before it answers. Under each answer the screen lists the tools it used, with a badge (Blocked, Warning, Not blocked) and the raw result on click. The same agent also runs as a command-line demo. The loop is written by hand with the OpenAI-compatible API (no agent SDK), so every step is visible.

- **Screen:** `frontend/src/AskPanel.tsx`. Follow-up questions work because the last 6 chat messages are sent along. Each patient starts a fresh conversation.
- **API:** `POST /api/agent/ask` with `patient_id`, `question` (1 to 1000 characters) and `history`. It needs a signed-in doctor. History is cleaned on the server: only plain `user` and `assistant` text is kept, so a browser cannot inject `system` or `tool` messages. Tool results are never replayed, the model has to look facts up again.
- **Command line:** see below.

```
question → model asks for a tool → our code runs it → result goes back to the model → … → answer
```

Run it (the app containers must be up):

```bash
docker compose exec api python -m app.agent_demo --list                        # patient ids
docker compose exec api python -m app.agent_demo --patient 1 "Is Amoxicillin safe for this patient?"
docker compose exec -it api python -m app.agent_demo --patient 2               # type several questions
```

Example (patient 1 is allergic to penicillin). Each tool call is printed:

```
  step 1: model called check_medicine_safety({"medicine_name": "Amoxicillin"})
          -> {"found": true, "medicine": "Amoxicillin", "blocked": true, "warnings": [... allergic to penicillin]}
Answer (groq):
Amoxicillin is blocked for this patient because they are allergic to penicillin. (Used check_medicine_safety)
```

| Tool | What it does |
|---|---|
| `get_patient_summary` | age, sex, weight, pregnancy, allergies, conditions, current medicines (no name, no ID) |
| `list_recent_visits` | the patient's last signed prescriptions |
| `check_medicine_safety` | runs the same `safety.py` rules used when signing |
| `list_safe_medicines` | formulary medicines the rules do not block (**not the same as safe**) |

Rules it keeps (all covered by tests in `backend/tests/test_agent.py`):
- **Read-only.** There is no tool that edits, deletes, creates or signs anything.
- **The app chooses the patient, not the model.** The model never sees a name or ID, and cannot ask for another patient.
- **Safety verdicts come from code** (`safety.py`). The model only explains them, and the prompt forbids calling a medicine "safe".
- **Limits:** at most 6 rounds of tool calls and 4 tool calls per round. A bad tool name, bad JSON or bad arguments become an error message the model can read and recover from.
- **Audited.** Every question is written to `audit_log` with the tools used.
- The command line tries Groq first, then Azure OpenAI (`--provider azure` to reverse it). The screen follows the project's normal order: Azure first, Groq as fallback.
- **Privacy:** the model never sees the patient's name or ID. What the doctor types in the question box is free text and is not scrubbed, which is why the box says not to type the patient's name.

It is still a demo of the idea, not a finished feature: its answers are only as good as the model and the simple demo rules behind the tools, and there is no per-doctor rate limit on questions yet.

**Groq models change.** Groq retired `llama-3.3-70b-versatile`, which made the Groq fallback fail silently. The default is now `openai/gpt-oss-120b`. Set `GROQ_MODEL` in `.env`, and list what your key can use with `client.models.list()`.

## Testing

238 automated backend tests run in about a minute and a half. They check the safety rules, how the app handles the AI's answers, login and permissions, patient editing, prescription signing and verification, and the PDF.

### Where the tests are

```
backend/
  tests/                  <- all test files live here
    conftest.py           shared setup: test database, fake AI, logged-in doctor, helpers
    test_safety.py        allergy / pregnancy / age / interaction rules
    test_analyze.py       AI answers, formulary filter, privacy, Azure -> Groq fallback
    test_auth.py          login gate, allowlist, sessions, Google flow, doctor profile
    test_patients.py      add / edit patients, audit trail, visit history
    test_signing.py       signing, verify page, tamper detection, PDF links
    test_pdf.py           PDF content, wrapping, page breaks
    test_startup.py       database upgrade on startup, seed data
  pytest.ini              pytest settings
  requirements-dev.txt    test-only packages (pytest, pypdf)
.github/workflows/
  tests.yml               runs the tests automatically on GitHub for every push
```

### How to run them

This runs the tests on **your computer**. To run them on GitHub's servers instead, see [How to run the tests on GitHub's server](#how-to-run-the-tests-on-githubs-server). You need Docker running (the same Docker you use for the app). From the project folder:

```bash
docker compose --profile test run --rm tests
```

Wait for the last line, for example `238 passed in 95.14s`. Do not press Ctrl+C before it appears, or the run is cut short and only shows the tests done so far.

Run just one file, or just one test (add `-v` to see every test name):

```bash
docker compose --profile test run --rm tests sh -c "pip install -q --root-user-action=ignore -r requirements-dev.txt && python -m pytest tests/test_safety.py -v"
docker compose --profile test run --rm tests sh -c "pip install -q --root-user-action=ignore -r requirements-dev.txt && python -m pytest -k penicillin -v"
```

`-k penicillin` runs every test whose name contains "penicillin".

The `tests` service is not started by a normal `docker compose up`. It only runs when you ask for it with `--profile test`. It does not need the app to be running, only the `db` container, which starts by itself.

### How to read the result

| Output | Meaning |
|---|---|
| `.` | one test passed |
| `F` | one test failed. The details are printed at the end: which test, which line, expected vs actual value |
| `E` | the test could not run (setup error) |
| `238 passed` | everything is fine |
| `2 failed, 175 passed` | something broke. Read the `FAILED tests/...` lines at the bottom |

Test names read like sentences, for example `test_penicillin_allergy_blocks_amoxicillin`, so a failure tells you which rule broke.

### How to add a test

1. Open the file for that area, for example `backend/tests/test_signing.py`.
2. Add a function whose name starts with `test_`. Use the ready-made fixtures from `conftest.py`:
   - `client`: a signed-in doctor with a complete profile
   - `anon`: a visitor who is not signed in
   - `pid`: patient ids by name, e.g. `pid["Aisha Rahman"]`
   - `fake_ai`: the pretend AI. Script its answer with `fake_ai.ready(med("Amoxicillin"))`
   - `db`: a direct database session, for checking what was stored

```python
def test_penicillin_allergy_blocks_amoxicillin(client, pid, fake_ai):
    fake_ai.ready(med("Amoxicillin"), med("Paracetamol"))
    result = analyze(client, pid["Aisha Rahman"]).json()   # Aisha is allergic to penicillin
    assert [m["name"] for m in result["medicines"]] == ["Paracetamol"]
```

3. Run `docker compose --profile test run --rm tests` and check it passes.
4. A good habit: make the test fail first (break the code on purpose), then restore it. That proves the test really protects something.

### Running without Docker (optional)

If you have Python 3.12 and a Postgres server:

```bash
cd backend
pip install -r requirements.txt -r requirements-dev.txt
export TEST_DATABASE_URL=postgresql://USER:PASSWORD@localhost:5432/clinic_test   # Windows PowerShell: $env:TEST_DATABASE_URL="..."
python -m pytest
```

The database name must end in `_test`. It is created automatically if it does not exist.

### How to run the tests on GitHub's server

The command in "How to run them" runs on **your computer**. GitHub can run the same tests on **its own servers**. There are three ways to start it:

| Way | Steps |
|---|---|
| **Push code** (automatic) | `git commit` and `git push` to `main`. GitHub starts the tests by itself |
| **Run workflow button** (no code change) | 1. Open the repo's **Actions** tab. 2. Click **tests** in the left list. 3. Click the **Run workflow** drop-down on the right. 4. Leave "Make the backend job fail on purpose" unticked and click the green **Run workflow** button |
| **Wait for the schedule** | it also runs by itself every 6 hours |

**Where to see the result**
- **GitHub website:** Actions tab, click the newest run, then **backend**, then the step **`python -m pytest`**. The log ends with `238 passed`. A green ✓ means everything passed, a red ✗ means something failed. Click it and read the failing step.
- **VS Code:** install the *GitHub Actions* extension and sign in. The GitHub Actions panel lists the runs for the current branch. Use its refresh button if a new run does not show up.

A run takes about 2 minutes. If the screen shows a yellow spinner, it is still running.

**Local vs GitHub**

| | Local command | GitHub |
|---|---|---|
| Runs on | your computer, in Docker | GitHub's Linux servers |
| Starts when | you type the command | you push, press the button, or the schedule fires |
| Tests | the files on your disk, including changes you have not committed | only what you pushed |
| Result appears in | your terminal | the Actions tab and the VS Code panel |

Because GitHub only sees what you pushed, a test can pass locally and fail on GitHub if you forgot to push a file. Run both before you trust a change.

### Automatic runs and failure alerts (GitHub Actions)

The same tests run on GitHub without anyone pressing a button. The workflow is `.github/workflows/tests.yml`.

| When | What runs |
|---|---|
| every `git push` and every pull request | backend tests (238) and the frontend TypeScript check |
| **every 6 hours** (00:00, 06:00, 12:00, 18:00 UTC) | the same checks, even if nobody changed anything. This catches problems caused by outside changes, such as a new library version |
| when you click **Run workflow** | the same checks, on demand |

Times are UTC (Sweden is UTC+1 in winter and UTC+2 in summer). GitHub may start a scheduled run a few minutes late. Scheduled runs only happen on the `main` branch.

**What happens when a run fails**
1. The run shows a red ✗ in the Actions tab and in the VS Code GitHub Actions panel.
2. The `alert` job opens a GitHub issue called **"Automated tests are failing"** with the label `ci-failure`. It is **assigned to the person who triggered the run** (for a push, whoever pushed; for a scheduled run, whoever last edited the schedule line). Linked in the issue: the run and which job failed.
3. **GitHub emails the assignee** (the address on their GitHub account). No email password or secret is stored anywhere.
4. While the problem remains, later failures add a comment to the same issue instead of opening new ones, so the 6-hourly runs do not flood you.
5. When a run passes again, the issue is **closed automatically** with a link to the passing run.

**One-time setup for the email.** In GitHub open **Settings → Notifications**. Under **Actions**, tick **Email** and choose **Send notifications for failed workflows only**. Under **Subscriptions**, keep email on for "Participating, @mentions and custom".

**Test the alert without breaking anything**
1. On GitHub open **Actions → tests → Run workflow**.
2. Tick **"Make the backend job fail on purpose"** and run it.
3. After about 2 minutes the run is red, an issue appears and the email arrives.
4. Run the workflow again with the box unticked. The run turns green and the issue closes itself.

To stop the scheduled runs, delete the `schedule:` lines in `tests.yml`. To change how often, edit the cron line (`0 */6 * * *` means minute 0 of every 6th hour).

### Why the tests are safe to run

- **Own database.** Tests use `clinic_test` (the name must end in `_test`, or the tests refuse to start), never your real data. Every test starts from the same seeded data.
- **No real AI.** Azure and Groq keys are removed while testing and the model is replaced by a scripted fake. Tests are free, fast and give the same result every time.
- **Google is faked too**, so the whole Google sign-in flow (allowlist, bad state, unverified email, Google being down) is tested without Google.

### What each file protects

| File | What it protects |
|---|---|
| `test_safety.py` | allergy, pregnancy, minimum age and interaction rules for every medicine; formulary data sanity |
| `test_analyze.py` | AI answers are filtered by the safety rules; medicines outside the formulary are dropped; questions flow; **no patient name or ID is sent to the model**; Azure-to-Groq fallback |
| `test_auth.py` | **every API route requires login** except a fixed public list (the test fails if a new open route appears); allowlist; forged, expired and garbage sessions; Google flow; doctor profile |
| `test_patients.py` | validation and cleaning; every add/edit is audited with a before/after diff; visit history |
| `test_signing.py` | the server re-checks safety on signing; any change to medicines, dose, date or patient breaks verification; the verify page escapes HTML and never shows patient details; PDF links are scoped and expire |
| `test_pdf.py` | PDF content, long text wrapping, page breaks keep the signature on the last page |
| `test_startup.py` | database upgrade on startup and seed data are repeatable |
| `test_agent.py` | the tool-calling agent demo: the loop, bad tool calls from the model, the step limit, **read-only tools**, **no name or ID sent to the model**, provider fallback |

GitHub Actions runs the same tests (plus a TypeScript type-check of the frontend) on every push and pull request, **and automatically every 6 hours**. A failure opens an issue and emails the person who triggered the run. See [Automatic runs and failure alerts](#automatic-runs-and-failure-alerts-github-actions) and `.github/workflows/tests.yml`.

**When you change something**
- Changed a safety rule or the formulary: update `test_safety.py` first, then the code.
- Added an API route: it must require login. If it is meant to be public, add it to `PUBLIC_API_ROUTES` in `test_auth.py` and say why in the commit.
- Fixed a bug: add a test that fails without the fix. (The first run of this suite found two real bugs this way: a malformed session cookie caused a server error, and a very long unbroken word ran off the PDF page.)

What the tests do **not** cover: how good the real model's medical suggestions are (they vary and cost money, so check them by hand or with a small separate evaluation), and how the screens look.

## Deploying to Azure (local and server side by side)

The server version lives in [`deploy/`](deploy/README.md) and does **not** change how you run the project locally.

| | Local | Server |
|---|---|---|
| Start | `docker compose up -d` | `deploy/docker-compose.prod.yml` (a VM running Docker) |
| Web | Vite dev server, `localhost:5173` | built React app served by nginx, HTTPS through Caddy |
| Settings | `.env`, `DEV_LOGIN=1` | `deploy/.env` on the server only, `DEV_LOGIN=0` |
| Updates | you edit files, they reload | **continuous deployment**: push to `main`, tests pass, `deploy` workflow updates the server |

The deploy pipeline (`.github/workflows/deploy.yml`) only runs after the tests pass on `main`, deploys the exact tested
commit, checks the live site afterwards, and the server script rolls back to the previous commit if the new version does
not start. It stays switched off until the repository variable `DEPLOY_ENABLED` is `true`.
The full step-by-step guide, a security checklist and backup commands are in [`deploy/README.md`](deploy/README.md).

**Quick path** (details and exact fields are in the guide):
1. Create an Ubuntu 24.04 VM (2 vCPU, 4 GB or more) with a static IP and a DNS name. Open ports **22, 80 and 443**, and check them in the firewall rules.
2. Connect with SSH, install Docker, and `git clone` the repository.
3. `bash deploy/setup-env.sh <dns-name> <allowed-email>` creates the server's settings (new random secrets, hidden prompts for your keys).
4. Add the server address to your Google OAuth redirect URIs.
5. `bash deploy/deploy.sh "$(git rev-parse HEAD)"` for the first deploy, then open `https://<dns-name>`.
6. Add the GitHub secrets and variables, and set `DEPLOY_ENABLED=true` to switch on continuous deployment.

**A lesson from the first real deployment:** use an Azure account you own long-term, not a university or employer account. The
first deployment worked, but the university account was closed afterwards and the portal became unreachable. Nothing in
this repository depends on any one account, so the same steps work on a new Azure account or any other Ubuntu server.
The server scripts are also checked in CI (`shellcheck`, and a test for `setup-env.sh`).

## Known limitations (MVP)

- All allowlisted doctors share one patient list. There are no roles (admin) and no patient archive or delete.
- Google login was verified end-to-end only through the dev login. Test it against your own Google OAuth client before relying on it.
- The signature is an HMAC plus a typed name, not a certificate-based digital signature (PAdES).
- The formulary and interaction list are a small demo set. A real clinic needs its own formulary or a drug-interaction database.
- A visit is saved only when a prescription is signed.
- No frontend component or end-to-end tests yet (only a type-check).

## Roadmap

- Per-doctor signature images, roles (admin manages the allowlist), per-clinic patient scoping
- Real certificate-based PDF signing
- A `visits` table to store every consultation, with notes and vitals fields
- Real drug database and interaction checks
- Hard-stop rule for dangerous vitals (emergency banner, no medicines until confirmed)
- Voice dictation, guideline RAG, patient app, pharmacy e-prescription, EHR integration
- Frontend component tests, one end-to-end test (Playwright), a small real-model evaluation set, secret scanning in CI, and database migrations (Alembic)

## MCP server and client

The assistant's four read-only tools are also exposed through the [Model Context Protocol](https://modelcontextprotocol.io),
so any MCP client can use them.

```
MCP client (Claude Desktop, Inspector, app.mcp_client)
    | stdio (JSON-RPC)
app.mcp_server  --patient 1
    | ClinicTools -> safety.py (rules decide, not the model)
Postgres (read-only, every call written to audit_log)
```

Design choices:

- The patient is fixed when the server starts. No tool takes a patient argument and no tool returns a name or ID.
- Read-only. Nothing can edit, prescribe or sign.
- stdio only, so no network port is opened. Over HTTP it would need doctor authentication first.
- Arguments are validated, and each call is audited.

Try it:

```bash
docker compose exec api python -m app.mcp_client --patient 1                  # discover the tools
docker compose exec api python -m app.mcp_client --patient 1 --call check_medicine_safety medicine_name=Amoxicillin
docker compose exec api python -m app.mcp_client --patient 1 "Can I give this patient amoxicillin?"
```

Claude Desktop (Settings > Developer > Edit Config), with the stack running. Change the path to yours.
Use demo data only: the tool results are sent to the model behind the client.

```json
{
  "mcpServers": {
    "clinic-ai": {
      "command": "docker",
      "args": ["compose", "-f", "C:\\dev\\clinic-ai\\docker-compose.yml",
               "exec", "-T", "api", "python", "-m", "app.mcp_server", "--patient", "1"]
    }
  }
}
```

To avoid a "Failed" connector when Docker is closed, point Claude Desktop at the launcher instead (plain Python on your
laptop, standard library only). It stays between Claude and the real server. If Docker and the `api` container are
running, messages pass through; if Docker is off at start or stops mid-session, the launcher itself answers with one
`clinic_status` tool saying the app is offline, so the connector never shows as failed. When Docker is back, the next
request starts the real server again (checked every 5 s), with no Claude restart. Tests (no Docker needed):
`python scripts/test_clinic_mcp_launcher.py`.

```json
"clinic-ai": {
  "command": "python",
  "args": ["C:\\dev\\clinic-ai\\scripts\\clinic_mcp_launcher.py", "--patient", "1"]
}
```
