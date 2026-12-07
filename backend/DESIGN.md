# DakGhor — Backend Design

**Status:** Draft for the project lead's approval (Step 0 of [BACKEND_PLAN.md](BACKEND_PLAN.md), added in PR #1).

## Summary

- The backend owns the database, the REST API, the queue and the business rules. SMTP owns the protocol; Frontend owns the dashboard.
- SMTP calls three backend functions (hooks). The most important one, `onMessage`, saves the email to disk and Postgres **before** SMTP replies `250`.
- Redis being down never loses mail: the email stays `ingested` in Postgres and a sweeper queues it later.
- The backend creates message IDs and replaces the SMTP team's `saveMessage` with a crash-safe version.

## 1. Stack and repo layout

Node.js 22 (ESM) · Express 5 · PostgreSQL 16 (`pg` + plain SQL migrations with `node-pg-migrate`) · Redis 7 + BullMQ · argon2 · `pino` logs · Vitest + Supertest · Docker Compose for local Postgres/Redis.

```
backend/
  package.json
  src/
    config.js        env loading + validation
    db/              pool, migrations/, queries per table
    services/        messages, credentials, domains, keys, webhooks
    hooks/index.js   createHooks() → { onMessage, onAuthenticate, onValidateSender }
    api/             Express app, routes/, middleware/ (auth, errors)
    workers/         delivery worker, sweeper, cleanup
    storage/         crash-safe .eml store
  test/
```

SMTP's `server.js` imports `createHooks` from `../backend/src/hooks/index.js` and passes the hooks into `handleSmtpConnection(socket, hooks)`.

## 2. Life of an email

**Accept (inside the SMTP session, synchronous):**

1. SMTP finishes `DATA` and calls `onMessage(email)`.
2. Backend creates the id (`crypto.randomUUID()`), writes `<id>.eml.tmp`, fsyncs, renames to `<id>.eml`.
3. Backend inserts the `messages` row with status `ingested`.
4. Backend returns `{ id }` → SMTP replies `250 Message accepted (<id>)`.
5. If step 2 or 3 fails, the hook throws → SMTP replies `451`. If the DB insert failed after the file was written, the file is deleted (or picked up by the orphan cleanup job).

**Deliver (after `250`, asynchronous):**

6. Backend tries to add a BullMQ job and set status `queued`. If Redis is down this is skipped; the sweeper (every 30 s) queues any `ingested` row older than 30 s.
7. The worker sets `sending`, sends, and records a `delivery_attempts` row.
8. `2xx` → `sent`. `4xx` or timeout → `deferred`, retry with backoff (1m, 5m, 15m, 1h, 4h, then every 4h up to 3 days). `5xx` or retries used up → `failed`.

Status names: `ingested`, `queued`, `sending`, `sent`, `deferred`, `failed`, `suppressed` (Slice 8).

## 3. Database tables

All ids are UUIDs, all times `timestamptz` in UTC.

| Table | Slice | Main columns |
| :--- | :--- | :--- |
| `messages` | 1 | `id`, `from_address`, `recipients jsonb`, `subject`, `size_bytes`, `status`, `storage_key`, `source` (`smtp`/`api`), `credential_id`, `api_key_id`, `remote_address`, `received_at`, `updated_at` |
| `admins` | 2 | `id`, `email`, `password_hash`, `created_at` |
| `sessions` | 2 | `sid`, `admin_id`, `expires_at` (dashboard cookie sessions) |
| `smtp_credentials` | 2 | `id`, `username` unique, `password_hash`, `domain_id` (null until Slice 6), `revoked_at`, `last_used_at`, `created_at` |
| `delivery_attempts` | 4 | `id`, `message_id`, `recipient`, `attempt_number`, `mx_host`, `smtp_code`, `smtp_response`, `error`, `started_at`, `finished_at` |
| `domains` | 6 | `id`, `name` unique, `dkim_selector`, `dkim_public_key`, `dkim_private_key_enc`, `spf_ok`, `dkim_ok`, `dmarc_ok`, `verified_at`, `last_checked_at` |
| `api_keys` | 7 | `id`, `name`, `prefix`, `key_hash`, `revoked_at`, `last_used_at`, `created_at` |
| `idempotency_keys` | 7 | `api_key_id`, `key`, `request_hash`, `message_id`, `created_at` (kept 24h) |
| `templates` | 7 | `id`, `name`, `subject`, `html`, `text`, `updated_at` |
| `suppressions` | 8 | `address` unique, `reason` (`hard_bounce`/`manual`), `message_id`, `created_at` |
| `webhooks` | 8 | `id`, `url`, `events text[]`, `secret_enc`, `active`, `created_at` |
| `webhook_deliveries` | 8 | `id`, `webhook_id`, `event`, `payload jsonb`, `status_code`, `attempt`, `next_retry_at` |

Indexes: `messages(status, received_at)`, `messages(received_at desc)`, `delivery_attempts(message_id)`.

Secrets: passwords and API keys → argon2id hashes. DKIM private keys and webhook secrets → AES-256-GCM with `DAKGHOR_MASTER_KEY` from env (never in Git).

### Raw email storage

- Files live under `DATA_DIR/messages/YYYY/MM/DD/<id>.eml`. The `storage_key` column holds that relative path, so the row always points to its file.
- Written as `<id>.eml.tmp` → fsync → rename, so a crash never leaves half a file.
- A daily cleanup job deletes files and rows older than `RAW_RETENTION_DAYS` (default 30), and removes `.tmp` leftovers and files with no row.
- All file access goes through one small module (`storage/`), so moving to S3/MinIO later only changes that module.

## 4. API

### Conventions (to agree with Frontend)

- JSON, `camelCase` fields, ISO 8601 UTC times.
- Dashboard routes `/api/*` use a session cookie (`HttpOnly`, `SameSite=Lax`). App routes `/v1/*` use `Authorization: Bearer <api key>`.
- Lists use cursor pagination: `?limit=50&cursor=…` → `{ "data": [...], "nextCursor": "…" | null }`.
- Errors always look like:
  ```json
  { "error": { "code": "not_found", "message": "Message not found", "details": {} } }
  ```
  Codes: `bad_request`, `unauthorized`, `forbidden`, `not_found`, `conflict`, `rate_limited`, `internal`.

### Endpoints

| Slice | Method + path | What it does |
| :--- | :--- | :--- |
| 0 | `GET /health` | DB and Redis status |
| 1 | `GET /api/messages` | List, filter by `status`, `from`, `to`, date |
| 1 | `GET /api/messages/:id` | Metadata, headers, text/HTML preview |
| 1 | `GET /api/messages/:id/raw` | Raw `.eml` |
| 2 | `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` | Dashboard login |
| 2 | `GET/POST /api/smtp-credentials`, `DELETE /api/smtp-credentials/:id` | Password shown once on create |
| 3 | `GET /api/system/tls` | Cert subject and expiry date |
| 4 | `GET /api/messages/:id/attempts` | Delivery timeline |
| 4 | `POST /api/messages/:id/retry` | Manual retry of a `deferred`/`failed` message |
| 4 | `GET /api/queue/stats` | Waiting, active, delayed, failed counts |
| 5 | `GET /api/stats/domains` | Per-recipient-domain success and error counts |
| 6 | `GET/POST /api/domains`, `GET /api/domains/:id/dns`, `POST /api/domains/:id/verify`, `DELETE /api/domains/:id` | DNS records to add + verify |
| 7 | `GET/POST /api/api-keys`, `DELETE /api/api-keys/:id` | Key shown once on create |
| 7 | `GET/POST/PUT/DELETE /api/templates` | Simple templates |
| 7 | `POST /api/test-email` | Send a test email |
| 7 | `POST /v1/emails` | Send email; honours `Idempotency-Key` |
| 8 | `GET/POST/DELETE /api/suppressions` | Bounce list |
| 8 | `GET/POST/PUT/DELETE /api/webhooks` | Signed events: `delivered`, `bounced`, `failed` |
| 8 | `GET /api/stats/overview`, `GET /metrics` | Analytics, Prometheus |

## 5. Hooks (to agree with SMTP)

| Hook | Input | Returns | SMTP reply |
| :--- | :--- | :--- | :--- |
| `onMessage(email)` | `{ from, recipients, raw, size, receivedAt, remoteAddress, account }` | `{ id }` | `250` / throw → `451` |
| `onAuthenticate({ username, password, remoteAddress })` | credentials | `{ credentialId, domainId }` or `null` | `235` / `535`; after 5 failures in 15 min per IP+username → throw `RateLimitedError` → `421` |
| `onValidateSender({ from, account })` | sender + account from auth | `true` / `false` | `250` / `550` |

Hooks never import Express or know about sockets. SMTP never imports `pg` or BullMQ.

## 5b. Security and operations

- **Rate limits:** login and SMTP AUTH per IP + username; `/v1/*` per API key (Redis counters) → `429 rate_limited`.
- **Show-once secrets:** SMTP passwords and API keys are random, returned only in the create response, then stored as hashes.
- **Webhooks:** signed with HMAC-SHA256 of `timestamp.body` using the webhook's secret (headers `DakGhor-Signature`, `DakGhor-Timestamp`). Retried with backoff; private/internal IPs are blocked.
- **Gave-up emails:** after the last retry the job moves to a `delivery-failed` queue (dead letter) and the message becomes `failed`; the dashboard can retry it manually.
- **TLS:** cert and key paths come from env (`TLS_CERT_PATH`, `TLS_KEY_PATH`), are checked at startup, and `/api/system/tls` reports days until expiry.
- **Logs:** JSON lines via `pino` with a request id; passwords, keys and email bodies are never logged.
- **Health & metrics:** `/health` (DB + Redis), `/metrics` for Prometheus: emails received, sent/deferred/failed, queue size, send time.

## 6. Slices

| Step | Slice | Backend delivers |
| :--- | :--- | :--- |
| 1 | Setup | Compose, Express, config, migrations, `/health` |
| 2 | 1 — Save & view | `messages`, crash-safe store, `onMessage`, messages API |
| 3 | 2 — Logins | admin login, `smtp_credentials`, `onAuthenticate` |
| 4 | 3 — TLS status | `/api/system/tls` |
| 5 | 4 — Queue & retries | BullMQ worker via relay, `delivery_attempts`, sweeper, retry API |
| 6 | 5 — Direct delivery | use SMTP team's MX sender, per-domain rate limits and stats |
| 7 | 6 — Domains | `domains`, DKIM keys, DNS verify, `onValidateSender` |
| 8 | 7 — Sending API | `api_keys`, `/v1/emails`, idempotency, templates |
| 9 | 8 — Production | suppressions, webhooks, metrics, cleanup job |

## 7. Risks

| Risk | What we do |
| :--- | :--- |
| Redis down | Mail is still accepted; sweeper queues it later. |
| Disk full or DB down | Hook throws → `451`, client retries later. `/health` shows it. |
| Orphan `.eml` with no DB row | Delete on insert failure; nightly job removes files with no row. |
| Worker crashes mid-send → duplicate email | BullMQ is at-least-once. Check the last attempt before resending; accept rare duplicates. |
| VPS blocks port 25 / poor IP reputation | Keep relay mode as a supported option after Slice 5. |
| Lost `DAKGHOR_MASTER_KEY` | DKIM keys and webhook secrets can't be decrypted. Document backing it up. |
| Brute force on SMTP AUTH | Rate limit per IP + username; argon2 makes guesses slow. |

## 8. Open questions (with our suggestion)

| For | Question | We suggest |
| :--- | :--- | :--- |
| SMTP | How does `server.js` load our hooks? | Direct import of `createHooks()` from `backend/`. |
| SMTP | Who creates message IDs? | Backend. |
| SMTP | Fix `saveMessage` or replace it? | Replace it with the backend's crash-safe store. |
| Frontend | Error format, pagination, status names | As in section 4 and section 2. |
| Lead | One organization per install, or many projects? | One per install for v1. |
| Lead | JavaScript or TypeScript? | JavaScript + JSDoc types, same as SMTP code. |
| Lead | How long do we keep raw emails? | 30 days by default, set by `RAW_RETENTION_DAYS`. |
