# Organisation Lifecycle

> **Feature Area**: Account - Organisation Export, Closure and Erasure
> **Schema**: `src/domain/models/app/tables/legal-keep.ts` (`tables[].legalKeep`), `src/domain/models/app/automations/actions/auth/close-organization.ts`, `src/domain/models/app/automations/actions/auth/erase-organization.ts`
> **API Routes**: `GET /api/organizations/{id}/export`, `POST /api/organizations/{id}/close`
> **E2E Specs**: `specs/account/organization-lifecycle.spec.ts`
> **Decision**: DEC-2028, DEC-2040, DEC-2113, DEC-2117
> **Status**: `[x]` Complete

---

## Overview

An organisation is open, then closed, then erased.

| State  | Its people                      | Its records                                             | Staff                   |
| ------ | ------------------------------- | ------------------------------------------------------- | ----------------------- |
| Open   | Work in it                      | All there                                               | Read them               |
| Closed | No access, from the same moment | All there, unchanged                                    | Read them               |
| Erased | None: nobody belongs to it      | Deleted for good, except those a table must keep by law | Read the kept ones only |

**Exporting** answers one ZIP: the records of each table, the files, the members and the history.

**Closing** ends access at once: sessions no longer work in it, its keys and connected clients stop, sign-ins of a program and invitations still waiting for an answer end, live pages stop receiving. Nobody is moved: a person who worked in it works in none until she chooses another of hers, or signs in again (DEC-2040). Nothing is deleted. Closing one already closed changes nothing and keeps its first date.

What was still under way, a request to sign, a queued message, a link handed out, a job, is [Closing an Organisation With Work Under Way](./organization-closing.md) (DEC-2040, points 22 to 25 and 34).

**Erasing** deletes records, files, history, comments, runs, memberships, invitations and keys of the organisation. It needs a closed one: erasing an open organisation fails and deletes nothing. An organisation is said to be erased once no file of it is left (DEC-2040, point 39). The evidence of a signing request stays until the date its flow's `evidence.keep` states. The accounts of its people stay, since they are theirs and may belong elsewhere.

### While it is being erased

An erasure has begun at the first thing it deletes or changes, and begins once (DEC-2113). From then on nothing new is filed under the organisation, and nothing filed under it is left at the end, whatever was under way.

| What happens there meanwhile                                                                    | What becomes of it                                                                              |
| ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| A step of an `organizations: all` automation that writes there                                  | Fails, is not tried again, and says the organisation is being erased; nothing is saved          |
| The rest of that run, and the other organisations of its list                                   | What its author wrote: a loop stops at the first failure, or goes on with `continueOnItemError` |
| A run that read its records and has not ended                                                   | Goes on; once it ends its history keeps nothing it read there                                   |
| A run that totalled the records of all, whose agent read them, or that listed the organisations | The same, even when the erased one had no record there: whose they were cannot be told          |
| One of these that comes to a delay or an approval                                               | Is cancelled, as one already waiting is; nobody is asked                                        |
| A write admitted before and not saved yet                                                       | Is saved before and deleted with the rest, or refused                                           |
| A webhook delivery not sent yet, a resend                                                       | Is not sent; the resend answers 404                                                             |
| A webhook delivery already sent                                                                 | Its receiver has it; no log keeps it                                                            |
| Staff                                                                                           | Read what is left and erase again; start, change and resend nothing there                       |

- An erasure that ended before its end, a file left in a store for instance, keeps all of this in force until a later one finishes. Staff still see the organisation as closed.
- An erasure refused before it deletes anything, for a store out of reach or a link another table requires, has not begun: jobs still write there, as in any closed organisation.

### Who does it

| Road                                    | Close                         | Erase                         | Export                         |
| --------------------------------------- | ----------------------------- | ----------------------------- | ------------------------------ |
| The owner, signed in                    | Yes, typing its name          | No                            | Yes, while open                |
| An automation with `organizations: all` | `auth/closeOrganization`      | `auth/eraseOrganization`      | No                             |
| The operator, on the command line       | `sovrium organizations close` | `sovrium organizations erase` | `sovrium organizations export` |

`list`, `create <name> --owner <email>` and `assign <id>` complete the command line. `assign` gives one organisation the records filed before the app declared `auth.organizations`.

The audit log names the three moments `organization.created`, `organization.closed` and `organization.erased`.

Nobody needs to be at the keyboard. The delay between closure and erasure is the app's own statement: a daily automation that asks for the organisations closed for that long.

### Records the law says to keep

`legalKeep` on a table says how many years its records are kept, and from which date. When their organisation is erased, those records stay, with the files attached to them. Staff alone read them, nobody changes them, and each is deleted for good on its date, by the daily sweep that applies `retention`.

- Their comments and history are erased, and a link to an erased record is emptied.
- They keep their entry in the search index of their own table, since staff find them by it; it goes with the record on its date. No other index keeps a word of the organisation (DEC-2040).
- A record another kept record links to waits for it.
- Counting starts at `field`, or at the day of closure when the field is empty or not given.
- The number of years is the operator's to state, with whoever advises on the law. The engine proposes none.

---

## US-ACCOUNT-ORGANIZATION-LIFECYCLE: An organisation takes its data out, closes, and is erased

**As a** developer whose customers may leave,
**I want to** let an owner export and close her organisation, and have it erased later without anyone acting,
**so that** a customer leaves with her data, loses nothing by mistake, and only what the law asks for stays.

### Configuration

```yaml
name: customer-portal

auth:
  strategies:
    - type: emailAndPassword
  organizations: {}

tables:
  - name: invoices
    legalKeep: { years: 10, field: issued_on }
    fields:
      - { id: 1, name: number, type: single-line-text }
      - { id: 2, name: issued_on, type: date }
```

The erasure, thirty days after closure, as three steps of a daily automation declaring `organizations: all`:

| Step            | Action                   | Props                                     |
| --------------- | ------------------------ | ----------------------------------------- |
| `closed`        | `auth/listOrganizations` | `status: closed`, `closedForDays: 30`     |
| `each`          | `loop/each`              | `items: '{{steps.closed.organizations}}'` |
| `erase`, inside | `auth/eraseOrganization` | `organization: '{{loop.item.id}}'`        |

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                                                                                                                                                                                                                   | Status |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-001        | The owner exports her organisation and gets its records, files, members and history in one ZIP download, with nothing of the other organisation; a member and another owner get 404                                                                                                                         | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-002        | The owner closes her organisation by typing its name; another text is refused with 400 and it stays open; a member and another owner get 404                                                                                                                                                                | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-003        | From closure on, its people's next request on any device reads nothing of it, its keys and connected clients answer 401, its file links and calendar feeds answer 404, and an open page receives nothing more, while the other organisation works                                                           | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-004        | A person of two organisations whose first one closes while she works in it finds it gone from her list and works in none: nothing she files lands in the second until she chooses it, and she then works there                                                                                              | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-005        | A closed organisation's records are all there for staff, and its status and closing date show in their list                                                                                                                                                                                                 | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-006        | An automation with `organizations: all` closes an organisation with nobody signed in; closing it again succeeds and keeps the first date                                                                                                                                                                    | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-007        | A daily automation listing the organisations closed for 30 days erases the one closed 31 days ago and leaves the one closed 29 days ago and the open one untouched                                                                                                                                          | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-008        | The erase step on an open organisation fails, says it must be closed first, and deletes nothing; on one that does not exist it fails too; on one already erased it succeeds and changes nothing                                                                                                             | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-009        | After erasure no table of the app or of the engine holds a row of the organisation, nor its bucket a file, except those kept by law with the search index of their table, and every row of the other organisation is still there                                                                            | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-010        | The accounts of its people still sign in after erasure, and a person who belonged only to it is offered to open one where the app allows it                                                                                                                                                                 | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-011        | An invoice of a table with `legalKeep` and its attached file outlive the erasure, staff read them and find them by a search, nobody changes or deletes them, and its comments, history and links to erased records are gone                                                                                 | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-012        | A kept record is deleted for good, with its file and its entry in the search index, on the first day after its years, counted from its field, or from the closure when that field is empty, by the daily sweep that applies retention, and one still within them stays                                      | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-013        | An erasure stopped halfway is taken up again by the next one and ends complete, and nobody has access in between                                                                                                                                                                                            | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-014        | `sovrium validate` refuses the close, erase and list steps in an automation without `organizations: all`, through a loop or a reusable action too, and `closedForDays` without `status: closed`                                                                                                             | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-015        | `sovrium validate` refuses `legalKeep` beside `retention`, on a shared table, on a field that is no date, with a required link to a table keeping nothing, and in an app with no accounts                                                                                                                   | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-016        | `sovrium organizations list`, `create`, `assign`, `export`, `close` and `erase` do the same from the command line, and `erase` asks to type the name unless told not to ask                                                                                                                                 | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-017        | A person who is the last owner of an open organisation is refused the deletion of her account with 409 naming it, and once she names another owner or closes it the deletion is accepted                                                                                                                    | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-018        | Opening, closing and erasing an organisation each leave a line in the audit log, saying who or which automation did it, and the line of the erasure names no person of it                                                                                                                                   | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-028        | `sovrium organizations erase` run with settings that do not reach the store of its files refuses, names the store and deletes nothing; with the right ones it erases, and no file is left                                                                                                                   | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-029        | An erasure a file could not be deleted in says how many are left, never says `Erased`, exits with an error and leaves the organisation listed as closed; run again once the store answers, it ends                                                                                                          | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-030        | `sovrium organizations export` writes nothing and exits with an error when its settings do not reach the store of the files; when a file is lost from a store it reaches, it writes the ZIP and names what is missing                                                                                       | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-033        | An organisation is never closed, nor listed as erased, without its line in the audit log: when the line cannot be written the closing answers an error and it stays open, the erasure exits with an error and it stays closed, and asked again each ends with one line                                      | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-036        | What a computed table answered when it could not be read is kept apart for each organisation it was read for, and is gone from the run history once that organisation is erased, while what it answered for another stays                                                                                   | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-038        | An erasure that left a file says so again when it is run after the daily sweep, also when a stopped server had left the replacement of that file halfway, and never says `Erased` until the file is gone                                                                                                    | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-039        | An erasure run while a file of the organisation is still being replaced counts it among the files left, never says `Erased` and leaves the organisation closed; run again once that replacement is over or given up on, it ends, and no file is left, one that landed in between included                   | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-040        | An erasure run while a file nobody had stored before is still arriving counts it among the files left, never says `Erased` and leaves the organisation closed; run again once that upload is over or given up on, it ends, and no file is left, one that landed in between included                         | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-041        | Erasing an organisation is refused while a replacement of one of its files, left halfway by a stopped server, names a store out of reach: the refusal names that store and nothing is deleted; once the operator has said she emptied it, the erasure ends                                                  | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-042        | While an organisation is being erased, a step of a job that writes a record in it, with a file or not, fails saying it is being erased; the job goes on to the next organisation or stops as its author wrote it, and once the erasure ends no table holds a row naming the erased one but its closing line | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-043        | A run of a job that read the records of an organisation before its erasure and ends after it keeps nothing it read there in the run history, while a run that read another organisation keeps what it read                                                                                                  | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-044        | A webhook delivery already sent when the erasure of its organisation begins, and answered after it ends, is kept in no log, while one of another organisation is logged                                                                                                                                     | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-045        | An administrator who resends a delivery of a closed organisation once its erasure has begun gets 404, and nothing is sent or kept                                                                                                                                                                           | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-046        | A write admitted while an organisation is open or closed, and ending after its erasure began, is refused or deleted with the rest: a form whose answers arrive after the erasure answers 404 and saves nothing, and a job writing as the erasure is asked for leaves nothing                                | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-047        | An organisation whose erasure ended with a file still in the store takes no new record from a job, whose step says it is being erased, while another organisation does; the next erasure ends                                                                                                               | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-048        | After an erasure refused for a store out of reach, or for a link another table requires, a job still writes in the closed organisation                                                                                                                                                                      | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-049        | A job that files a record in a closed organisation and erases it in its next step ends, the record goes with the organisation, and the step after files one in another                                                                                                                                      | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-052        | Once an organisation is erased, no run of a job that counted the records of all organisations keeps what it counted, whether it ended before or after, while a run that counted in another organisation alone, or belongs to it, keeps it                                                                   | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-053        | A run that read the records of an organisation and comes to an approval after its erasure is cancelled and asks nobody, while the same job run for another organisation waits for its answer                                                                                                                | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-REGRESSION | An owner exports and closes, thirty days pass, the daily automation erases, an invoice stays for staff until its date, and the other organisation never changes                                                                                                                                             | ✅     |

Records of two organisations a link still joins, stored before the app served several (DEC-2043, point 2).

| Spec ID                                | Criterion                                                                                                                                                                                                                   | Status |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-031 | Erasing an organisation another one's record links to ends complete and deletes no record of the other, a link that says to delete with its target included: the links are empty and the rest of those records is unchanged | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-032 | When the link is one its table requires, the erasure deletes nothing, names the table and how many records hold it, and ends complete once those records are changed                                                        | ✅     |

A file of no organisation, in a bucket open to everybody (DEC-2117).

| Spec ID                                | Criterion                                                                                                                                                                                                                                                                                                    | Status |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-050 | In a public bucket, a file a person sent before she joined, or one staff sent, is refused in a record of her organisation as an unknown file is; sent again from there it is accepted and answers 404 to everybody once the organisation is erased, while a file a shared record shows is accepted and stays | ✅     |
| API-ACCOUNT-ORGANIZATION-LIFECYCLE-051 | A picture of a public bucket deleted by a command, alone or with its erased organisation, answers 404 at once to everybody on the running server, whole and in a smaller size; the pictures of an open organisation and of none are served                                                                   | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/legal-keep.ts`, rules in `src/domain/models/app/tables/legal-keep-validation.ts` and `src/domain/models/app/app-organization-table-validation.ts`
- **Steps**: `src/domain/models/app/automations/actions/auth/close-organization.ts`, `src/domain/models/app/automations/actions/auth/erase-organization.ts`, `src/domain/models/app/automations/actions/auth/list-organizations.ts`
- **Wire contracts**: `src/domain/models/api/auth/organizations/organizations.ts` (`closeOrganizationRequestSchema`, `closeOrganizationResponseSchema`)
- **The erasure of one person**: `account-deletion.md`, `erasure-coverage.md`
- **E2E Spec**: `specs/account/organization-lifecycle.spec.ts`
