# DakGhor — Backend Plan (Step by Step)

**Owner:** Backend lead
**Source documents:** `PROJECT_PLAN.md`, `TEAM_INSTRUCTIONS.md`, `smtp/docs/BACKEND_HANDOFF.md`, `smtp/docs/SMTP_ENGINE.md`
**Status:** Draft v0.1. Step 0 (the design doc) must be signed off by the project lead before any production code.

---

## Where things stand today

- The SMTP team has finished Slice 1 ingestion. `smtp/server.js` listens on `127.0.0.1:2525`, and `smtp-session.js` calls `saveMessage()` from `src/storage/local-storage.js`, which writes `<uuid>.eml` + `<uuid>.json` to `data/messages/`.
- The **`onMessage` hook is not wired yet.** `handleSmtpConnection(socket)` takes no `options` argument. The SMTP team will add it when we are ready, so our first integration point is ours to define.
- There is no backend code, no database, no queue, and no `.gitignore` yet.

---

## Backend scope (from PROJECT_PLAN §2 and TEAM_INSTRUCTIONS)

**We own:** PostgreSQL schema and migrations, raw `.eml` storage, REST APIs (`/api/*` dashboard + `/v1/*` public), dashboard and API-key auth, Redis/BullMQ queues and the delivery worker, retries/DLQ, suppression, webhooks, secrets encryption, logging/metrics/health.

**We don't touch:** socket framing, dot-unstuffing, SMTP status codes, TLS handshakes, the MX client internals, DKIM signing internals (SMTP team), or React UI (Frontend team).

**Our hard rules (PROJECT_PLAN §4):**
1. `250` is only sent after the message is durable. `onMessage` must resolve **only** after storage + DB commit succeed, and throw otherwise (→ `451`).
2. No `rejectUnauthorized: false` anywhere in production config.
3. No secrets, DKIM keys, TLS keys, or `.env` files in Git.
4. Nothing listens publicly until AUTH (Slice 2) and STARTTLS (Slice 3) are verified.

---

## Proposed stack

| Concern | Choice | Why |
| :--- | :--- | :--- |
| Runtime | Node.js 22+ LTS, ESM | Same as the SMTP engine (`"type": "module"`), so the hooks can be plain imports |
| Language | JavaScript + JSDoc types (or TypeScript, team vote) | Matches the existing SMTP code; JSDoc gives editor type checks without a build step |
| HTTP | Express 5 | Named in PROJECT_PLAN; async error handling built in |
| Validation | Zod | One schema for request validation, and it can generate OpenAPI for the frontend contract |
| Database | PostgreSQL 16 | Named in PROJECT_PLAN; `jsonb`, partial indexes, `SKIP LOCKED` |
| DB access | Drizzle ORM + drizzle-kit migrations | Schema in code, versioned SQL migrations, thin over SQL |
| Queue | Redis 7 + BullMQ | Named in PROJECT_PLAN; backoff, delayed jobs, rate limiting built in |
| Password/key hashing | argon2id | Current OWASP recommendation |
| MIME parsing (previews) | `mailparser` | Parses headers/body/attachments for `GET /api/messages/:id` |
| Logging | pino (JSON) | Structured, fast; request IDs |
| Metrics | prom-client | Prometheus format (Slice 8) |
| Tests | Vitest + Supertest, real Postgres/Redis via Docker Compose | Integration tests against real services, not mocks |

### Repo layout (proposal; needs agreement with the SMTP team)

```
DAKGHOR/
├── smtp/                 # SMTP team (exists)
├── backend/              # us
│   ├── src/
│   │   ├── config/       # env loading + validation (zod)
│   │   ├── db/           # drizzle schema, migrations, client
│   │   ├── storage/      # StorageAdapter: local FS now, S3 later
│   │   ├── services/     # business logic (messageService, credentialService, ...)
│   │   ├── hooks/        # createSmtpHooks(): onMessage, onAuthenticate, onValidateSender
│   │   ├── api/          # express app, routes, middleware, error handler
│   │   ├── queue/        # BullMQ queues + job definitions
│   │   ├── workers/      # delivery worker, webhook worker, sweepers
│   │   └── lib/          # crypto, logger, ids, pagination
│   ├── test/
│   └── package.json
├── docker-compose.dev.yml  # postgres + redis for local dev
└── .gitignore
```

**Processes:** (1) SMTP server, which imports `createSmtpHooks()` from `backend/`; (2) API server; (3) worker(s). All three share `backend/src/services` and `db`, but run and scale separately.

---

## Cross-cutting decisions (lock these in Step 0)

**IDs:** UUIDv7 (time-sortable) for all primary keys. The SMTP engine currently generates UUIDv4. Either we accept the id it passes, or `onMessage` generates the id and returns it (preferred).

**Projects from day one:** every row (`domains`, `smtp_credentials`, `api_keys`, `messages`, ...) carries `project_id`. In Slice 1 there is just one default project. Adding this later would mean rewriting every table and query.

**Error format (every endpoint):**
```json
{ "error": { "code": "message_not_found", "message": "Message not found", "details": {}, "requestId": "req_..." } }
```

**Pagination:** cursor-based on `(created_at, id)`.
`GET /api/messages?limit=50&cursor=<opaque>` → `{ "data": [...], "nextCursor": "..." | null }`

**Message status enum:** `received → queued → sending → sent | deferred | failed | suppressed`
(`deferred` loops back to `sending` on retry; `failed` is terminal unless a manual retry is triggered.)

**Durability vs. Redis (the outbox rule):** `250` depends only on storage + Postgres. In `onMessage`: write raw → insert row in one transaction → commit → *try* to enqueue. If Redis is down, the row stays `queued` and a **sweeper** re-enqueues stuck rows every 30s. That avoids sending `451` because of Redis and stops clients from resending duplicates.

---

## Step-by-step plan

Each step lists what to build, what it unblocks, and how we know it's done. Don't start a step until the previous step's "Done when" passes.

### Step 0 — Design document (required by the project lead)
Write `backend/DESIGN.md` with the five required sections:
1. Architecture & stack (the table above, with justification)
2. Core design: ER diagram for all 8 tables, `onMessage`/`onAuthenticate`/`onValidateSender` contracts, BullMQ job shapes, endpoint list, error format
3. Slice 1–8 breakdown (Steps 2–9 below)
4. Edge cases, failure modes, security
5. Open questions & cross-team dependencies (see the end of this file)

Also publish `backend/openapi.yaml` (draft) for the Frontend team.
**Done when:** the lead signs off, and Frontend has agreed the API contract and SMTP has agreed the hook contract.

### Step 1 — Project foundation
- [ ] Root `.gitignore`: `node_modules/`, `.env*`, `data/`, `*.pem`, `*.key`. Ask the SMTP team to remove the committed `smtp/messages/` sample.
- [ ] `docker-compose.dev.yml` with Postgres 16 + Redis 7 (bound to `127.0.0.1` only)
- [ ] `backend/package.json`, ESLint + Prettier, Vitest
- [ ] `config/`: load env with zod and fail fast on missing vars; `.env.example` committed, `.env` not
- [ ] `lib/logger.js` (pino), request-ID middleware, central error handler that emits the error format
- [ ] Drizzle setup + first migration (empty), `npm run db:migrate`
- [ ] `GET /healthz` (process up) and `GET /readyz` (Postgres + Redis reachable)
- [ ] CI: lint + test on every PR

**Done when:** `docker compose up` + `npm run dev` gives a green `/readyz`, and CI passes.

### Step 2 — Slice 1: durable ingestion & message viewer
**Storage**
- [ ] `StorageAdapter` interface: `put(key, data)`, `get(key)`, `createReadStream(key)`, `delete(key)`
- [ ] `LocalFsStorage`: write to a temp file → `fsync` → `rename`, so a crash never leaves a half-written `.eml`. Key format `YYYY/MM/DD/<id>.eml`. (The current SMTP `saveMessage` doesn't fsync or rename; flag this to the SMTP team.)

**Database**
- [ ] `projects` (seed one default)
- [ ] `messages`: `id`, `project_id`, `source` (`smtp|api`), `from_address`, `recipients jsonb`, `subject` (extracted), `raw_storage_key`, `size_bytes`, `status`, `remote_address`, `received_at`, `updated_at`. Indexes on `(project_id, received_at desc, id)` and `status`.

**SMTP hook**
- [ ] `hooks/onMessage(email)`: generate id → `storage.put` → insert row → return `{ id }`; throw on any failure. If the DB insert fails after the file is written, delete the orphan file (or let a cleanup job remove it).
- [ ] Hand the SMTP team a PR or snippet: `handleSmtpConnection(socket, createSmtpHooks())`, with `saveMessage` as the fallback when no hook is given.

**API**
- [ ] `GET /api/messages`: filters `status`, `from`, `to`, `q` (subject), date range; cursor pagination
- [ ] `GET /api/messages/:id`: metadata + parsed headers, text body, HTML body (sent as raw data; the frontend renders it in a sandboxed iframe), attachment list (names/sizes only)
- [ ] `GET /api/messages/:id/raw`: streams the `.eml` with `Content-Type: message/rfc822` and `Content-Disposition: attachment`
- [ ] One-off script: import existing `data/messages/*.json` files into the DB

**Tests**
- [ ] `onMessage` throws when Postgres is down → SMTP sends `451` (end-to-end test with a real SMTP session)
- [ ] Kill the process mid-write → no partial `.eml` and no DB row without a file

**Done when:** an email sent via the SMTP test script shows up in `GET /api/messages`, and `/raw` returns identical bytes. Still localhost only.

### Step 3 — Slice 2: SMTP auth & credentials (+ dashboard login)
- [ ] `admin_users` table + dashboard login: argon2id password, session in an httpOnly, Secure, SameSite=Lax cookie; CSRF protection on mutating routes; login rate limit
- [ ] `smtp_credentials`: `id`, `project_id`, `domain_id` (nullable until Slice 6), `username` (unique), `password_hash`, `is_active`, `last_used_at`, `created_at`, `revoked_at`
- [ ] Credentials CRUD: `POST /api/smtp-credentials` generates a random password and returns it **once**; only the hash is stored. `GET` lists (never returns secrets). `DELETE` revokes (soft delete).
- [ ] `hooks/onAuthenticate({ username, password })` → `{ projectId, credentialId, domainId }` or `null`. Constant-time behaviour for unknown users (hash a dummy password anyway). Update `last_used_at` asynchronously.
- [ ] Brute-force protection: failed attempts per IP + username counted in Redis; temporary lockout
- [ ] Store `credential_id` on `messages`

**Done when:** an unauthenticated `MAIL FROM` gets `530`, a revoked credential gets `535`, and a valid one is accepted.

### Step 4 — Slice 3: TLS config & cert health
- [ ] Config: `TLS_CERT_PATH`, `TLS_KEY_PATH`; validate at boot (files exist and parse) and pass to the SMTP engine
- [ ] `GET /api/system/tls` → `{ subject, issuer, validFrom, validTo, daysRemaining, status: ok|expiring|expired|missing }`
- [ ] Warning log/metric when `daysRemaining < 14`

**Done when:** the dashboard can show cert expiry, and the server refuses to boot with an invalid cert in production mode.

### Step 5 — Slice 4: queue, worker, relay delivery
- [ ] Queue `delivery`; job data `{ messageId, attempt }` only (the worker loads everything else from the DB). Job id = `messageId` to prevent duplicates.
- [ ] `onMessage` now also sets status `queued` and enqueues after commit (outbox rule above)
- [ ] Sweeper: re-enqueue messages stuck in `queued` or `sending` longer than N minutes
- [ ] Delivery worker: load message → status `sending` → call `transport.deliver()` → record the attempt → update status
- [ ] **Transport interface** (agree with SMTP team): `deliver({ from, recipients, raw }) → [{ recipient, ok, code, enhancedCode, response, temporary }]`. The Slice 4 implementation is an upstream relay (config: host/port/user/pass, TLS verified); Slice 5 swaps in direct MX.
- [ ] `delivery_attempts`: `id`, `message_id`, `recipient`, `attempt_number`, `smtp_code`, `enhanced_code`, `smtp_response`, `mx_host`, `error`, `duration_ms`, `created_at`
- [ ] Per-recipient status table `message_recipients(message_id, recipient, status, last_attempt_at)`, because one message can succeed for one recipient and defer for another
- [ ] Retry policy: exponential backoff with jitter (1m, 5m, 15m, 1h, 4h, ... up to ~72h), then `failed` + move to `delivery-dlq`
- [ ] `4xx` → `deferred` + retry; `5xx` → `failed` for that recipient, no retry
- [ ] `POST /api/messages/:id/retry` (only from `failed`/`deferred`); `GET /api/messages/:id/attempts` (timeline)
- [ ] `GET /api/queues`: waiting/active/delayed/failed counts + DLQ list

**Done when:** a relay outage causes `deferred` + automatic retry, recovery delivers the message, SMTP clients are never blocked, and a manual retry works.

### Step 6 — Slice 5: direct MX delivery (mostly SMTP team; we support)
- [ ] Swap the transport to the SMTP team's MX client via config flag `DELIVERY_MODE=relay|mx`
- [ ] Per-domain rate limiting: BullMQ group/limiter, or a Redis token bucket keyed by recipient domain (e.g. Gmail max N/min)
- [ ] Group recipients by domain so each job delivers to one domain
- [ ] `GET /api/diagnostics/domains`: per recipient-domain success/defer/fail counts + top error codes over a time window

**Done when:** mail reaches a real Gmail/Outlook inbox without a relay, and per-domain errors are visible.

### Step 7 — Slice 6: sending domains & DNS auth
- [ ] `lib/crypto.js`: AES-256-GCM envelope encryption with `DAKGHOR_MASTER_KEY` from env; store `key_version` so keys can be rotated
- [ ] `domains`: `id`, `project_id`, `name` (unique), `dkim_selector`, `dkim_public_key`, `dkim_private_key_encrypted`, `spf_status`, `dkim_status`, `dmarc_status`, `ptr_status`, `last_checked_at`, `verified_at`
- [ ] `POST /api/domains` generates an RSA-2048 DKIM keypair and returns the exact DNS records to publish (`TXT` SPF, `TXT <selector>._domainkey`, `TXT _dmarc`, expected PTR)
- [ ] `POST /api/domains/:id/verify`: live DNS lookup (`node:dns/promises`), with per-record pass/fail + what was found vs expected
- [ ] Background re-verification daily
- [ ] `hooks/onValidateSender({ from, account })`: the sender domain must be verified and belong to the credential's project
- [ ] Provide decrypted DKIM key material to the SMTP team's signer at send time (never logged, never returned by the API)

**Done when:** a test message passes SPF, DKIM and DMARC at Gmail ("Show original"), and an unverified domain gets `550`.

### Step 8 — Slice 7: REST sending API, MIME builder, templates
- [ ] `api_keys`: `id`, `project_id`, `name`, `prefix` (first 8 chars, shown in UI), `key_hash` (SHA-256 is fine for high-entropy keys), `scopes`, `last_used_at`, `revoked_at`. Format `dg_live_<random>`, shown once.
- [ ] `Authorization: Bearer` middleware; per-key rate limiting (Redis)
- [ ] `POST /v1/emails`: `{ from, to[], cc[], bcc[], subject, html, text, attachments[], headers, templateId, variables }` → `202 { id, status: "queued" }`
- [ ] Idempotency: `Idempotency-Key` header → `idempotency_keys(api_key_id, key, request_hash, response, created_at)`; same key + same body → replay the stored response; same key + different body → `409`; expire after 24h
- [ ] MIME builder (nodemailer's `MailComposer` or similar) → the same pipeline as SMTP (storage → `messages` with `source=api` → queue)
- [ ] Suppression + sender-domain checks are shared code with the SMTP path
- [ ] `templates`: `id`, `project_id`, `name`, `subject`, `html`, `text`, `version`; render with escaping on (Handlebars or similar)
- [ ] `POST /api/test-email` for the dashboard tool
- [ ] Payload limits (e.g. 10 MB total, max attachments)

**Done when:** `curl POST /v1/emails` delivers, a retry with the same idempotency key doesn't send twice, and a template renders.

### Step 9 — Slice 8: bounces, suppression, webhooks, production ops
- [ ] `suppressions`: `project_id`, `email` (lowercased), `reason` (`hard_bounce|complaint|manual|unsubscribe`), `source_message_id`, `created_at`; unique `(project_id, email)`
- [ ] Check suppression **before** queueing (SMTP + API) and again in the worker; suppressed recipients get status `suppressed`
- [ ] Bounce intake: the SMTP team parses DSNs and calls `onBounce({ messageId, recipient, code, diagnostic })`; hard `5xx` → add suppression
- [ ] Suppression CRUD API + CSV import/export
- [ ] `webhooks`: `id`, `project_id`, `url`, `events[]`, `secret_encrypted`, `is_active`. `webhook_deliveries` log.
- [ ] Webhook worker: HMAC-SHA256 over `timestamp.body`, headers `DakGhor-Signature` + `DakGhor-Timestamp`; retries with backoff; disable after repeated failures. Block private/internal IPs (SSRF protection).
- [ ] Events: `email.delivered`, `email.deferred`, `email.bounced`, `email.failed`
- [ ] Metrics at `/metrics`: `dakghor_messages_received_total{source}`, `dakghor_deliveries_total{result}`, `dakghor_queue_depth{queue}`, `dakghor_delivery_duration_seconds`, `dakghor_webhook_failures_total`; protect it (internal network or token)
- [ ] `GET /api/analytics?from&to&interval`: sent/deferred/bounced/failed time series
- [ ] Retention jobs: delete `.eml` + attempts older than N days (configurable)
- [ ] Hand off to DevOps: Dockerfiles for api/worker, env reference, migration-on-deploy step, backup notes (Postgres dump + storage dir)

**Done when:** a hard bounce auto-suppresses the address, webhooks arrive signed and verifiable, and the Grafana dashboard shows live metrics.

---

## Edge cases & failure modes to cover in the design doc

| Scenario | Handling |
| :--- | :--- |
| Postgres down during `onMessage` | Throw → `451`; delete or later clean up the orphan `.eml` |
| Redis down during `onMessage` | Still `250` (row committed); sweeper enqueues later |
| Worker crashes mid-send | BullMQ stalled-job recovery; sweeper resets `sending`; possible duplicate send (accepted at-least-once; document it) |
| Same message, mixed results per recipient | Per-recipient status table |
| Huge `.eml` (SMTP cap is 1 MB, API cap 10 MB) | Stream `/raw`, never load whole files into API memory |
| Envelope sender `""` (bounces) | Allowed by schema (`from_address` nullable/empty) |
| Header injection in API `subject`/`headers` | Reject CR/LF in header values |
| Revoked credential mid-session | Check `is_active` on each auth; existing sessions finish their current message |
| Clock skew on webhook timestamps | Recommend a ±5 min tolerance to receivers |
| Secrets in logs | pino `redact` for passwords, keys, auth headers, raw bodies |

---

## Open questions & cross-team dependencies

**With the SMTP team**
1. Will `smtp/server.js` import `createSmtpHooks()` from `backend/`, or should there be a shared package? (Proposal: import directly; same repo.)
2. Who generates message IDs? (Proposal: backend, returned from `onMessage`.)
3. Should `saveMessage` be made crash-safe (temp + fsync + rename), or should we replace it entirely with our `StorageAdapter`?
4. The exact `transport.deliver()` result shape (Step 5) and how DKIM key material is passed (Step 7)
5. Bounces need inbound mail on port 25 for DSNs. Is that in scope, and when?

**With the Frontend team**
6. Agree the OpenAPI draft, error format, cursor pagination, status enums
7. Live updates: polling (proposed for Slices 1–3) vs SSE for the queue monitor (Slice 4+)
8. Should the `GET /api/messages/:id` HTML body be returned raw (frontend sandboxes it) or pre-sanitized? (Proposal: raw + strict sandboxed iframe on their side, and optionally a sanitized copy too.)

**With the project lead / DevOps**
9. Single tenant (one org per install) or multiple projects visible in the UI? (Schema supports both via `project_id`.)
10. TypeScript or JavaScript for the backend?
11. Default retention period for raw emails
12. Object storage (S3/MinIO) needed in v1, or local disk only?

---

## Immediate next actions

1. Get answers to open questions 1, 2, 9 and 10 (they shape Step 0).
2. Write `backend/DESIGN.md` + `openapi.yaml` draft → submit for review.
3. After sign-off: Step 1 (foundation), then Step 2 (Slice 1).
