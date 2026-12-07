# DakGhor — Backend Design (Tree View)

A one-page outline of [DESIGN.md](DESIGN.md). See the full doc for details.

```
DakGhor Backend Design
│
├── Summary
│   ├── Backend = database + API + queue + rules
│   ├── SMTP calls 3 backend functions (hooks)
│   ├── Email saved BEFORE "250 OK"
│   └── Redis down → mail still safe
│
├── 1. Stack & folders
│   ├── Tools: Node · Express · PostgreSQL · Redis + BullMQ · argon2 · pino · Vitest · Docker
│   └── backend/src/
│       ├── config.js   → settings from .env
│       ├── db/         → talks to Postgres
│       ├── services/   → business logic
│       ├── hooks/      → functions SMTP calls
│       ├── api/        → Express routes
│       ├── workers/    → background jobs
│       └── storage/    → saves .eml files safely
│
├── 2. Life of an email
│   ├── Accept
│   │   ├── SMTP calls onMessage()
│   │   ├── save file (.tmp → rename)
│   │   ├── insert DB row (status: ingested)
│   │   └── OK → 250   |   fail → 451
│   └── Deliver
│       ├── put on queue (status: queued)
│       ├── worker sends (status: sending)
│       ├── 2xx → sent
│       ├── 4xx → deferred → retry (1m, 5m, 15m, 1h, 4h…)
│       └── 5xx / too many tries → failed
│
├── 3. Database tables
│   ├── Slice 1 → messages
│   ├── Slice 2 → admins, sessions, smtp_credentials
│   ├── Slice 4 → delivery_attempts
│   ├── Slice 6 → domains
│   ├── Slice 7 → api_keys, idempotency_keys, templates
│   ├── Slice 8 → suppressions, webhooks, webhook_deliveries
│   ├── Passwords & API keys → hashed (argon2)
│   └── DKIM keys & webhook secrets → encrypted (master key)
│   │
│   └── Raw email storage
│       ├── path: messages/YYYY/MM/DD/<id>.eml
│       ├── write .tmp → rename (crash-safe)
│       └── daily cleanup after 30 days
│
├── 4. API
│   ├── Rules
│   │   ├── JSON, camelCase, UTC times
│   │   ├── /api/* → login cookie (dashboard)
│   │   ├── /v1/*  → API key (apps)
│   │   ├── paging → limit + cursor
│   │   └── errors → { error: { code, message } }
│   └── Endpoints by slice
│       ├── 0 → /health
│       ├── 1 → messages list / detail / raw
│       ├── 2 → login, SMTP credentials
│       ├── 3 → TLS status
│       ├── 4 → attempts, retry, queue stats
│       ├── 5 → per-domain stats
│       ├── 6 → domains + DNS verify
│       ├── 7 → API keys, templates, test email, POST /v1/emails
│       └── 8 → suppressions, webhooks, analytics, /metrics
│
├── 5. Hooks (contract with SMTP)
│   ├── onMessage(email)          → { id }  or throw → 451
│   ├── onAuthenticate(user,pass) → account or null → 235 / 535
│   └── onValidateSender(from)    → true / false → 250 / 550
│
├── 5b. Security & operations
│   ├── rate limits (logins, API keys)
│   ├── secrets shown once
│   ├── webhooks signed (HMAC)
│   ├── failed emails → dead-letter queue
│   ├── TLS cert checked at startup
│   ├── logs never contain passwords
│   └── /health + /metrics
│
├── 6. Slices → which step builds what (Steps 1–9)
│
├── 7. Risks
│   ├── Redis down       → sweeper queues later
│   ├── Disk / DB down   → 451, sender retries
│   ├── orphan files     → cleanup job
│   ├── duplicate send   → check last attempt
│   ├── port 25 blocked  → keep relay mode
│   ├── lost master key  → back it up
│   └── brute force      → rate limit + argon2
│
└── 8. Open questions
    ├── SMTP     → how to load hooks? who makes IDs? replace saveMessage?
    ├── Frontend → agree errors, paging, status names
    └── Lead     → one org per install? JS or TS? keep emails how long?
```
