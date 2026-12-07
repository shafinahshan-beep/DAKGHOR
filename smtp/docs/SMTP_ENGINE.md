# DakGhor SMTP Engine Documentation

## 1. Project Idea & Purpose

The **SMTP Engine** (`server.js` + `src/smtp/` + `src/storage/`) is the protocol core of DakGhor. Its job is to:
1. Accept inbound SMTP submissions from business applications and mail clients reliably and safely.
2. Enforce strict SMTP protocol compliance, resource limits, authentication, and TLS encryption.
3. Hand off accepted messages cleanly to the Backend/Queue layer without leaking TCP or SMTP protocol details into business logic.
4. *(In later slices)* Deliver outbound mail directly to recipient mail servers via DNS MX resolution, `STARTTLS`, and DKIM signing.

---

## 2. Current Implementation Status

**Current Stage:** **Slice 1 Complete (Local SMTP Ingestion & Durable Storage)**

### What Is Implemented & Verified

| File | Responsibility | Implemented Details |
| :--- | :--- | :--- |
| [server.js](file:///d:/CODE/Projects/backend%20projects/dakghor/server.js) | TCP server lifecycle | Listens on `127.0.0.1:2525` (`node:net`), delegates each incoming socket to `handleSmtpConnection(socket)`. |
| [src/smtp/smtp-session.js](file:///d:/CODE/Projects/backend%20projects/dakghor/src/smtp/smtp-session.js) | Per-connection SMTP session & state machine | Isolated per-socket state (`CONNECTED` → `READY` → `MAIL` → `RECIPIENTS` → `DATA` → `READY`). Supports `EHLO`, `HELO`, `HELP`, `NOOP`, `RSET`, `MAIL FROM`, `RCPT TO`, `DATA`, `QUIT`. |
| [src/storage/local-storage.js](file:///d:/CODE/Projects/backend%20projects/dakghor/src/storage/local-storage.js) | Durable local persistence | Saves `<uuid>.eml` (raw email) and `<uuid>.json` (envelope metadata) to `data/messages/` before `250` is sent. |

### Protocol & Reliability Protections Already Built
- **TCP stream framing:** `\r\n` (CRLF) line buffering handles both fragmented packets and multiple pipelined commands in a single packet.
- **Async durability contract:** `socket.pause()` / `socket.resume()` around `await saveMessage(...)` ensures `250 Message accepted (<id>)` is only sent after disk write succeeds (or `451` if saving fails), even when `.\r\nQUIT\r\n` are pipelined together.
- **SMTP dot-unstuffing:** Leading `..` on a `DATA` line becomes `.` while a lone `.` terminates `DATA`.
- **Oversized `DATA` state-sync protection:** Messages exceeding `MAX_MESSAGE_SIZE` (`1 MB`) stay in `DATA` mode discarding remaining lines until `.` arrives, then reply `552` and reset cleanly (preventing SMTP command injection).
- **Line length limit:** `MAX_LINE_LENGTH` (`1000` bytes) rejects oversized complete or incomplete lines with `500`.
- **Post-`QUIT` pipelining guard:** `closing` flag prevents executing commands pipelined after `QUIT`.
- **Resource caps:** `MAX_RECIPIENTS = 100` (`452 Too many recipients`) and `IDLE_TIMEOUT_MS = 60_000` (`421 Connection timed out`).
- **Localhost-only binding:** Bound to `127.0.0.1` so it cannot be abused as an open relay during development.

---

## 3. SMTP Engine Roadmap (Next Up)

1. **Backend Integration Hook (Next):** Expose `onMessage(email)` callback in `handleSmtpConnection(socket, options)` so the Backend team can replace/extend local file storage with DB + queue ingestion.
2. **Slice 2 — SMTP Authentication:** `AUTH PLAIN` and `AUTH LOGIN` with `onAuthenticate` hook; reject unauthenticated `MAIL FROM` with `530`.
3. **Slice 3 — `STARTTLS`:** Upgrade TCP socket to TLS (`node:tls`), advertise `250-STARTTLS`, and require TLS before `AUTH`.
4. **Slice 4/5 — Outbound SMTP Client:** DNS `MX` lookup, connection pooling, `STARTTLS` client negotiation, `4xx`/`5xx` retry classification, per-domain rate limiting.
5. **Slice 6 — DKIM Signing:** Sign outbound MIME headers/body before transmission.

---

## 4. Running & Testing Locally

Start the server:
```powershell
npm run dev
```

Connect with the Node interactive TCP client in a second terminal:
```powershell
node -e "const net = require('net'); const s = net.connect(2525, '127.0.0.1'); s.pipe(process.stdout); process.stdin.on('data', d => s.write(d.toString().replace(/\r?\n/g, '\r\n'))); s.on('end', () => process.exit());"
```

Send a test session:
```text
EHLO test.local
MAIL FROM:<alice@example.com>
RCPT TO:<bob@example.com>
DATA
Subject: Hello DakGhor
From: alice@example.com
To: bob@example.com

This is my persisted test email.
.
QUIT
```

Check `data/messages/` for the generated `<uuid>.eml` and `<uuid>.json` files.
