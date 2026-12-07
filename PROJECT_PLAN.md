# DakGhor — Complete Project Plan (A to Z)

**DakGhor** is an open-source, self-hostable **outbound email operations platform** for businesses. It enables organizations to run their own email infrastructure locally or on a VPS—managing domains, SMTP credentials, API keys, queues, retries, deliverability, and analytics from a single platform.

> **Scope:** DakGhor focuses on **outbound email delivery and operations** (SMTP submission, REST API sending, queueing, direct MX delivery, authentication, and observability). Full mailbox hosting (IMAP, POP3, webmail) is outside the initial scope.

---

## 1. High-Level System Architecture

```mermaid
flowchart LR
    App["Business App / Mail Client"] -->|SMTP 587/2525| SMTP["SMTP Engine (src/smtp/)"]
    App -->|HTTPS REST| API["Backend API (Express)"]
    User["Operator / Admin"] -->|Browser| FE["Frontend Dashboard"]
    FE -->|REST API| API

    SMTP -->|onMessage / onAuth hooks| BackendCore["Backend Services & DB (PostgreSQL)"]
    API --> BackendCore
    BackendCore -->|Enqueue| Queue["Redis + BullMQ"]
    Queue --> Worker["Outbound Delivery Worker"]
    Worker -->|Direct MX / Relay + STARTTLS + DKIM| Internet["Recipient Mail Servers (Gmail, Outlook, etc.)"]
```

---

## 2. Team Ownership & Boundaries

To let teams work in parallel without stepping on each other:

| Team | Owns | Does NOT Need to Touch |
| :--- | :--- | :--- |
| **SMTP Team** | TCP/TLS sockets, SMTP commands & state machine, `STARTTLS`, `AUTH`, DKIM signing, direct MX client | Express routes, PostgreSQL schemas, React/UI components |
| **Backend Team** | PostgreSQL/Mongo models, REST APIs, Redis/BullMQ queues, user/API-key/domain auth, webhooks, suppression logic | `\r\n` framing, dot-unstuffing, SMTP status codes (`250`/`451`/`552`) |
| **Frontend Team** | Management dashboard (messages, domains, credentials, queues, analytics, logs) | SMTP protocol or queue worker internals |
| **DevOps / Ops** | Docker, Docker Compose, Nginx, TLS certs, Linux firewall, Prometheus/Grafana, CI/CD | Application feature code |

---

## 3. End-to-End Delivery Plan (8 Vertical Slices)

We build DakGhor in **8 vertical slices**. Each slice delivers one complete capability across **SMTP → Backend → Frontend → Ship**.

### Slice 1: Durable Email Ingestion & Message Viewer *(SMTP Core Complete)*
- **SMTP:** Accept emails over TCP, persist raw `.eml` + envelope metadata before replying `250` (`451` on storage failure).
- **Backend:** Read/store message records (`id`, `from`, `recipients`, `size`, `receivedAt`, `status`), expose `GET /api/messages` and `GET /api/messages/:id`.
- **Frontend:** "Messages" table + raw/formatted email previewer.
- **Ship Criteria:** Local/private-network email catcher working end-to-end. *(Do NOT expose publicly yet.)*

### Slice 2: SMTP Authentication & Credential Management
- **SMTP:** Support `AUTH PLAIN` and `AUTH LOGIN` (RFC 4954); reject unauthenticated `MAIL FROM` with `530 Authentication required`.
- **Backend:** SMTP credential CRUD per domain/project, password hashing (bcrypt/argon2), `onAuthenticate` verification hook.
- **Frontend:** "SMTP Credentials" page (create username, show password once, revoke credential).
- **Ship Criteria:** Open-relay attempts are blocked; authenticated clients can submit mail.

### Slice 3: Transport Encryption (`STARTTLS` & SMTPS)
- **SMTP:** Advertise `250-STARTTLS`, upgrade plaintext TCP sockets to `tls.TLSSocket` on port `587`, block `AUTH` until TLS is active.
- **Backend / Ops:** Load TLS certificate/key paths from environment config and expose cert status.
- **Frontend:** Server TLS health & certificate expiry indicator.
- **Ship Criteria:** Credentials and email bodies are encrypted in transit.

### Slice 4: Queueing, Background Workers & Outbound Relay
- **SMTP / Engine:** Reply `250 Queued`, hand off message to queue.
- **Backend:** Enqueue jobs in Redis + BullMQ; worker delivers via configured upstream SMTP relay with exponential backoff retries and dead-letter queue; track delivery attempts (`queued`, `sending`, `sent`, `deferred`, `failed`).
- **Frontend:** Queue monitor, per-email delivery timeline, manual retry action.
- **Ship Criteria:** Temporary failures retry automatically without blocking SMTP clients.

### Slice 5: Direct MX Delivery (Independent MTA)
- **SMTP / Engine:** Resolve destination `MX` records via DNS, connect directly to recipient servers on port `25`, negotiate `STARTTLS` with strict certificate verification, classify `4xx` (temporary) vs `5xx` (permanent) responses, enforce connection timeouts and per-domain rate limits.
- **Backend:** Record per-attempt SMTP response codes and diagnostic logs.
- **Frontend:** Per-domain delivery diagnostics and error breakdown.
- **Ship Criteria:** DakGhor delivers mail directly without relying on a third-party SMTP relay.

### Slice 6: Sending Domains & Email Authentication (`SPF`, `DKIM`, `DMARC`, `PTR`)
- **SMTP / Engine:** Sign outbound messages with **DKIM** (`RSA` signature in `DKIM-Signature` header) and enforce sender domain ownership.
- **Backend:** Domain CRUD, DKIM keypair generation, live DNS verification (`SPF`, `DKIM`, `DMARC`, `PTR`).
- **Frontend:** "Domains" setup wizard showing exact DNS records to configure + live "Verify DNS" button.
- **Ship Criteria:** Outbound mail passes SPF, DKIM, and DMARC checks on major providers.

### Slice 7: REST Email API, MIME Builder & Templates
- **Backend:** `POST /v1/emails` with API key authentication, idempotency keys, MIME builder (HTML, plain text, attachments), and reusable templates.
- **Frontend:** API Key management, template editor, and "Send Test Email" tool.
- **Ship Criteria:** Applications can send transactional emails via either SMTP or HTTP REST API.

### Slice 8: Bounces, Suppression Lists, Webhooks & Production Ops
- **SMTP / Engine:** Parse hard bounces and feed bounce events to backend.
- **Backend:** Maintain suppression list (skip suppressed recipients before queueing/sending), dispatch signed webhooks (`delivered`, `bounced`, `failed`), structured logging, Prometheus metrics.
- **Frontend:** Suppression list manager, webhook configuration, delivery analytics & system health dashboard.
- **DevOps:** Production `Dockerfile`, `docker-compose.yml`, Nginx reverse proxy, automated backups, CI/CD.
- **Ship Criteria:** Reproducible self-hosted deployment on a VPS with full observability.

---

## 4. Non-Negotiable Security Rules

1. **Never expose SMTP ports (`25`, `587`, `2525`) to the public internet** until Slice 2 (`AUTH`) and Slice 3 (`STARTTLS`) are implemented and verified.
2. **Never reply `250 OK`** until the message is durably persisted.
3. **Never bypass TLS certificate verification** (`rejectUnauthorized: false` is forbidden in production delivery).
4. **Never commit secrets or private DKIM/TLS keys** to Git.
