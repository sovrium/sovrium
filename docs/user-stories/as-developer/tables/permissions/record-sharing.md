# Record Sharing

> **Feature Area**: Tables — Permissions (run-time sharing of one record)
> **Schema**: `src/domain/models/app/tables/permissions.ts` (`permissions.share`), `src/domain/models/app/pages/components/component-types/overlays/drawer.ts` (sheet `share`), `src/domain/models/api/tables/shares.ts` (wire contracts)
> **API Routes**: `GET /api/tables/:tableId/records/:recordId/shares`, `POST /api/tables/:tableId/records/:recordId/shares`, `DELETE /api/tables/:tableId/records/:recordId/shares/:shareId`
> **E2E Specs**: `specs/tables/permissions/record-sharing.spec.ts`
> **Decision**: DEC-1554 in `docs/user-stories/decisions.md`

---

## Overview

Role rules, group rules and row rules decide who reads a table. They are the
operator's, written in config. What they cannot express is the everyday act of
a person who has a record in front of her: « let Inès see this budget », « let
the finance group comment on this note ». Google Sheets and Notion both put a
Share button on the document for that, with a level per person.

A share is that act. A person whose role the table's `permissions.share`
admits gives one other person, or one group of the app, access to one record
at a level: view, comment, edit or full access. The share is data, stored as a
row, not config. It never gives more than the sharer holds on the record, and
that is checked again on every request, so a sharer who loses access takes the
access she gave with her.

### Competitive Landscape

| Platform      | Who it is shared with                                                | Levels                                       | Ends                                                                                                    |
| ------------- | -------------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Google Sheets | People and groups by address; « Anyone with the link »               | Viewer, Commenter, Editor                    | Removed by the owner; an access expiration on viewers and commenters                                    |
| Notion        | People and groups of the workspace, guests; « Anyone with the link » | Full access, Can edit, Can comment, Can view | Removed by a full-access member; sub-pages inherit the page's sharing                                   |
| Airtable      | Collaborators per base or interface; shared views by link            | Creator, Editor, Commenter, Read-only        | Removed by a creator                                                                                    |
| Sovrium       | One account of the app, or one declared group                        | `view`, `comment`, `edit`, `full`            | Removed by its sharer, a `full` holder, an admin or its recipient; an end date; the sharer's own access |

---

## US-TABLES-PERMISSIONS-RECORD-SHARING: Share one record with one person or group

**As a** developer building an app where people work on their own records,
**I want to** let a permitted person share one record with one colleague or one group, at a level she chooses and never above her own,
**so that** a record reaches the one person who needs it without an operator rewriting the table's role rules.

### Configuration

| Key                 | Where               | Meaning                                                                                    |
| ------------------- | ------------------- | ------------------------------------------------------------------------------------------ |
| `permissions.share` | `tables[]`          | Who may share a record of the table: `authenticated` or a list of roles and `group:` names |
| `share: true`       | a `sheet` component | Draws the Share button in the sheet header, for a reader who may share the opened record   |

`permissions.share` is off when omitted, for everyone, admins included. It may
not name anyone `read` does not admit, and `all` is refused. A sheet's
`share: true` draws the Share button and needs the table's `share`.

### The API

| Route                                                      | Answer                                                                                      |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `GET /api/tables/{table}/records/{id}/shares`              | The record's live shares, to those who may share it, `full` holders and admins; else 404    |
| `POST /api/tables/{table}/records/{id}/shares`             | `{ email or group, level, expiresAt?, notify?, page? }`: 201, or 200 for the same recipient |
| `DELETE /api/tables/{table}/records/{id}/shares/{shareId}` | 204: by the sharer, a `full` holder, an admin, or the person it names                       |
| `GET /api/shares`                                          | The live shares naming the caller                                                           |

What a `POST` holding any other name answers is told in `record-share-requests.md`.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                                                                     | Status |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-SHARE-001          | A person the table's share rule admits shares one record with another person at view level: the recipient, whose role cannot read the table, reads that record, finds it alone in the table's list, and finds it in the shares naming her                                     | ✅     |
| APP-TABLES-SHARE-002          | Sharing is off unless the table declares a share rule: on a table without one the shares routes answer 404 to a member and to an admin alike                                                                                                                                  | ✅     |
| APP-TABLES-SHARE-003          | A config whose share rule admits everyone, names a role its read rule does not admit, or places a sheet with share on a table without a share rule is refused at load                                                                                                         | ✅     |
| APP-TABLES-SHARE-004          | The recipient reads only the fields both she and the sharer may read: a field the sharer may not read and a field the recipient may not read are both absent, and a write-only field never appears                                                                            | ✅     |
| APP-TABLES-SHARE-005          | A sharer gives at most what she holds: edit from a person who may not update the table and comment from a person who may not comment are refused, and nothing is stored                                                                                                       | ✅     |
| APP-TABLES-SHARE-006          | Each level gives its operations and no more: view reads but cannot comment or change; comment adds a comment but cannot change; edit changes a field both may write but not one only the recipient may write; no level deletes the record                                     | ✅     |
| APP-TABLES-SHARE-007          | Full access lets the recipient share the record further and remove its shares, while a view recipient cannot even list them                                                                                                                                                   | ✅     |
| APP-TABLES-SHARE-008          | Sharing the same person again changes the level and end of the one share they hold, answered with the same id, and never makes a second one                                                                                                                                   | ✅     |
| APP-TABLES-SHARE-009          | An end date in the past or more than a year ahead is refused; once a share's end date has passed the record answers 404 to its recipient and the share is listed nowhere                                                                                                      | ✅     |
| APP-TABLES-SHARE-010          | Removing a share ends it at once, whether the sharer, an admin or the recipient removes it; a member who is none of them is answered 404 and the share stays                                                                                                                  | ✅     |
| APP-TABLES-SHARE-011          | A share never outlives its sharer's access: when the sharer's role stops reading the table, or the sharer is banned, the recipient's next read answers 404, and giving the role back restores it                                                                              | ✅     |
| APP-TABLES-SHARE-012          | Deleting the sharer's account, or the recipient's, deletes the shares between them                                                                                                                                                                                            | ✅     |
| APP-TABLES-SHARE-013          | A record in the trash cannot be read through its share, and restoring it gives the access back                                                                                                                                                                                | ✅     |
| APP-TABLES-SHARE-014          | Removing the table's share rule from the config ends every share of the table at once, and a later config that turns sharing back on starts with none                                                                                                                         | ✅     |
| APP-TABLES-SHARE-015          | A share to a group reaches its members as they are at each request: a member reads the record, a non-member does not, and leaving the group ends the access                                                                                                                   | ✅     |
| APP-TABLES-SHARE-016          | Every dead or forbidden share answer is the same 404: an unknown share, a removed share, another record's share, an unknown record, a record the caller cannot read and a table without sharing                                                                               | ✅     |
| APP-TABLES-SHARE-017          | Shares are bounded: an address no account holds and the sharer's own address are refused, the twenty-sixth share of one record is refused, and past thirty shares in an hour a sharer is asked to wait                                                                        | ✅     |
| APP-TABLES-SHARE-018          | Each share made, changed and removed writes an activity entry on the record naming who did it, the recipient and the level                                                                                                                                                    | ✅     |
| APP-TABLES-SHARE-019          | A person shared with receives one mail naming the sharer, the record and the level, with a link to the page with the record opened; a share made without notifying sends none                                                                                                 | ✅     |
| APP-TABLES-SHARE-020          | The sheet draws Share for a reader who may share, whose dialog offers only the levels she may give, shares, lists and removes a person, and changes the level only of a share she made, while a recipient who may not share sees no button and is told it was shared with her | ✅     |
| APP-TABLES-SHARE-021          | The share dialog fits a 375 px screen without sideways scrolling, and works from the keyboard: Enter shares from the address box, and Escape closes it and returns focus to the Share button                                                                                  | ✅     |
| APP-TABLES-SHARE-022          | A recipient at edit level whose share is removed while the record is open cannot save it: she is told she no longer has access and the record keeps its values                                                                                                                | ✅     |
| APP-TABLES-SHARE-023          | A share opens one record, never a bulk door: the recipient's export of the table answers 404                                                                                                                                                                                  | ✅     |
| APP-TABLES-SHARE-024          | A share opens a record the recipient's own row rule hides, on the single read, the list and the update alike, and a rule naming the current user is judged for the sharer                                                                                                     | ✅     |
| APP-TABLES-SHARE-025          | A value the recipient would read masked is masked to her, even when the sharer reads it whole                                                                                                                                                                                 | ✅     |
| APP-TABLES-SHARE-026          | An admin reads a record's share and unshare entries in the activity log, and no one else does                                                                                                                                                                                 | ✅     |
| APP-TABLES-SHARE-027          | Every door under a shared record and every table door answers a recipient at each level what the share opens there, and otherwise exactly what it answers a person with no share                                                                                              | ✅     |
| APP-TABLES-SHARE-028          | A field neither person may read never reaches the recipient's bytes, in the record's fields, a flat copy or a helper key, on the read, the list and every change's answer                                                                                                     | ✅     |
| APP-TABLES-SHARE-029          | A share never reaches a table the recipient cannot read: a link to it is absent with its lookup and display, and setting it is refused                                                                                                                                        | ✅     |
| APP-TABLES-SHARE-030          | A comment-level share opens the approved comments and the recipient's own, never a pending or rejected one, and never a moderation decision                                                                                                                                   | ✅     |
| APP-TABLES-SHARE-031          | A share checks its level and end date before it looks the address up, and past ten unknown addresses in an hour the sharer is asked to wait, whatever address she types next                                                                                                  | ✅     |
| APP-TABLES-SHARE-032          | The bounds hold under concurrent requests: one share per recipient, 25 per record, 30 per hour, and never a server error                                                                                                                                                      | ✅     |
| APP-TABLES-SHARE-033          | Erasing a recipient's account deletes the share entries that named her, so her address stays nowhere in the activity log                                                                                                                                                      | ✅     |
| APP-TABLES-SHARE-034          | A chain of shares holds only while every link does: a drop caps the next, a removal ends the rest, a fourth share is refused, and no one takes over a share made upstream                                                                                                     | ✅     |
| APP-TABLES-SHARE-035          | A change through a share stays inside the sharer's row rule, and is recorded as the recipient's                                                                                                                                                                               | ✅     |
| APP-TABLES-SHARE-036          | A record's label reaches the mail's subject on one line, whatever line or paragraph separator it holds                                                                                                                                                                        | ✅     |
| APP-TABLES-SHARE-037          | A recipient sees the shared record in the app's own pages: the page's table lists it beside nothing else, and its sheet opens on it with the level she holds                                                                                                                  | ✅     |
| APP-TABLES-SHARE-038          | A sharer who loses access while the Share dialog is open is told so when she shares, and nothing is stored; a recipient who removes her own share there is told she no longer has access                                                                                      | ✅     |
| APP-TABLES-SHARE-039          | A recipient who may not list a record's shares never meets another recipient's name or address anywhere on the page                                                                                                                                                           | ✅     |
| APP-TABLES-SHARE-040          | Shared records obey the list's own filter, sort and paging, as one list with the recipient's own records                                                                                                                                                                      | ✅     |
| APP-TABLES-SHARE-041          | A formula over a field the recipient may not read is not shown to her, while a formula over fields she reads is                                                                                                                                                               | ✅     |
| APP-TABLES-SHARE-042          | A recipient reads the record exactly as a person whose own role reads just the fields she is given                                                                                                                                                                            | ✅     |
| APP-TABLES-SHARE-043          | An admin reads each share entry whole: the recipient, the level and the end date are in the record's history and the activity log                                                                                                                                             | ✅     |
| APP-TABLES-SHARE-044          | On SQLite the bounds hold under concurrent requests as on PostgreSQL                                                                                                                                                                                                          | ✅     |
| APP-TABLES-SHARE-045          | A file of a shared record reaches the recipient neither in the answer nor as bytes, unless her own role reads its storage                                                                                                                                                     | ✅     |
| APP-TABLES-SHARE-046          | The roads outside the table routes never consult a share: the page's markup, search, presence, an MCP list tool and an agent answer a recipient as they answer a person with no share                                                                                         | ✅     |
| APP-TABLES-SHARE-047          | A list tells the recipient nothing a share hides: a shared record is left out of a filter, search or sort on a hidden field and out of figures and groups, the total with it, and a record read through a share carries no unread count and no embedded related records       | ✅     |
| APP-TABLES-SHARE-048          | In this part a share reaches a page's table and record sheet only: a list, a board, a gallery and a calendar of the shared table show the recipient nothing of the shared record                                                                                              | ✅     |
| APP-TABLES-SHARE-049          | A record shared with a colleague is still shared after its table is renamed in the config under the id its author wrote: she still reads it, and still may not read a record nobody shared with her                                                                           | ✅     |
| APP-TABLES-SHARE-REGRESSION   | A team shares a budget, works on it at each level, and the access ends with the share, the sharer's role and the record                                                                                                                                                       | ✅     |
| APP-TABLES-SHARE-REGRESSION-2 | On SQLite the share bounds hold under concurrent requests                                                                                                                                                                                                                     | ✅     |

### Planned parts of the same capability (DEC-1554)

- **Inheritance**: a child table declares `permissions.shareFrom: <relationship field>`, and a live share of a parent record reaches the child records linked to it, at its level, capped by the parent's sharer on each child.
- **Anyone with the link**: `permissions.shareLink` lets a person make a read-only link to one record (`/s/{token}`), with an optional password and an end date, served as a server-rendered page that loads nothing from elsewhere and is never indexed.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/overlays/drawer.ts` (sheet `share`); `src/domain/models/app/tables/permissions.ts` (`permissions.share`)
- **Wire contracts**: `src/domain/models/api/tables/shares.ts`
- **E2E Spec**: `specs/tables/permissions/record-sharing.spec.ts`
- **Decision**: DEC-1554 and its Amendment A1

### Implementation Notes

- A share is a row of the system table `record_shares`, never config: nothing here mutates the app's configuration over HTTP.
- The cap is read at each request: every door that honours a share asks, for that request, whether the sharer still holds the operation on that record.
- Inspiration: Google Sheets' Share dialog (people, groups, Viewer, Commenter, Editor, access expiration) and Notion's page sharing (Full access, Can edit, Can comment, Can view).
