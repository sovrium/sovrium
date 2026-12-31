# Account Data Export

> **Feature Area**: API - Account Self-Service & GDPR Compliance
> **Implementation**: `src/presentation/api/auth/` (account export route)
> **Schema**: `src/domain/models/api/auth/account/account.ts`
> **API Routes**: `GET /api/account/export`
> **E2E Specs**: `specs/account/data-export.spec.ts`

---

## Overview

The account data export endpoint lets an authenticated end user download a
machine-readable copy of their personal-data footprint. This satisfies GDPR
**Article 15** (right of access) and **Article 20** (right to data portability).

Credentials are withheld on purpose: a bearer token or a TOTP secret in a JSON
download is a security defect, not a data-subject right. `EXPORT_COVERAGE`
(`src/infrastructure/database/account-purge-coverage.ts`) states, for each table
erasure reaches, what the export carries, so adding a table to erasure alone
fails the build — see [Erasure Coverage](./erasure-coverage.md).

The endpoint aggregates, among others, these data sources for the caller:

1. **Profile** — the caller's `auth.user` row.
2. **Sessions** — the caller's `auth.session` rows.
3. **Linked accounts** — the caller's `auth.account` rows (OAuth providers and
   the email/password credential record), **with all secret material omitted**.
4. **Authored records** — every table record the caller authored. The
   authorship column is resolved from the declared `created-by` field TYPE,
   whatever its name (API-ACCOUNT-DELETE-029).
5. **Form submissions** — every `system.form_submissions` row where
   `submitter_user_id = caller`, carrying the submitted body. Rows submitted
   anonymously (`submitter_user_id IS NULL`) belong to nobody and are never
   attributed to an exporting user.

---

## US-ACCOUNT-DATA-EXPORT: Account Data Export

**As a** developer,
**I want to** expose an authenticated `GET /api/account/export` endpoint that
returns the caller's complete personal-data footprint as structured JSON,
**so that** end users can exercise their GDPR right of access (Art. 15) and right
to data portability (Art. 20) without operator intervention.

### API Request

```
GET /api/account/export
Cookie: <session cookie>
```

No request body, no query parameters, no path parameters. The user id is taken
exclusively from the authenticated session.

### Response

`200 OK`, `application/json`:

```json
{
  "exportedAt": "2026-05-17T10:30:00.000Z",
  "format": "json",
  "schemaVersion": "1.0",
  "profile": {
    "id": "usr_abc123",
    "email": "alice@example.com",
    "name": "Alice Example",
    "image": null,
    "emailVerified": true,
    "role": "member",
    "createdAt": "2026-04-01T08:00:00.000Z",
    "updatedAt": "2026-05-10T12:00:00.000Z"
  },
  "sessions": [
    {
      "id": "ses_xyz789",
      "userId": "usr_abc123",
      "expiresAt": "2026-05-24T10:30:00.000Z",
      "ipAddress": "203.0.113.7",
      "userAgent": "Mozilla/5.0 ...",
      "createdAt": "2026-05-17T10:30:00.000Z",
      "updatedAt": "2026-05-17T10:30:00.000Z"
    }
  ],
  "accounts": [
    {
      "id": "acc_def456",
      "userId": "usr_abc123",
      "providerId": "credential",
      "accountId": "alice@example.com",
      "scope": null,
      "createdAt": "2026-04-01T08:00:00.000Z",
      "updatedAt": "2026-04-01T08:00:00.000Z"
    }
  ],
  "authoredRecords": [
    {
      "tableSlug": "projects",
      "recordId": "rec_001",
      "fields": { "name": "Q2 Roadmap", "status": "active" },
      "createdAt": "2026-04-15T09:00:00.000Z",
      "updatedAt": "2026-04-20T14:30:00.000Z"
    }
  ],
  "formSubmissions": [
    {
      "submissionId": "sub_9f2a",
      "formName": "feedback",
      "status": "received",
      "data": { "message": "The onboarding wizard lost my answers on step 3." },
      "userAgent": "Mozilla/5.0 ...",
      "submittedAt": "2026-05-02T16:45:00.000Z"
    }
  ]
}
```

The `accounts` array deliberately **omits** secret columns — `password`,
`accessToken`, `refreshToken`, `idToken` — because exporting credentials is a
security risk and is not required by Art. 15.

### The `formSubmissions` section

The payload carries a `formSubmissions` array — one entry per
`system.form_submissions` row where `submitter_user_id` = the caller, newest
first. Another user's submissions never appear, and a submission made
anonymously (`submitter_user_id IS NULL`) belongs to nobody and is never
attributed to an exporting user (API-ACCOUNT-EXPORT-007/-008/-009).

Each entry carries:

| Field          | Source column  | Notes                                     |
| -------------- | -------------- | ----------------------------------------- |
| `submissionId` | `id`           | Ledger row identifier                     |
| `formName`     | `form_name`    | The `app.forms[].name` that was submitted |
| `status`       | `status`       | Lifecycle status (`received`, `done`, …)  |
| `data`         | `data` (JSONB) | The submitted body — the personal data    |
| `userAgent`    | `user_agent`   | Client the submission came from           |
| `submittedAt`  | `submitted_at` | ISO 8601, like every other timestamp      |

### The `auditTrail` section

The admin audit log (`GET /api/admin/audit-log`) names the person who performed
each act, by account id and email address, and only the admin tier can read it.
So the export carries an `auditTrail` array — one entry per `audit_log` row whose
actor is the caller, newest first — and a caller who never acted there gets `[]`.
Mostly this is admins' acts (role changes, bans, impersonations, config reads),
plus the account-deletion request every user can make.

| Field          | Source column   | Notes                                |
| -------------- | --------------- | ------------------------------------ |
| `action`       | `action`        | e.g. `user.role.changed`             |
| `occurredAt`   | `created_at`    | ISO 8601, like every other timestamp |
| `resourceType` | `resource_type` | What kind of thing was acted upon    |
| `resourceId`   | `resource_id`   | Which one, by its id                 |
| `result`       | `result`        | `success` or `failure`               |

`metadata` is **not** exported. Each emitter writes its own free-form metadata,
and some of it describes somebody else — a role-change entry carries the
previous and new role of the account acted upon. The five fields above are the
caller's own act. Entries where the caller is only the account acted upon (their
role was changed, they were banned) are not in the list either: they record what
an admin did, not an act of the caller's (the role that resulted is in
`profile`).

### Order and completeness

Every time-ordered section — `auditTrail`, `formSubmissions` — lists newest
first, and entries written in the same instant are settled by their id, highest
first. Two exports of the same account therefore list the same entries in the
same order, and a reader can compare them line by line.

The export is one complete document. It has no cap, no page and no truncation
flag: a copy of someone's data that silently stops, or that stops and says so,
is not the copy they asked for. An active admin's trail can run to tens of
thousands of entries; at five short fields each that stays a few megabytes.

### The AI sections

Erasure hard-deletes four AI tables, and four sections export them, each
scoped exactly as erasure scopes the same table, so the export lists what
erasure removes and nothing more (API-ACCOUNT-EXPORT-012 … -017). Files sent
in a chat are exported in `aiChatAttachments`.

| Section           | Source                             | Rows                                                                                                                         | Order        |
| ----------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------ |
| `aiConversations` | `ai_conversations` + `ai_messages` | `user_id` = caller, each with every message                                                                                  | newest first |
| `aiFacts`         | `ai_facts`                         | `user_id` = caller                                                                                                           | newest first |
| `aiActivity`      | `ai_activity_logs`                 | `actor_type = 'user'` with the caller's id or address in `actor_name`, or any row whose `user_email` is the caller's address | newest first |
| `aiToolCalls`     | `ai_tool_calls`                    | `caller_type` in (`oauth`, `user`) and `caller_id` = caller                                                                  | newest first |

Messages inside a conversation are listed oldest first, as a transcript reads.
A conversation names the files sent in it by id (`attachmentIds`, matched on
its session); each id is described in `aiChatAttachments`. When messages gain
typed parts, those parts join the message entry; until then the conversation
is the unit an attachment belongs to.

**What an administrator's export leaves out without her passkey.** With
`auth.passkeys.requireForAdmin` on, an export she asks for from a password
session or with an API key leaves out of `aiConversations` and `aiFacts` what
she said to an agent that reads files on the server, and what that agent
remembers of her. It says so in `availableWithPasskey`, which names both
sections. Signed in with her passkey she exports everything
(APP-AUTH-PASSKEYS-ADMIN-049, DEC-2090).

**What is exported verbatim, and what is not.** The rule is the one
`auditTrail` already follows: the caller's own data goes out whole; a
free-form payload that can describe somebody else does not.

- **Message text — verbatim, both sides.** What the caller typed and what the
  assistant answered them is the conversation they had, including any names
  the answer quoted; it was shown to them. Withholding the assistant's half
  would make the transcript unreadable.
- **Facts — verbatim.** A fact is what an agent inferred about the caller:
  personal data by construction, and the clearest Art. 15 case of the four.
- **Tool-call arguments in a message — by reference.** An assistant turn
  lists its tool calls as `{ id, name }`. The arguments were written by the
  model, not the caller, and routinely name the contacts or rows being looked
  up. The caller's own request is already in the message they typed.
- **`ai_tool_calls` `input`, `output` and `error_message` — withheld.** They
  hold the record payloads the tool read or wrote. Those rows describe other
  people, and a copy frozen at call time would hand the caller records their
  role may no longer let them read — an export that bypasses today's
  field-level permissions. What is exported is the call itself: tool, role,
  transport, session, outcome, error code, latency, time. The records remain
  reachable, under current permissions, through the records API.
- **Store metadata — withheld.** `metadata` on conversations and facts is the
  store's own bookkeeping, not something said by or about the caller.
- **The caller's identifiers — withheld.** Every listed row names the caller,
  so `actor_name`, `user_email` and `caller_id` would only repeat their own id
  and address. When an agent acted, its name stays (`aiActivity[].agentName`):
  who acted on the caller's behalf is part of what they are entitled to see.

**Agent entries that name the caller are exported, and erased.** An agent's
action carries `actor_type = 'agent'` and the agent's name as its actor, and
records in `user_email` the person it acted for. Erasure hard-deletes every
`ai_activity_logs` row whose `user_email` is the erased address, whatever its
actor type, because a row that names the person after erasure is retained
personal data (rule S5). The export follows the purge, so `aiActivity` lists
those agent rows too, with the agent's name (API-ACCOUNT-EXPORT-014, -017). The
projection is explicit, column by column: `aiActivity[].surface`, the surface
that started an agent's turn, is part of the contract, and a column the feed
gains later reaches the export only when it is added there.

### The `favorites` and `recentItems` sections

The records and pages a person stars, and the ones she opened recently, are
kept per account and erased with it, so the export lists them too: one entry
per entity, with what it is (`record` or `page`), the table a record belongs to
(`null` for a page), its id or path, and when it was kept (`createdAt`) or last
opened (`viewedAt`). An entry is what she kept, not a copy of the record: the
record itself is read, under today's permissions, through the records API.

### The `approvalAnswers` section

Every answer the caller gave to an automation's approval request: the single answer that decided a request, and each vote she cast on a request requiring several approvers (DEC-1452 point 14). That she approved or rejected something is data about her, so it belongs in her copy, though the request itself belongs to the workspace.

```json
{
  "approvalAnswers": [
    {
      "requestId": "0f6c…",
      "automation": "committee-sign-off",
      "answer": "approve",
      "answeredAt": "2026-11-11T09:12:44.000Z"
    }
  ]
}
```

- `answer` is what she chose: `approve`, `reject`, or the value of a custom option.
- Oldest first. Another approver's answer to the same request is not listed.
- Erasure keeps the answer and clears her account from it (the decision belongs to the run, the account to her), so after erasure nothing lists it as hers.

### The `recordShares` section

The record shares the caller made and those naming her (DEC-1554 Amendment A2). A share she made is her act and names the address or group she typed, so both are hers to see. A share naming her is listed by its record, level and dates only: the person who made it is someone else, and her copy does not carry that person's name or address.

```json
{
  "recordShares": {
    "made": [
      {
        "id": "4f0c…",
        "table": "budgets",
        "recordId": "12",
        "level": "view",
        "recipient": { "kind": "user", "email": "ines.moreau@atelier-nord.example" },
        "createdAt": "2026-11-16T09:30:00.000Z",
        "updatedAt": "2026-11-16T09:30:00.000Z",
        "expiresAt": "2026-12-31T23:00:00.000Z"
      }
    ],
    "received": [
      {
        "id": "9a8b…",
        "table": "budgets",
        "recordId": "14",
        "level": "edit",
        "createdAt": "2026-11-16T09:31:00.000Z",
        "expiresAt": null
      }
    ]
  }
}
```

- `made` lists the shares whose `shared_by` is the caller (she made the share, or last changed it); `received` the shares whose person recipient is her. A share to a group she belongs to is the group's and is not listed.
- Newest first by `createdAt`, ties by record id, descending. A share past its end date is listed until the sweep deletes it.
- Erasure deletes both kinds outright.

### Why `submitter_ip_hash` is not exported

The ledger also stores `submitter_ip_hash` — `SHA-256(salt + ip)`, computed at
the route boundary so the raw IP never reaches the application layer, with the
salt derived from the install's persisted root secret rather than configured.
It is deliberately **omitted** from `formSubmissions` entries:

- **There is no address to disclose.** The hash is computed at the route
  boundary and the raw IP never reaches the application layer, so Sovrium does
  not hold the submitter's address — only a digest of one. Where an IP _is_
  retained in clear, the export already surfaces it (`sessions[].ipAddress`).
- **The digest is an opaque, install-scoped token.** It IS stable across
  restarts — the salt is derived from the install's root secret
  (`src/infrastructure/forms/ip-hash.ts` → `resolveIpHashSalt`). The digest
  is computed with a secret the data subject does not hold and cannot be handed,
  so a 64-hex string they can neither read, reproduce nor verify is not
  intelligible or portable data under Art. 20. It is also scoped to ONE install
  — the same address hashes differently on every other Sovrium instance — so it
  carries nothing across the boundary a portability export is meant to cross.
- **It is a correlation token.** Exporting it lets anyone holding the file link
  a person's submissions to each other — the same reasoning that omits secret
  material from `accounts` (API-ACCOUNT-EXPORT-005).

The digest stays **pseudonymised, not anonymous** (Recital 26), since it is held
alongside a directly-identifying `submitter_user_id`.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                                   | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-ACCOUNT-EXPORT-001             | Authenticated `GET /api/account/export` returns `200 OK` with the export payload                                                                                                                                                                                                            | ✅     |
| API-ACCOUNT-EXPORT-002             | Payload includes `exportedAt` (ISO 8601), `format: "json"`, `schemaVersion: "1.0"`                                                                                                                                                                                                          | ✅     |
| API-ACCOUNT-EXPORT-003             | Payload `profile` matches the caller's `auth.user` row                                                                                                                                                                                                                                      | ✅     |
| API-ACCOUNT-EXPORT-004             | Payload `authoredRecords` contains only records that are the caller's, none of another person's                                                                                                                                                                                             | ✅     |
| API-ACCOUNT-EXPORT-005             | `accounts` entries omit all secret material (`password`/`accessToken`/`refreshToken`/`idToken`)                                                                                                                                                                                             | ✅     |
| API-ACCOUNT-EXPORT-006             | Unauthenticated request returns `401` (no session)                                                                                                                                                                                                                                          | ✅     |
| API-ACCOUNT-EXPORT-007             | Payload includes the caller's form submissions with their submitted values                                                                                                                                                                                                                  | ✅     |
| API-ACCOUNT-EXPORT-008             | `formSubmissions` contains only submissions made by the caller (no other user's)                                                                                                                                                                                                            | ✅     |
| API-ACCOUNT-EXPORT-009             | Anonymous submissions are not attributed to any exporting user                                                                                                                                                                                                                              | ✅     |
| API-ACCOUNT-EXPORT-010             | Payload `auditTrail` lists the audit-log entries the caller made (action, time, resource type and id, result) without their metadata; an account that was only acted upon has an empty list                                                                                                 | ✅     |
| API-ACCOUNT-EXPORT-011             | `auditTrail` entries written in the same instant are listed by id, highest first, below any later entry, and two exports list them in the same order                                                                                                                                        | ✅     |
| API-ACCOUNT-EXPORT-012             | Payload `aiConversations` lists each AI conversation of the caller with every message in order, verbatim, and the ids of the files sent in it; a tool call in a message is listed by name only                                                                                              | ✅     |
| API-ACCOUNT-EXPORT-013             | Payload `aiFacts` lists what agents remember about the caller: the fact, its namespace, the agent, when it was learned                                                                                                                                                                      | ✅     |
| API-ACCOUNT-EXPORT-014             | Payload `aiActivity` lists every AI activity entry naming the caller, newest first: their own chat turns, and each agent action recorded as done for them, with the agent's name                                                                                                            | ✅     |
| API-ACCOUNT-EXPORT-015             | Payload `aiToolCalls` lists the tool calls the caller made (tool, role, transport, outcome, latency) without the data the tools read or wrote                                                                                                                                               | ✅     |
| API-ACCOUNT-EXPORT-016             | The AI sections never list another user's conversations, facts, activity or tool calls                                                                                                                                                                                                      | ✅     |
| API-ACCOUNT-EXPORT-017             | Erasing the account hard-deletes every AI row the export listed, messages and agent actions done for them included, and leaves other users' rows in place                                                                                                                                   | ✅     |
| API-ACCOUNT-EXPORT-018             | `authoredRecords` applies the caller's read rules: a field, a link to many records, a count or a lookup the records API leaves out for her is left out of her export too, and every field she may read stays in                                                                             | ✅     |
| API-ACCOUNT-EXPORT-019             | Payload `favorites` lists the records and pages the caller keeps among her favorites, and `recentItems` those she opened recently, each with its entity type, its table, its id and when it was kept or last opened. Neither lists a colleague's                                            | ✅     |
| API-ACCOUNT-EXPORT-020             | Payload `readState` lists how far the caller has read each parent record that keeps read state, `presence.lastSeen` when she was last seen, `notifications` the notifications she received, and `notificationPreferences` the channels she chose per kind. None of them lists a colleague's | ✅     |
| API-ACCOUNT-EXPORT-021             | Payload `approvalAnswers` lists each answer the caller gave to an approval request, a vote of a quorum included, with its request, its automation, her answer and when, and lists no other approver's answer                                                                                | ✅     |
| API-ACCOUNT-EXPORT-022             | Payload `recordShares` lists the shares the caller made, each with the address or group she shared with, and the shares naming her, without the name or address of the person who made them                                                                                                 | ✅     |
| API-ACCOUNT-EXPORT-023             | `authoredRecords` lists every record erasing the caller would delete: those she created and those a required person field names her in, each once, with the fields she may read; an administrator's export of her lists them whole                                                          | ✅     |
| API-ACCOUNT-EXPORT-025             | A record of a table keyed by several fields is listed in `authoredRecords` under an id made of its key values, in the order the key declares them                                                                                                                                           | ✅     |
| API-ACCOUNT-EXPORT-026             | The export lists the person's organisation role, the groups she belongs to and the invitations addressed to her, never who invited her nor another member                                                                                                                                   | ✅     |
| API-ACCOUNT-EXPORT-027             | The export lists the comments the person wrote and the changes she made to records, by table, record and field, without the values written, and nothing a colleague wrote                                                                                                                   | ✅     |
| API-ACCOUNT-EXPORT-028             | The export lists the files the person attached to her comments, each under its comment by name, the type it was judged to be when stored, and size, also among her uploads, never their bytes, and no file a colleague attached                                                             | ✅     |
| API-ACCOUNT-DATA-EXPORT-REGRESSION | Full export workflow (sign up → author records → export → verify shape & isolation)                                                                                                                                                                                                         | ✅     |

### Implementation Notes

- The response is validated against `accountExportResponseSchema` (Effect
  Schema) before being sent.
- The endpoint is authenticated-only — it reuses `Auth.requireSession`; an
  unauthenticated request returns `401`.
- There is no `:userId` path parameter. The user id comes only from the
  session, so a caller can never export another user's data — cross-account
  export is impossible by construction (anti-enumeration).
- `authoredRecords` is keyed by the declared `created-by` field; the default column is `created_by`
  (`AUTHORSHIP_FIELDS.CREATED_BY`, see
  `src/infrastructure/database/table-queries/mutation-helpers/authorship-helpers.ts`).
- `format` is the literal `"json"` and `schemaVersion` is `"1.0"` — these
  future-proof the contract for additional export formats and payload revisions.
- `formSubmissions` is keyed by `system.form_submissions.submitter_user_id`,
  populated from the session at the submit boundary
  (`src/presentation/api/forms/routes.ts`). The column is nullable and carries
  **no foreign key** to `auth.user`, so the read must filter on it explicitly —
  there is no relational join to lean on.

### Implementation References

- **Response Schema**: `src/domain/models/api/auth/account/account.ts`
- **Authorship column**: `src/infrastructure/database/table-queries/mutation-helpers/authorship-helpers.ts`
- **Auth session**: `src/infrastructure/auth/better-auth/layer.ts` (`Auth.requireSession`)
- **Export use case**: `src/application/use-cases/auth/account.ts` (`ExportAccount`)
- **Submission ledger**: `src/infrastructure/database/drizzle/schema/form-submissions.ts`
- **IP hashing (deliberately not exported)**: `src/infrastructure/forms/ip-hash.ts`

---

## Regression Tests

| Spec ID                                          | Workflow                                                                           | Status |
| ------------------------------------------------ | ---------------------------------------------------------------------------------- | ------ |
| `API-ACCOUNT-DATA-EXPORT-REGRESSION`             | Sign up, author records, export, verify payload shape & scope                      | `[x]`  |
| `API-ACCOUNT-DATA-EXPORT-SUBMISSIONS-REGRESSION` | Anonymous + two users submit one form, export, verify submissions & scope          | `[ ]`  |
| `API-ACCOUNT-DATA-EXPORT-AUDIT-TRAIL-REGRESSION` | An admin changes a role; the admin's export lists the act, the member's lists none | `[ ]`  |
| `API-ACCOUNT-DATA-EXPORT-ORDER-REGRESSION`       | An admin exports the same trail in the same order twice                            | `[ ]`  |
| `API-ACCOUNT-DATA-EXPORT-AI-REGRESSION`          | Two colleagues use an agent; one exports only her AI footprint, then erases it     | `[ ]`  |

---

## Coverage Summary

| User Story             | Title               | Spec Count               | Status  |
| ---------------------- | ------------------- | ------------------------ | ------- |
| US-ACCOUNT-DATA-EXPORT | Account Data Export | 27 @spec + 5 @regression | Covered |
| **Total**              |                     | **32 tests**             |         |
