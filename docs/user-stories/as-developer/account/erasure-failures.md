# Erasure Failures

> **Feature Area**: API - Account Self-Service & GDPR Compliance
> **Implementation**: `src/infrastructure/database/account-purge.ts` (the erasure and its retries), `src/infrastructure/database/account-purge-rail.ts` (what it checks first), `src/infrastructure/auth/better-auth/admin-removal-erasure.ts` (an administrator's removal)
> **Schema**: `src/domain/models/api/auth/account/account.ts`
> **API Routes**: `POST /api/account/purge-due`, `POST /api/auth/admin/remove-user`
> **E2E Specs**: `specs/account/erasure-failures.spec.ts`
> **Decision**: DEC-2106, points 5 to 12 for what surrounds the account; DEC-1538 Amendments A6 and A9 for the rows of an outside table (`API-TABLES-EXTERNAL-SOURCES-038` and `-040`, in [external-sources.md](../tables/external-sources.md))
> **Story**: [erasure-coverage.md](./erasure-coverage.md) — what an erasure that succeeds reaches

---

## US-ACCOUNT-ERASURE-FAILURES: Erasure Failures

**As a** developer,
**I want to** have an account erasure happen whole or not at all, run again when
another write interrupts it, and say so when it fails,
**so that** nobody is ever half erased, and whoever asked knows whether to ask
again.

**Status**: `[x]` Complete

### Overview

An erasure is one database transaction. Three things can happen to it that are
not success:

1. **Another write interrupts it.** On PostgreSQL two writes that each wait for
   what the other holds are a deadlock, and the database aborts one. An erasure
   that was aborted runs again, up to three times. SQLite lets one writer in at
   a time: the second waits before it has locked anything, so neither is ever
   aborted.
2. **The database refuses it.** Nothing is erased, on either database. A person
   whose erasure was due stays due, and the hourly sweep tries again. An
   administrator who removed the account is answered `500` with a message: nothing
   was erased, and she can ask again.
3. **Its answer comes too late.** A request is answered `504` once `API_TIMEOUT_MS`
   has passed, and the erasure goes on. Asked again, it answers `200`, and the
   audit log holds one `account.deletion.purged` entry, not two.

What is under way or written beside the account at that moment follows the same
rule: whole, or said not to be. A delivery already sent is not sent again. What
the console's search kept of her goes with her account. A decision about a call
she asked for stays, without her words. A run the erasure emptied is not
replayed.

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                                                           | Status |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-ACCOUNT-DELETE-103 | An erasure the database aborts because a write about one of the person's files runs at the same moment runs again and finishes, leaving nothing of her and one audit entry (PostgreSQL)                             | ✅     |
| API-ACCOUNT-DELETE-104 | An erasure the database refuses erases nothing and keeps the person among the erasures to run; the administrator who asked is told that nothing was erased and that she can ask again, in no word of the database's | ✅     |
| API-ACCOUNT-DELETE-105 | An erasure asked again while the first still runs answers that the account is erased, and the audit log says it once, naming the administrator                                                                      | ✅     |
| API-ACCOUNT-DELETE-106 | A webhook delivery under way when a person is erased is the last to carry anything of hers: it is not sent again and no log keeps it, while the delivery about a colleague is sent again and logged                 | ✅     |
| API-ACCOUNT-DELETE-107 | The names of the files and the titles of the conversations of an erased person leave the search of the console with her account, and a colleague’s stay                                                             | ✅     |
| API-ACCOUNT-DELETE-108 | A call an erased person asked an agent for keeps who decided it, what and when, and none of what she wrote; her address leaves the approvers of every request, and nobody takes her place                           | ✅     |
| API-ACCOUNT-DELETE-109 | The AI activity written for a person under an address she no longer has goes with her account, and a colleague’s stays                                                                                              | ✅     |
| API-ACCOUNT-DELETE-110 | A run an erasure emptied is not replayed, with data of its own or not: the replay is refused, says the run kept nothing to replay and starts no run, while a colleague’s run is replayed                            | ✅     |

### Implementation References

- **Erasure and its retries**: `src/infrastructure/database/account-purge.ts` → `purgeAccount`
- **What it checks before it writes**: `src/infrastructure/database/account-purge-rail.ts` → `eraseUnderLastAdminRail`
- **An administrator's removal**: `src/infrastructure/auth/better-auth/admin-removal-erasure.ts` → `eraseOnAdminRemoval`
- **Sweep of the due erasures**: `src/infrastructure/database/account-purge-sweep.ts` → `purgeDueAccounts`

### Implementation Notes

- The message of `-104` is only true while the transaction has not committed. A
  failure after the commit (a file store that refuses a delete, for instance)
  is owed and retried, and is no failure of the erasure.
- The `504` of `-105` stays: a started erasure is never cancelled. The second
  request waits for the first, finds the account gone, and writes nothing.
- Unit tests hold what no request can produce: a rebuild of the search index that
  read her files or conversations before the erasure writes none of them after it;
  a decision refused in a turn that resumes after her erasure records no address of
  hers; and a list of approvers never becomes empty.
