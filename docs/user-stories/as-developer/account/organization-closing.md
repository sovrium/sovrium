# Closing an Organisation With Work Under Way

> **Feature Area**: Account - Organisation Closure
> **Schema**: `src/domain/models/app/automations/actions/auth/close-organization.ts`
> **API Routes**: `POST /api/organizations/{id}/close`
> **E2E Specs**: `specs/account/organization-closing.spec.ts`
> **Decision**: DEC-2028, DEC-2040
> **Status**: `[x]` Complete

---

## Overview

What closing an organisation is, who may do it, and what erasing it later does are [Organisation Lifecycle](./organization-lifecycle.md). This story is about what was still under way at that moment: each thing ends or finishes, and says which, and nothing of the other organisations changes (DEC-2040, points 22 to 25 and 34).

| At the closure                                                | What becomes of it                                                                  |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| A signing request waiting for a signature                     | Ends `cancelled`; its links answer as unknown ones, and its record shows the status |
| A signing request everybody signed                            | Completes; each signer opens her copy until her link's own date                     |
| A webhook delivery in the queue                               | Is sent; an administrator may resend one until the erasure begins                   |
| A file of a public bucket                                     | Is served to staff alone                                                            |
| A signed download link, a private form link                   | Opens for staff alone, to read                                                      |
| A signed upload link                                          | Is refused to all                                                                   |
| An automation of the organisation, a run under way or waiting | Starts no more; the run ends `cancelled`, and what it wrote stays                   |
| An automation with `organizations: all`                       | Still starts on its records and writes there                                        |

A sign-in started by a program and an invitation not answered yet end too. A notification about a record of the closed organisation reaches staff and none of its people.

---

## US-ACCOUNT-ORGANIZATION-CLOSING: What was under way ends or finishes when an organisation closes

**As a** developer whose customers close with work still under way,
**I want to** have each request, message, link and job of theirs end or finish on its own,
**so that** nobody acts for a customer who has left, and nothing already agreed is lost.

### Configuration

```yaml
name: print-shop

auth:
  strategies:
    - type: emailAndPassword
  organizations: {}

tables:
  - name: orders
    fields:
      - { id: 1, name: title, type: single-line-text }
```

### Acceptance Criteria

The ids continue those of [Organisation Lifecycle](./organization-lifecycle.md).

| Spec ID                                     | Criterion                                                                                                                                                                                                                                                                                                                                  | Status |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-019      | A sign-in from the binary started before the closure gives no key after it: one approved for the organisation answers `invalid_grant`, one not yet decided cannot be approved for it (404), and those of her other organisation work                                                                                                       | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-020      | An invitation sent before the closure answers 404 when accepted after it and nobody joins, while the one another organisation sent the same person is accepted                                                                                                                                                                             | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-021      | From closure on, the signing link of a request still open answers the page of an unknown one to everybody, staff included, and signs nothing; the request reads `cancelled` with the closure as its reason, its record shows it, no reminder is sent and its evidence outlives the erasure, while a signer of the other organisation signs | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-022      | A request every signer signed before the closure completes, and each signer opens her signed copy from her own link after the closure and after the erasure, until that link's date; its evidence is kept                                                                                                                                  | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-023      | A webhook delivery queued before the closure reaches its receiver after it, and an administrator resends one, each naming the organisation; once it is erased nothing waiting is sent and a resend answers 404                                                                                                                             | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-024      | A file of a public bucket is served to anyone while its organisation is open and answers 404 from its closure on, resized or not, except to staff, while a file of the other organisation and one of none are still served                                                                                                                 | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-025      | Staff open a closed organisation's signed download links and private form links and change nothing through them, an administrator working in another organisation gets 404 as anyone does, and an upload link answers 404 to all, staff included                                                                                           | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-026      | The `cancelled` status a closure writes in the record starts the automation declaring `organizations: all` that watches the table, and the `cancelled` event starts none of those waiting for it inside the organisation                                                                                                                   | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-027      | From closure on no automation starts inside the organisation, whoever writes the record it watches, the closing itself included, a run under way or waiting ends `cancelled` with the closure as its reason, alerts nobody and keeps what it had written, while one with `organizations: all` still starts on its records and writes there | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-034      | A record whose agreement ended with the closing, and which could not be changed at that moment, reads `cancelled` soon after with nobody asking, while the other organisation’s still waits for its signer                                                                                                                                 | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-035      | An agreement sent to be signed while its organisation closes is cancelled with the others or refused: once the closing has answered, no request of it waits for a signature                                                                                                                                                                | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-037      | A notification about a record of a closed organisation reaches staff and nobody of that organisation, whether a job serving every organisation or a run staff started sends it, while one about a record of an open organisation still reaches its people                                                                                  | ✅     |
| API-ACCOUNT-ORGANIZATION-CLOSING-REGRESSION | Organisations close with links handed out, messages queued, jobs waiting and people invited, and each ends or finishes while the others work on                                                                                                                                                                                            | ✅     |

### Implementation References

- **Steps**: `src/domain/models/app/automations/actions/auth/close-organization.ts`
- **Closing**: `src/application/use-cases/auth/close-organization.ts`, and the requests to sign it ends in `src/application/use-cases/signatures/end-organization-signings.ts`
- **E2E Spec**: `specs/account/organization-closing.spec.ts`
