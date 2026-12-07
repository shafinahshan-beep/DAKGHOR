# DakGhor — Backend Plan

**Owner:** Backend lead · **Status:** Draft. The design doc (Step 0) needs the project lead's sign-off before we write code.

## What the backend does

We store emails and their status in a database, run the REST API for the dashboard and for apps, queue emails and retry failed sends, and manage credentials, domains, API keys, webhooks and metrics.

We **don't** touch SMTP protocol code (SMTP team) or the dashboard UI (Frontend team).

## Rules we never break

1. The SMTP server only says `250 OK` after the email is saved to disk **and** the database. If saving fails, we throw an error and SMTP replies `451`.
2. Passwords and API keys are stored hashed. DKIM keys and webhook secrets are stored encrypted.
3. No secrets or `.env` files in Git.
4. Nothing is exposed to the internet before SMTP AUTH and TLS work.

## Stack

Node.js (ESM, same as the SMTP code) · Express · PostgreSQL · Redis + BullMQ · argon2 for hashing · Vitest for tests · Docker Compose for local Postgres/Redis

## How the backend connects to SMTP

The SMTP server calls functions we provide:

| Function | When SMTP calls it | We return |
| :--- | :--- | :--- |
| `onMessage(email)` | Email received | `{ id }`, or throw → `451` |
| `onAuthenticate({ username, password })` | Client logs in (Slice 2) | Account info, or `null` |
| `onValidateSender({ from, account })` | `MAIL FROM` (Slice 6) | `true` / `false` |

---

## Steps

### Step 0 — Design doc
Write `backend/DESIGN.md` covering stack, database tables, API endpoints, the hook functions, slice breakdown, risks, and open questions. Agree the API format with Frontend and the hooks with SMTP.
**Done when:** the lead approves.

### Step 1 — Setup
`.gitignore`, `docker-compose.dev.yml` (Postgres + Redis), Express app, env config, logging, DB migrations, `/health` endpoint.
**Done when:** the app starts and `/health` shows the DB and Redis connected.

### Step 2 — Slice 1: Save & view emails
- `messages` table (`id`, `from`, `recipients`, `size`, `status`, `storage_key`, `received_at`)
- Save the raw `.eml` safely (write to a temp file, then rename, so a crash never leaves half a file)
- `onMessage` hook: save the file, insert the DB row, return the id
- API: `GET /api/messages`, `GET /api/messages/:id`, `GET /api/messages/:id/raw`

**Done when:** an email sent to the SMTP server shows up in the API.

### Step 3 — Slice 2: Logins
- Dashboard admin login (session cookie)
- `smtp_credentials` table; create (password shown once), list, revoke
- `onAuthenticate` hook + limit on failed login attempts

**Done when:** an unauthenticated sender is rejected and a valid login works.

### Step 4 — Slice 3: TLS status
Load the TLS cert paths from config; `GET /api/system/tls` returns the expiry date.
**Done when:** the dashboard can show when the cert expires.

### Step 5 — Slice 4: Queue & retries
- Put each email on a BullMQ queue; a worker sends it through a relay server
- `delivery_attempts` table (SMTP code + response for every try)
- `4xx` error → retry later with growing delays; `5xx` → mark `failed`
- If Redis is down, still save the email; a background job queues it later
- API: attempts timeline, manual retry, queue stats

**Done when:** a failed send retries by itself and eventually succeeds.

### Step 6 — Slice 5: Direct delivery
Swap the relay for the SMTP team's direct MX sender, add per-domain rate limits, and add per-domain error stats.
**Done when:** mail reaches Gmail/Outlook without a relay.

### Step 7 — Slice 6: Domains
- `domains` table; generate DKIM keys (private key encrypted)
- Show the DNS records to add, plus a "Verify DNS" endpoint
- `onValidateSender` hook: only verified domains can send

**Done when:** test emails pass SPF, DKIM and DMARC at Gmail.

### Step 8 — Slice 7: Sending API
- `api_keys` table (shown once, stored hashed)
- `POST /v1/emails`, with `Idempotency-Key` support so retries don't send twice
- Simple templates + a "Send test email" endpoint

**Done when:** an app can send an email with an API key.

### Step 9 — Slice 8: Bounces, webhooks, production
- `suppressions` table: never send to addresses that hard-bounced
- `webhooks`: signed events (`delivered`, `bounced`, `failed`) with retries
- Prometheus `/metrics`, analytics endpoint, old-email cleanup job
- Help DevOps with Dockerfiles and deployment

**Done when:** bounces auto-suppress, webhooks arrive signed, and metrics show in Grafana.

---

## Open questions

**SMTP team**
- How does `server.js` load our hooks: a direct import from `backend/`?
- Who creates message IDs? (We suggest the backend.)
- Their current `saveMessage` isn't crash-safe. Fix it, or replace it with ours?

**Frontend team**
- Agree the error format, pagination and status names.

**Project lead**
- One organization per install, or multiple projects?
- JavaScript or TypeScript?
- How long do we keep raw emails?
