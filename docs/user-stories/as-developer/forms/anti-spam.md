# Anti-Spam

> **Feature Area**: Forms — Spam mitigation at the form-submission boundary
> **Schema**: none: the protection is the engine's, on every form

## US-FORMS-ANTI-SPAM: Built-In Honeypot and Rate Limiting

**As a** developer,
**I want to** have every form carry anti-spam protection — a honeypot field, a per-visitor and a per-form rate limit — with nothing to configure,
**so that** I can self-host public forms (replacing Notion/Airtable/Typeform/Jotform/Google Forms) without bolting on third-party SaaS spam services.

### Overview

Sovrium's anti-spam stack is layered, with each layer escalating in cost (compute, UX friction, third-party dependency):

1. **Honeypot field (free, invisible to humans)** — a hidden input automated bots fill in. The server rejects any submission with a non-empty honeypot value with HTTP 400 (the bot doesn't get a useful failure signal). On every form.
2. **Per-IP rate limit (free, no UX)** — a token bucket per `(form, ip)` pair. At most 10 submissions per visitor per 60-second window: a visitor who is not signed in is counted on her address, a signed-in one on her account. Exceeding returns HTTP 429 with `Retry-After` header.
3. **Per-form rate limit (free, no UX)** — a token bucket scoped to the form (across all IPs) for catching distributed abuse. At most 1000 submissions per form, from every address together, per 60-second window.

There is no CAPTCHA layer. The schema offers no key for one.

Spam submissions caught by the honeypot or rate limiter are stored in the submission ledger with `status: spam` and `status_reason` populated, so admin moderation surfaces (covered in [analytics-and-responses.md](./analytics-and-responses.md)) can review and audit them. They do NOT trigger the form's automation; they do NOT write to the bound table.

### Configuration

Nothing. A form declares no anti-spam key: the honeypot and both limits are constants of the engine, the same on every form. A config carrying an `antiSpam` key is refused when it is read, naming this protection.

```yaml
forms:
  - id: 1
    name: contact
    submitTo: { table: leads }
    fields:
      - { kind: table-field, column: email, required: true }
```

### Acceptance Criteria

| Spec ID       | Criterion                                                                                                                                                                                                                                                 | Status |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-094 | Every form renders a hidden honeypot input with `aria-hidden`, `tabindex=-1`, `autocomplete="off"`, and CSS `display: none` so legitimate users do not see or fill it                                                                                     | ✅     |
| APP-FORMS-095 | A submission with a non-empty honeypot field returns HTTP 400 with body `{ error: 'invalid request' }` (no specific spam-reason is leaked to the client); the submission is recorded in the ledger with `status: spam` and `status_reason: honeypot`      | ✅     |
| APP-FORMS-096 | The 11th submission from one address within 60 seconds returns HTTP 429 with `Retry-After: <seconds>` header; the ledger row is created with `status: spam` and `status_reason: rate_limit_per_ip`                                                        | ✅     |
| APP-FORMS-097 | Once 1000 submissions within 60 seconds have reached a form from every address together, the next is refused with HTTP 429 even from a fresh address; ledger `status_reason: rate_limit_per_form`. The per-form limiter is independent of per-address     | ✅     |
| APP-FORMS-098 | A spam submission (honeypot or rate-limit) does NOT write to `submitTo.table`, does NOT fire `submitTo.automation`, and does NOT count against `availability.maxSubmissions`; only the ledger row exists                                                  | ✅     |
| APP-FORMS-099 | A form carrying `antiSpam` is refused when the config is read, with a message naming the honeypot and the limits every form carries                                                                                                                       | ✅     |
| APP-FORMS-101 | The submitter's IP is hashed (SHA-256 with a per-app salt from `app.auth.secret` or equivalent) before being stored on the ledger row's `submitter_ip_hash` field; the raw IP is never persisted                                                          | ✅     |
| APP-FORMS-102 | An unauthenticated rate-limit miss (the most common case) does not consume database connections beyond the rate-limit check; the limiter uses an in-process token bucket per worker with periodic Postgres flush rather than a per-request DB transaction | ✅     |
| APP-FORMS-334 | A duplicate answered from its idempotency key is not a submission and counts against no limit: a submission, its duplicate and nine new submissions from one address are all accepted, and only the next new one is refused with 429                      | ✅     |
| APP-FORMS-409 | A form posted without JavaScript past its rate limit is answered 429 with its page, in the language of the page it was posted from, with the limit message and a `Retry-After` header, never with raw JSON                                                | ✅     |
| APP-FORMS-644 | A form in steps carries the hidden honeypot too, and a submission filling it is refused with HTTP 400 and stored as spam                                                                                                                                  | ✅     |
| APP-FORMS-645 | A signed-in submitter is counted on her account, so two members writing from one office address each send ten answers in a minute; a visitor who is not signed in is still counted on the address                                                         | ✅     |

### Validation Errors (illustrative messages)

- `Unknown property 'antiSpam'` at `forms[1]`, followed by a sentence naming the honeypot and the limits every form carries

### Implementation References

- **Schema**: none. The feature has no config surface: the limits are constants of the engine, and submitter context is derived at request time, never declared. There is no `forms[].submitter` property: an operator has nothing to configure about it.
- **Runtime (submitter IP hashing, APP-FORMS-101)**: `src/infrastructure/forms/ip-hash.ts` computes `SHA-256(salt + ip)`. The salt is **derived from the install's persisted root secret** (`resolveIpHashSalt` → `deriveSubkey('sovrium-form-ip-hash-salt')`), never configured: every install gets a high-entropy, install-unique salt that is stable across restarts with nothing to set. There is no `FORM_IP_HASH_SALT` env var, no boot warning, and no process-lifetime fallback that would silently re-key the ledger on every restart — which is what makes the "recognise repeat submitters" property actually hold. The purpose string is the scrypt salt, so changing it re-keys every stored digest; treat it as frozen. `src/application/use-cases/forms/submit-form-honeypot.ts` threads the digest through as `submitterIpHash`, and `src/infrastructure/database/repositories/forms/form-submission-repository-live.ts` writes it to `submitter_ip_hash` — the raw IP never reaches `ip_address` on the top-level forms path (rule S5).
- **Related**: [submission-storage.md](./submission-storage.md) — `status: spam` lifecycle state in the ledger
- **Related**: [analytics-and-responses.md](./analytics-and-responses.md) — admin moderation surface for spam review
- **Related**: [DEC-018](../../decisions.md) — connection-based plugin pattern
