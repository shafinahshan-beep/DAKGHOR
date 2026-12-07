# Backend Team Integration Guide

This guide explains how the **Backend Team** can build DakGhor's database, REST API, queues, and frontend integration **without needing to know SMTP or TCP internals**.

---

## 1. Division of Responsibilities

- **SMTP Engine (`src/smtp/`)** handles sockets, TLS, `\r\n` parsing, SMTP commands, status codes (`250`, `421`, `451`, `452`, `530`, `552`), and protocol state.
- **Backend (`src/api/`, `src/db/`, `src/workers/`)** handles persistence, REST APIs, user/credential management, Redis/BullMQ queues, webhooks, and business rules.

---

## 2. What Is Available Right Now (Slice 1)

Currently, every email accepted by the SMTP server is saved atomically to `data/messages/` as two files:

1. **`<id>.eml`**: Raw RFC 5322 email content (`\r\n` line endings).
2. **`<id>.json`**: Envelope metadata with this exact shape:
   ```json
   {
     "id": "996dd887-8293-4ce9-a4ea-731ba743b812",
     "from": "alice@example.com",
     "recipients": ["bob@example.com"],
     "size": 98,
     "receivedAt": "2026-12-07T14:57:43.997Z"
   }
   ```

### Recommended Slice 1 Backend Endpoints
To unblock the Frontend team immediately, the Backend team can build:
- `GET /api/messages` — List ingested messages (`id`, `from`, `recipients`, `size`, `receivedAt`, `status`).
- `GET /api/messages/:id` — Return message metadata + parsed headers/body preview.
- `GET /api/messages/:id/raw` — Download or view the raw `.eml` payload.

---

## 3. Target Hook Contract (How Backend Plugs Into SMTP)

To avoid coupling the SMTP server to Express or a specific database, `handleSmtpConnection(socket, options)` will expose clean **async hook callbacks** passed from `server.js`.

> **Note:** The hooks below are the **target integration contract** (not yet wired into `smtp-session.js`—we will add `onMessage` next as soon as the Backend team is ready to plug in DB/queue storage).

### Hook 1: `onMessage(email)` *(Slice 1 / Slice 4)*
Called when an SMTP client finishes sending `DATA` (`.`).

**Input passed to Backend:**
```js
{
  from: string,           // Envelope sender (e.g. "alice@example.com" or "" for bounces)
  recipients: string[],   // Envelope recipients (e.g. ["bob@example.com"])
  raw: string,            // Raw RFC 5322 email content
  size: number,           // Message size in bytes
  receivedAt: Date,       // Timestamp
  remoteAddress: string   // Client IP
}
```

**Expected Return / Behavior:**
- **Resolve** (optionally returning `{ id }`): SMTP replies `250 Message accepted (<id>)`.
- **Throw / Reject** (e.g. DB or Redis unavailable): SMTP catches the error and replies `451 Requested action aborted: local error in processing`.

**Example wiring in `server.js`:**
```js
handleSmtpConnection(socket, {
  onMessage: async (email) => {
    const record = await messageService.ingest(email);
    await emailQueue.add("deliver", { messageId: record.id });
    return { id: record.id };
  },
});
```

### Hook 2: `onAuthenticate({ username, password })` *(Planned — Slice 2)*
Called when an SMTP client sends `AUTH PLAIN` or `AUTH LOGIN`.
- **Return:** `Promise<object | null>` (authenticated account/domain context, or `null` if invalid).
- SMTP handles `235 Authentication successful` vs `535 Authentication credentials invalid` automatically.

### Hook 3: `onValidateSender({ from, account })` *(Planned — Slice 6)*
Called on `MAIL FROM` to verify that the authenticated account owns the sending domain.
- **Return:** `Promise<boolean>` (`true` → `250`, `false` → `550 Sender domain not authorized`).

---

## 4. Suggested Database Tables for Backend Team

To prepare for Slices 1–4 cleanly:
1. **`messages`**: `id (uuid)`, `from_address`, `recipients (jsonb)`, `raw_storage_key` (path or object key), `size_bytes`, `status` (`ingested | queued | sending | sent | deferred | failed`), `created_at`.
2. **`delivery_attempts`**: `id`, `message_id (fk)`, `attempt_number`, `smtp_code`, `smtp_response`, `error`, `created_at`.
3. **`smtp_credentials`** *(Slice 2)*: `id`, `domain_id`, `username`, `password_hash`, `is_active`, `created_at`.
4. **`domains`** *(Slice 6)*: `id`, `name`, `dkim_selector`, `dkim_private_key_encrypted`, `spf_verified`, `dkim_verified`, `dmarc_verified`.
