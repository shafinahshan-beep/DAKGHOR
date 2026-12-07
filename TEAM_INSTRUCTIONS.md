
# DakGhor — Design Document Instructions (From Project Lead)

Hi team,

Attached is our master [PROJECT_PLAN.md](file:///d:/CODE/Projects/backend%20projects/dakghor/PROJECT_PLAN.md) for **DakGhor**. Before we write production code, both the **Backend** and **Frontend** teams need to submit a **Design Document** for review and sign-off.

We are building DakGhor in **8 vertical slices**, so your design should support incremental delivery—clean enough to ship Slice 1 quickly, but architected so we don't have to rewrite core foundations in Slices 4–8.

---

## General Expectations (Both Teams)

1. **Respect Team Boundaries:** Stay within your ownership scope defined in Section 2 of `PROJECT_PLAN.md`. Call out any cross-team dependencies explicitly.
2. **Design for Vertical Slices:** Break your design down by **Slice 1 through Slice 8**. Clearly state what is built in each slice and what is deferred.
3. **API Contract First:** Backend and Frontend must agree on API endpoints, request/response schemas, pagination, and error formats before implementation begins.
4. **Security by Default:** Every design must strictly uphold the **4 Non-Negotiable Security Rules** in `PROJECT_PLAN.md`.
5. **Required Sections in Your Design Doc:**
   - Architecture & Tech Stack choices (with brief justification)
   - Core Design (schemas/APIs for Backend; IA/state/components for Frontend)
   - Slice-by-Slice Delivery Breakdown (Slices 1–8)
   - Edge Cases, Failure Modes & Security Considerations
   - Open Questions & Cross-Team Dependencies

---

## Instructions for the Backend Team

Your Design Doc should cover how you will power the REST API, persistence layer, queue/worker pipeline, and integration hooks with the SMTP Engine.

### What I Expect in Your Design Doc
1. **System & Data Architecture**
   - **Database Schema (PostgreSQL):** Entity-relationship design for `messages`, `delivery_attempts`, `smtp_credentials`, `domains` (including DNS verification status & DKIM metadata), `api_keys`, `templates`, `suppressions`, and `webhooks`.
   - **Raw `.eml` Storage Strategy:** How raw email bodies are stored (local filesystem vs object storage abstraction), linked to DB records, and cleaned up/retained.
2. **SMTP Engine Integration Contract**
   - Exact interface for `onMessage` and `onAuthenticate` hooks so the SMTP team can stay decoupled from Express/DB internals.
   - Guarantee that **durability happens before `250 OK`** (and how storage/DB failures propagate back as `451`).
3. **Queueing & Delivery Pipeline (Slices 4–5)**
   - **Redis + BullMQ** job structure, state transitions (`queued` → `sending` → `sent` / `deferred` / `failed`), retry strategy (exponential backoff), dead-letter queue handling, and per-domain rate limiting hooks.
   - How `4xx` vs `5xx` SMTP diagnostic logs are recorded per attempt.
4. **REST API Design**
   - Endpoint specification for both internal dashboard APIs (`/api/...`) and public sending API (`/v1/emails`).
   - Authentication & authorization model (dashboard auth vs API key auth).
   - **Idempotency key** handling for `POST /v1/emails`, pagination strategy, rate limiting, and a standardized JSON error format.
5. **Security & Secrets Management**
   - Password hashing (`bcrypt`/`argon2`) for SMTP credentials; hashing & "show-once" flow for API keys and SMTP passwords.
   - Encryption-at-rest strategy for DKIM private keys and webhook signing secrets.
   - TLS certificate loading and health/expiry reporting (Slice 3).
6. **Observability & Operations (Slice 8)**
   - Structured logging format, health check endpoints, and Prometheus metrics you plan to expose.

---

## Instructions for the Frontend Team

Your Design Doc should cover the architecture, UX flows, and security model of the DakGhor Management Dashboard.

### What I Expect in Your Design Doc
1. **Frontend Architecture & Stack**
   - Framework, routing, UI component library, and styling approach.
   - Data fetching, caching, and real-time update strategy (e.g., polling vs SSE/WebSockets for live queue monitoring and delivery timelines).
   - **API Mocking Strategy:** How you will develop and test UI slices in parallel before Backend endpoints are live.
2. **Information Architecture & Key User Flows**
   - Navigation layout and page structure covering all 8 slices:
     - **Slice 1:** Messages table (filtering/search/pagination) + raw `.eml` & formatted email previewer.
     - **Slice 2:** SMTP Credentials management (create, **show password once** modal with copy warning, revoke).
     - **Slice 3:** TLS health & certificate expiry indicator.
     - **Slice 4 & 5:** Queue monitor, per-email delivery timeline, manual retry, and per-domain diagnostic error breakdown.
     - **Slice 6:** Domains setup wizard (copyable `SPF`/`DKIM`/`DMARC`/`PTR` DNS records + live "Verify DNS" state).
     - **Slice 7:** API Key management, template editor, and "Send Test Email" tool.
     - **Slice 8:** Suppression list manager, webhook configuration, and delivery analytics dashboard.
3. **Frontend Security & Edge Cases**
   - **Untrusted Email Rendering:** How you will safely render HTML emails in the previewer without XSS risk (e.g., sandboxed `<iframe>`, CSP, sanitization).
   - **Destructive & Sensitive Actions:** Confirmation flows for revoking credentials/API keys, deleting domains, or retrying failed jobs.
   - **UI States:** Consistent handling of loading skeletons, empty states, API errors, and large payloads (e.g., big `.eml` files).
4. **API Contract Needs**
   - List any specific response shapes, filters, or status fields you need from Backend so we can lock the contract early.

---

## Next Steps
- **Draft & Share:** Submit your Design Docs for review.
- **Contract Sync:** Once both docs are in, we'll do a quick alignment on the Backend ↔ Frontend API contract and Backend ↔ SMTP hooks, then kick off **Slice 1**.

---

