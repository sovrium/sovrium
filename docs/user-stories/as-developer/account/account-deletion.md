# Account Deletion & Erasure

> **Feature Area**: API - Account Self-Service & GDPR Compliance
> **Implementation**: `src/presentation/api/auth/` (account delete route), `src/infrastructure/database/` (purge path + scheduler)
> **Schema**: `src/domain/models/api/auth/account/account.ts`
> **API Routes**: `POST /api/account/delete`
> **E2E Specs**: `specs/account/account-deletion.spec.ts`

---

## Overview

The account deletion endpoint lets an authenticated end user request irreversible
erasure of their account, satisfying GDPR **Article 17** (right to erasure /
"right to be forgotten").

Deletion follows a **scheduled-erasure model with a 7-day grace period**:

1. `POST /api/account/delete` with `{ "confirm": true }` does **not** delete
   immediately. It marks the account for erasure (`scheduledErasureAt = now + 7
days`), immediately revokes all of the caller's sessions (logged out
   everywhere), writes an `account.deletion.scheduled` audit-log event, and
   returns `202 Accepted`.
2. During the 7-day window the user can sign back in and cancel via
   `POST /api/account/delete` with `{ "cancel": true }` → clears
   `scheduledErasureAt`, returns `200 OK`.
3. After the window closes, a purge job **hard-deletes** every row the erasure
   census (`src/infrastructure/database/account-purge-coverage.ts`) classifies
   as the caller's own. That is far more than the auth tables: identity and
   credentials, the whole OAuth family including access tokens, authored table
   records, form submissions, comments and read state, AI conversations /
   derived facts / tool calls / activity rows, favourites,
   connection tokens, uploaded-file metadata, the activity feed, and the
   operator search-index projection. Rows belonging to somebody ELSE are
   **shed** instead — the identifier is removed and the row stands — because
   deleting a grant whose issuer left, or a published short link whose author
   left, would destroy a third party's access or traffic. Hard delete is
   physical row removal, **not** the soft-delete `deleted_at` tombstone. The
   purge writes an `account.deletion.purged` audit event whose actor_id is
   null-ified by the `audit_log.actor_id` FK ON DELETE SET NULL — the entry
   outlives the erased user row (audit trail of erasure is a separate
   compliance record).

The census is checked mechanically against the live Drizzle schema, so every
user-referencing table carries a verdict. What the sweep does not reach is
stated in the manual's `gdpr-privacy` article.

A bare `POST` with no `confirm`/`cancel` flag is rejected `400` (anti-fat-finger).

---

## US-ACCOUNT-ACCOUNT-DELETION: Account Deletion & Erasure

**As a** developer,
**I want to** expose an authenticated `POST /api/account/delete` endpoint that
schedules an irreversible erasure after a 7-day grace period (with explicit
confirmation and a cancellation window),
**so that** end users can exercise their GDPR right to erasure (Art. 17) safely.

### API Request — schedule erasure

```
POST /api/account/delete
Cookie: <session cookie>
Content-Type: application/json

{ "confirm": true }
```

### API Response — scheduled

`202 Accepted`, `application/json`:

```json
{
  "status": "scheduled",
  "scheduledErasureAt": "2026-05-24T10:30:00.000Z",
  "gracePeriodDays": 7,
  "cancellable": true
}
```

### API Request — cancel a pending erasure

```
POST /api/account/delete
Cookie: <session cookie>
Content-Type: application/json

{ "cancel": true }
```

### API Response — cancelled

`200 OK`, `application/json`:

```json
{ "status": "cancelled" }
```

A `POST` with an empty or invalid body (neither `confirm: true` nor
`cancel: true`) is rejected `400 Bad Request`.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                       | Status |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-ACCOUNT-DELETE-001                  | `POST /api/account/delete` with empty body returns `400` (confirmation required)                                                                                                                                | ✅     |
| API-ACCOUNT-DELETE-002                  | `{ confirm: true }` schedules erasure: `202` + `scheduledErasureAt` ≈ now + 7 days                                                                                                                              | ✅     |
| API-ACCOUNT-DELETE-003                  | Scheduling revokes all of the caller's sessions (subsequent request with old cookie → `401`)                                                                                                                    | ✅     |
| API-ACCOUNT-DELETE-004                  | Scheduling writes an `account.deletion.scheduled` audit-log event to the DB-backed `audit_log` table                                                                                                            | ✅     |
| API-ACCOUNT-DELETE-005                  | `{ cancel: true }` within the grace window clears `scheduledErasureAt`: `200` + `status: cancelled`                                                                                                             | ✅     |
| API-ACCOUNT-DELETE-006                  | Post-window purge hard-deletes the `auth.user` row (row gone from DB, not soft-deleted)                                                                                                                         | ✅     |
| API-ACCOUNT-DELETE-007                  | Post-window purge hard-deletes `auth.session` + `auth.account` rows and all authored records                                                                                                                    | ✅     |
| API-ACCOUNT-DELETE-008                  | Unauthenticated request returns `401` (no session)                                                                                                                                                              | ✅     |
| API-ACCOUNT-DELETE-009                  | Cross-account attempt is impossible: an unknown account path returns `404` (anti-enumeration)                                                                                                                   | ✅     |
| API-ACCOUNT-DELETE-010                  | Post-window purge writes an `account.deletion.purged` audit event that outlives the erased row (actor_id null-ified by ON DELETE SET NULL)                                                                      | ✅     |
| API-ACCOUNT-DELETE-011                  | Post-window purge hard-deletes `auth.verification` rows for the erased user (no token material left)                                                                                                            | ✅     |
| API-ACCOUNT-DELETE-012                  | `POST /api/account/purge-due` is rejected `404` without the internal scheduler token (anti-enumeration)                                                                                                         | ✅     |
| API-ACCOUNT-DELETE-013                  | Post-window purge hard-deletes the user's comments (GDPR Art. 17: no recoverable personal data left in comment rows)                                                                                            | ✅     |
| API-ACCOUNT-DELETE-014                  | Post-window purge hard-deletes the user's form submissions; other users' and anonymous rows survive (GDPR Art. 17)                                                                                              | ✅     |
| API-ACCOUNT-DELETE-015                  | Purge erases the account even when another user's record points at them through a `type: 'user'` field (the generated FK must not abort the sweep)                                                              | ✅     |
| API-ACCOUNT-DELETE-016                  | Post-window purge removes the erased user from `system._admin_search_index`, so their email is no longer operator-searchable (GDPR Art. 17)                                                                     | ✅     |
| API-ACCOUNT-DELETE-017                  | Post-window purge hard-deletes the user's `system.comment_read_state` rows (GDPR Art. 17)                                                                                                                       | ✅     |
| API-ACCOUNT-DELETE-018                  | Post-window purge hard-deletes the user's `system.user_access` row-level grants (GDPR Art. 17)                                                                                                                  | ✅     |
| API-ACCOUNT-DELETE-019                  | Post-window purge sheds the erased issuer from `system.user_access` grants it leaves standing (GDPR Art. 17)                                                                                                    | ✅     |
| API-ACCOUNT-DELETE-020                  | Post-window purge hard-deletes the erased user's `system.ai_activity_logs` AI activity rows (GDPR Art. 17)                                                                                                      | ✅     |
| API-ACCOUNT-DELETE-021                  | Post-window purge sheds the erased editor from `updated_by`/`deleted_by` on records authored by others (GDPR Art. 17)                                                                                           | ✅     |
| API-ACCOUNT-DELETE-022                  | The purge audit entry attributes the sweep to a non-human `system` actor, not to the erased user                                                                                                                | ✅     |
| API-ACCOUNT-DELETE-031                  | Post-window purge removes the erased user's email address from every audit-log entry they made; the entries stay, and the only one still holding the address is the purge's own proof of erasure                | ✅     |
| API-ACCOUNT-DELETE-032                  | A due account whose erasure would leave no one able to administer the app is left in place, still an admin and still scheduled; the same sweep still erases the other due accounts, and counts only those       | ✅     |
| API-ACCOUNT-DELETE-033                  | A deferred erasure is recorded once on the audit trail as `account.deletion.deferred`, by the sweep, naming the account by its id alone. A second deferring sweep adds nothing                                  | ✅     |
| API-ACCOUNT-DELETE-034                  | A deferred erasure stays pending for its owner, who can still sign in, and the first sweep after another admin exists erases the account                                                                        | ✅     |
| API-ACCOUNT-DELETE-060                  | Purge erases an account named in a person field that is part of a composite primary key, deleting the records it names and keeping a colleague                                                                  | ✅     |
| API-ACCOUNT-DELETE-061                  | A page open on a table the erasure changed is told once to read it again, by a notice naming no row and no person, and is never sent a change about the erased person or her rows                               | ✅     |
| API-ACCOUNT-DELETE-074                  | Post-window purge hard-deletes the comments left as a guest under the erased account's address, whatever case it was typed in, name and words included; another guest's comments stay, a reply to hers included | ✅     |
| API-ACCOUNT-DELETE-075                  | An administrator removing an account erases it at once as fully as the person's own erasure: her authored records go, a colleague's stay, and the trail records the erasure                                     | ✅     |
| API-ACCOUNT-DELETE-079                  | An API key cannot schedule its owner's erasure (404, nothing scheduled), and once she schedules it herself none of her keys opens the API                                                                       | ✅     |
| API-ACCOUNT-DELETE-SQLITE-001           | Scheduling deletion appends an `account.deletion.scheduled` `audit_log` event whose JSON `metadata` deserializes to an object under the SQLite engine                                                           | ✅     |
| API-ACCOUNT-ACCOUNT-DELETION-REGRESSION | Full deletion workflow (schedule → cancel → re-schedule → purge → verify hard delete + audit)                                                                                                                   | ✅     |

### Implementation Notes

- The request body is parsed with `accountDeleteRequestSchema` (a union of a
  `{ confirm: true }` shape and a `{ cancel: true }` shape). A body matching
  neither is rejected `400`.
- `{ confirm: true }` sets `scheduledErasureAt = now + 7 days` on the caller's
  `auth.user` row, revokes all of the caller's sessions, writes an
  `account.deletion.scheduled` audit event, and returns `202` with
  `accountDeleteScheduledResponseSchema`.
- `{ cancel: true }` clears `scheduledErasureAt` and returns `200` with
  `accountDeleteCancelledResponseSchema`.
- The endpoint is authenticated-only (`Auth.requireSession`); an unauthenticated
  request returns `401`.
- There is no `:userId` path parameter — the user id comes only from the
  session, so a caller can never delete another user's account
  (anti-enumeration). Reaching any unknown account-scoped path returns `404`.
- The actual hard purge is performed by a scheduled job, not by the route. The
  purge **physically removes** rows (`DELETE FROM ...`), it does not set
  `deleted_at`. GDPR Art. 17 erasure must leave no recoverable personal data.
- Purge order respects foreign-key constraints: child rows (`auth.session`,
  `auth.account`, `auth.verification`, authored records) before the parent
  `auth.user` row, all within one transaction.
- **`system.form_submissions` is purged explicitly.** Unlike `system.record_comments`, whose
  `user_id` carries `ON DELETE CASCADE`, `submitter_user_id` carries no foreign key on either
  dialect, so the purge issues its own
  `DELETE FROM system.form_submissions WHERE submitter_user_id = $1`.
- Null-ifying `submitter_user_id` is **not** an acceptable substitute: the
  personal data lives in the `data` payload, not only in the identifier column.
- Rows with `submitter_user_id IS NULL` (anonymous submissions) are not the
  erased user's personal data and must survive the purge.

#### The verdict of each user-referencing column

Every user-referencing column, on both dialects, has one verdict: **cascade** (an FK with
`ON DELETE CASCADE`), **enumerated** (named explicitly by `purgeAccount`), or **shed** (the
identifier removed, the row kept).

- **API-ACCOUNT-DELETE-015 — a `type: 'user'` app field.** An assignment is a reference to a
  person, not the person's own content: the field is emptied and the record stays.
- **API-ACCOUNT-DELETE-016 — `system._admin_search_index`.** The row projected from the account
  (email as `title`, display name as `body`) is deleted with it.
- **API-ACCOUNT-DELETE-017 / -018 — `system.comment_read_state.user_id` and
  `system.user_access.user_id`.** Both rows are wholly the erased user's own, and are deleted.

#### The columns that name the user on somebody else's row

Each column below names the user on a row that belongs to somebody ELSE, so "erase it" and "erase the
person from it" are different outcomes, argued per column.

- **API-ACCOUNT-DELETE-019 — `system.user_access.created_by` → shed (`NULL`).** It records WHO issued a
  grant, distinct from `user_id` (the grantee). The row is a third party's live authorization: deleting
  it because the ISSUER left would revoke a bystander's access in the name of the issuer's privacy. Same
  call as `record_comments.moderated_by`, whose FK is `ON DELETE SET NULL` — moderating somebody else's
  comment is an act ON another user's content, not a piece of the moderator's own.
- **API-ACCOUNT-DELETE-020 — `system.ai_activity_logs` → delete the row.** The table carries the
  identifier twice, in `actor_name` (`NOT NULL`) and in `user_email`. Shedding would overwrite
  `actor_name` with an invented placeholder actor, fabricating attribution rather than removing it, and
  what would survive says only that somebody, at some point, did something. So the row goes.
- **API-ACCOUNT-DELETE-021 — app-table `updated_by` / `deleted_by` → shed (`NULL`).** `created_by` says
  the record IS the user's content, so the purge deletes the record. `updated_by` and `deleted_by` stamp
  an act performed ON a record somebody else authored; deleting it would destroy another author's work in
  the name of the editor's privacy. The soft-delete state stays intact: the record stays deleted, it is
  merely no longer attributed.
- **API-ACCOUNT-DELETE-022 — the purge's own audit actor.** The sweep is not a person: its audit entry
  carries `type: 'system'` with `role: 'system'`, the pair `actorRoleSchema` allows.
  `POST /api/account/purge-due` is gated by an internal scheduler token, not a session. The human
  attribution is on the `account.deletion.scheduled` entry written at request time, and the erased user is
  the `resource`, plus `metadata.erasedUserId` / `erasedEmail` (API-ACCOUNT-DELETE-010). `actor.id` is
  `null` for system actors by contract.

- **API-ACCOUNT-DELETE-031 — the erased actor's address on the audit trail.** The purge clears
  `actor_email` (`NULL`, not a placeholder: an invented label would be attribution nobody made) on every
  row whose `actor_id` is the erased user, before the user row goes. The entries themselves stay: they
  record what was done, with the actor's tier (`admin` / `operator`), and "done by an account since
  erased" is what an actor with no id and no address reads as. The one copy of the address that remains is
  `metadata.erasedEmail` on the purge's own entry — the proof that the erasure happened, kept on purpose
  (-010).

- **API-ACCOUNT-DELETE-032 … -034 — the last admin at purge time.** Scheduling
  refuses the last admin (`409`), but the grace period lasts seven days and the
  other admins can be demoted, banned or erased in between. The erasure itself
  re-applies the rail, holding the other admins' rows while it erases so a
  concurrent demotion cannot slip between the count and the delete. On the
  scheduled door a refused erasure is deferred, not cancelled: the account keeps
  its schedule, is retried every sweep, and is erased by the first sweep after
  someone else holds the admin role; `account.deletion.deferred` is recorded once
  per scheduled erasure. See DEC-249.

- **Pages open during an erasure (API-ACCOUNT-DELETE-061).** Once the erasure has
  committed, each app table it changed sends one notice to read it again to the pages
  that have it open, naming no row, no id and no person; no row change is ever sent for
  an erasure. Open pages read again: her rows vanish and a person field that named her
  shows empty, with no message. The console's accounts list and audit trail show the
  change on their next read. See DEC-1676.

### Implementation References

- **Request/Response Schemas**: `src/domain/models/api/auth/account/account.ts`
- **Auth session / session revocation**: `src/infrastructure/auth/better-auth/layer.ts`
- **Authorship column**: `src/infrastructure/database/table-queries/mutation-helpers/authorship-helpers.ts`
- **Audit log**: `docs/architecture/patterns/audit-log-canonical-event-store.md`
- **Purge path**: `src/infrastructure/database/account-purge.ts` (`purgeAccount`)
- **Submission ledger**: `src/infrastructure/database/drizzle/schema/form-submissions.ts`

---

## Regression Tests

| Spec ID                                     | Workflow                                                                                                                                                       | Status |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `API-ACCOUNT-ACCOUNT-DELETION-REGRESSION`   | Schedule erasure, cancel, re-schedule, purge, verify hard delete                                                                                               | `[x]`  |
| `API-ACCOUNT-DELETE-SUBMISSIONS-REGRESSION` | Anonymous + bystander + subject submit a form, purge, verify only the subject's rows are physically gone                                                       | `[ ]`  |
| `API-ACCOUNT-DELETE-COVERAGE-REGRESSION`    | Subject accumulates a footprint across the search index, read-state, a grant and an assignment; purge sweeps all of it                                         | `[ ]`  |
| `API-ACCOUNT-DELETE-SHEDDING-REGRESSION`    | Subject edits a colleague's note, issues them a grant and chats twice; purge sheds the identifier and keeps the rows                                           | `[ ]`  |
| `API-ACCOUNT-DELETE-AUDIT-ACTOR-REGRESSION` | An admin changes a role and asks to be erased; purge sheds their address from the trail and keeps the acts                                                     | `[ ]`  |
| `API-ACCOUNT-DELETE-LAST-ADMIN-REGRESSION`  | The last admin's due erasure is deferred and recorded once, a member due in the same sweep is erased, and the next sweep after another admin exists erases her | `[ ]`  |

---

## Coverage Summary

| User Story                  | Title                      | Spec Count               | Status  |
| --------------------------- | -------------------------- | ------------------------ | ------- |
| US-ACCOUNT-ACCOUNT-DELETION | Account Deletion & Erasure | 15 @spec + 2 @regression | Covered |
| **Total**                   |                            | **17 tests**             |         |
