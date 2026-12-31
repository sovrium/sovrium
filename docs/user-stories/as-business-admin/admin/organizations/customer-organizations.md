# US-ADMIN-ORGANIZATIONS-CUSTOMER-ORGANIZATIONS: Staff read and end one customer organisation

> **Feature Area**: Admin Dashboard API - Customer Organisations
> **Schema**: wire contracts `src/domain/models/api/auth/organization-surfaces/staff-organizations.ts`
> **API Routes**: `GET /api/admin/organizations/{id}`, `GET /api/admin/organizations/{id}/members`, `POST /api/admin/organizations/{id}/close`, `POST /api/admin/organizations/{id}/erase`
> **E2E Specs**: `specs/admin/organizations/customer-organizations.spec.ts`
> **Decision**: DEC-2065 (points 21 to 24)
> **Status**: `[x]` Complete

---

## Overview

Staff list the customers of an app (`API-AUTH-TENANT-ORGANIZATIONS-014`) and read their records. These routes let the console read where one stands and who belongs to it, close it and erase it, beside the command line and an automation.

What closing and erasing do is [Organisation Lifecycle](../../../as-developer/account/organization-lifecycle.md). This is a third way to ask for the same act. The page is [the console's](../console/dashboard/customer-organizations.md).

### Who may ask

| The act               | Staff signed in | Read-only staff | An API key or a connected program | Anybody else |
| --------------------- | --------------- | --------------- | --------------------------------- | ------------ |
| Read the list         | Yes             | Yes             | What the list answers it          | 404          |
| Read where one stands | Yes             | Yes             | What the list answers it          | 404          |
| Read its people       | Yes             | Yes             | 404                               | 404          |
| Close it, erase it    | Yes             | 404             | 404                               | 404          |

Staff is an account whose app role is an administrator's, standing as DEC-2040 has it (points 126, 132 and 133): in an app that asks its administrators for a passkey, one signed in with a password does not stand as staff over an organisation.

Read-only staff are whoever the console admits without letting her change anything. These three reads are all they get over every customer, and only signed in: a key reaches what it reaches elsewhere, and the records, the runs and the files customers keep apart are closed to them. Where the app asks its administrators for a passkey, it asks them too: the console and these routes answer 404 to a session opened with a password.

"What the list answers it": a key that names an organisation reads that one by `GET /api/admin/organizations/{id}`, and gets 404 for any other. An administrator's key that names none reads each one the list gives it.

What a route refuses a key, the console page does not draw for it. Asked for with a key, the page of one organisation keeps its facts and has neither the section of its people nor the one that ends it, and the list has no "Open an organisation": opening one answers a key 404 too. That holds for a key naming an organisation and for one naming none.

---

## US-ADMIN-ORGANIZATIONS-CUSTOMER-ORGANIZATIONS: The operator ends a customer without a terminal

**As a** person who runs an app for several customers,
**I want to** read one of them, close it and erase it where I read the rest of my app,
**so that** a departure needs neither a server nor a developer.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                                                                                                                            | Status |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-ORGANIZATIONS-001        | An administrator reads one organisation: its name, its state, its people counted, its owners, its dates and the record describing it with the title the record has in its lists                                                                                                                                                                      | ✅     |
| ADMIN-ORGANIZATIONS-002        | An erased one is read with no name, no people and no record; an unknown id, and an app without `auth.organizations`, answer 404                                                                                                                                                                                                                      | ✅     |
| ADMIN-ORGANIZATIONS-003        | She reads the people of an organisation she does not belong to, a page at a time with the true total, and none of another. Each comes with what to call her (her address when the account has no name) and whether staff may make her its owner: only in an open organisation nobody owns. The people of an organisation read neither of one another | ✅     |
| ADMIN-ORGANIZATIONS-004        | A member, an owner of the organisation, a visitor and a guest each get 404 on the four routes, and nothing changes                                                                                                                                                                                                                                   | ✅     |
| ADMIN-ORGANIZATIONS-005        | She closes one by its name: its people lose access at once, the date is recorded, and the audit log names the organisation and who closed it                                                                                                                                                                                                         | ✅     |
| ADMIN-ORGANIZATIONS-006        | Another name is refused with 400, in the language the administrator reads, and the organisation stays open; closing one already closed answers its first date and writes no second line                                                                                                                                                              | ✅     |
| ADMIN-ORGANIZATIONS-007        | Erasing an open one is refused with 409 and the word `open`, and nothing of it is touched                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-ORGANIZATIONS-008        | Erasing a closed one by its name deletes its records, its files and its people's places, answers that it is erased, and writes one line in the audit log; asked again, it answers the same                                                                                                                                                           | ✅     |
| ADMIN-ORGANIZATIONS-009        | An erasure is refused with `linked` when records of others are linked to its own by a link their table requires, and with `store-out-of-reach` when the settings in force do not reach a store of its files; each names what holds it, in the language the administrator reads, and nothing is deleted                                               | ✅     |
| ADMIN-ORGANIZATIONS-010        | When some files could not be deleted, or a server is still storing or replacing one, the answer is 409 with `files-left` and their number, and asking again finishes it                                                                                                                                                                              | ✅     |
| ADMIN-ORGANIZATIONS-011        | An administrator's API key and her connected assistant get 404 on the people, the closing and the erasing, and nothing changes. The console pages, asked for with a key, draw what the key reads and nothing it is refused: no people, neither act, and no way to open an organisation. Signed in, she finds all of it there, before and after       | ✅     |
| ADMIN-ORGANIZATIONS-012        | Where administrators need a passkey, a closing and an erasing from a session whose passkey was used more than five minutes ago answer 403 with `passkey-needed`, the sentence in the language she reads, and change nothing; once it is used again they go through, for five minutes                                                                 | ✅     |
| ADMIN-ORGANIZATIONS-013        | Where they need none, the name is enough                                                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-ORGANIZATIONS-014        | Read-only staff (`admin-viewer`, and `operator`, its older name) read the list, one organisation and its people as an administrator does, but the record describing each only where its table is open to them, and get 404 on closing and erasing                                                                                                    | ✅     |
| ADMIN-ORGANIZATIONS-015        | Opening one for an address that has no account is refused with 400 and the word `no-account`, and nothing is opened                                                                                                                                                                                                                                  | ✅     |
| ADMIN-ORGANIZATIONS-016        | Two closings at the same moment record one date and one line, on SQLite and on PostgreSQL                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-ORGANIZATIONS-017        | The description of the API lists the four routes with every answer and every word                                                                                                                                                                                                                                                                    | ✅     |
| ADMIN-ORGANIZATIONS-018        | An organisation staff open for somebody is answered with 201 and is there once, with its record and its line in the audit log, even when putting her to work in it failed: she then chooses it as anybody does, and the failure is logged with its cause                                                                                             | ✅     |
| ADMIN-ORGANIZATIONS-REGRESSION | An administrator reads a customer and its people, fails to erase it while it is open, closes it, confirms with her passkey, erases it, and reads the two lines in the audit log                                                                                                                                                                      | ✅     |

### What the title of the record tells

Which customers there are is no secret to staff; what a table holds stays that table's to say. So `record` and `recordId` are null, on one organisation and in the list, for whoever may not read the table at all, as for an organisation nothing describes. Where she may read it, `record.title` follows the rules on fields: a field she may not read never makes it.

Neither follows a rule on the rows of that table. An administrator reads every row whatever the rule. Read-only staff who read the table, but whom such a rule keeps from the record, still read its title and its id here: they read the name, the owners and the people of the same customer, which no rule on rows holds. The record itself answers them 404.

### What the engine does not judge

`PATCH /api/organizations/{id}/members/{memberId}` lets staff change a role whether or not the organisation has an owner, and also once it is closed, where it gives access to nothing. `mayBecomeOwner` says where the console offers it. It is not a permission.

### Records and whose they are

`GET /api/tables/{table}/records` and the read of one record tell staff the id of the organisation of each record of a customer table (`APP-TABLES-ORGANIZATION-ISOLATION-021`). They add its name, in `organizations` beside the records (`recordOrganizationNamesSchema`), and a filter on one organisation. The criteria are with [the page that shows them](../console/dashboard/records-organization.md).

### Implementation References

- **Staff standing**: `src/application/use-cases/auth/organization-standing.ts`
- **The list**: `src/presentation/api/admin/customer-organizations-routes.ts`
- **Closing and erasing**: the use-cases `sovrium organizations close` and `erase` call, never a second one
