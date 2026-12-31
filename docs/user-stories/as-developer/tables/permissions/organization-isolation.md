# Organisation Isolation

> **Feature Area**: Tables - Permissions (server-side)
> **Schema**: `src/domain/models/app/auth/organizations.ts` (`auth.organizations.sharedTables`), judged by `src/domain/models/app/app-organization-table-validation.ts` and `src/domain/models/app/app-organization-code-validation.ts`
> **E2E Specs**: `specs/tables/permissions/organization-isolation.spec.ts`
> **Door registry**: `specs/tables/permissions/organization-doors.ts`, read by the organisation door census
> **Decision**: DEC-2028, DEC-2040, DEC-2096
> **Status**: `[x]` Complete

---

## Overview

In an app declaring `auth.organizations`, every table is a **customer table** unless `sharedTables` lists it. A record of a customer table belongs to one organisation, set by the engine when it is created and never changed. Every door onto a record (list, search, count, export, file, comment, live update, AI tool, page) serves the records of the organisation the caller works in, and only those.

A record of another organisation answers exactly as a record that does not exist: **404**, same status and same body. It is never counted, suggested, exported or named in a message.

The app's own rules still apply inside the organisation. A role, a row rule, a group or a `user_access` grant narrows or opens what a person sees among her organisation's records, and none of them ever reaches another organisation.

### The callers

| Caller                                    | Reads                  | Writes                            |
| ----------------------------------------- | ---------------------- | --------------------------------- |
| A person, a key, a run they start         | One organisation       | The same one                      |
| Staff                                     | Every organisation     | None: a declared job or a command |
| An automation with `organizations: all`   | Every organisation     | The one each step names           |
| A visitor, or a person of no organisation | Nothing: empty, or 404 | None                              |

An administrator who also belongs to an organisation works in that one on the app's pages and API, like anyone of it, and reads every organisation in the console. One who belongs to none reads every organisation in both. This is what a person signed in reads: a key or a connected client naming an organisation is held to that one, whoever holds it and wherever it asks from (DEC-2040).

### Shared tables: one way only

A shared table holds records common to every organisation. It goes **one way**:

- **Staff write, customers read**: a price list, the plans, a public status page.
- **Customers and visitors add, only staff read**: a contact form, a withdrawal request sent without an account.

Never both, since one customer would then read what another wrote. Only staff and automations with `organizations: all` change, delete or comment on a record of a shared table, whichever way it goes. The table's own `permissions` and the forms filing into it say which way: there is no key for it, and `sovrium validate` refuses a table going both ways.

```yaml
name: customer-portal

auth:
  strategies:
    - type: emailAndPassword
  organizations:
    sharedTables: [plans, withdrawal_requests]

tables:
  - name: plans
    fields:
      - { id: 1, name: label, type: single-line-text }
    permissions:
      read: all
      create: [admin]
      update: [admin]
  - name: withdrawal_requests
    fields:
      - { id: 1, name: contract_number, type: single-line-text }
      - { id: 2, name: email, type: email }
    permissions:
      read: [admin]
```

### Author code

The engine limits a statement it writes itself. It cannot read the author's own code, so:

| Written by the author                                                          | In a run of one organisation                          | In an automation with `organizations: all` |
| ------------------------------------------------------------------------------ | ----------------------------------------------------- | ------------------------------------------ |
| A code step computing on its `inputData`                                       | Allowed                                               | Allowed                                    |
| A code step using `context.actions`                                            | Refused by `sovrium validate`, and absent at run time | Allowed                                    |
| An agent holding the tool `code.runTypescript`                                 | Refused                                               | Not applicable                             |
| A database function customers may call, a database trigger on a customer table | Refused                                               | Not applicable                             |

An act a customer starts may therefore run code: the record steps around it read and write, and pass their results in `inputData`. When code must reach records itself, the act adds a record, and an automation with `organizations: all` starts on that record.

---

## US-TABLES-PERMISSIONS-ORGANIZATION-ISOLATION: A record of another organisation is a missing record on every door

**As a** developer whose app serves several customers,
**I want to** count on every door onto my tables to serve the records of one organisation only,
**so that** no customer learns anything of another one, whichever route, page, file or connected program is used.

### Acceptance Criteria

> Each criterion runs with two organisations on SQLite and PostgreSQL. "Missing" means the same status and body as for an id no record holds.

| Spec ID                                      | Criterion                                                                                                                                                                                                                                                             | Status |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-ORGANIZATION-ISOLATION-001        | A member's record list, its search, its filters and its total hold her organisation's records only, and staff's list holds both organisations'                                                                                                                        | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-002        | A read, an update and a delete of the other organisation's record answer as missing and change nothing, while the same acts on her own record succeed                                                                                                                 | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-003        | A record a person or a key creates belongs to the organisation she works in, and a body naming an organisation is refused with 400 and creates nothing                                                                                                                | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-004        | A batch update, a batch delete, an upsert, a restore and an import each naming a record or a key value of the other organisation answer as for a missing one and leave it untouched, while her own records are changed                                                | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-005        | A count, a sum, a grouped view, a saved view, a chart and a read model each compute on her organisation's records only, and staff's compute on all                                                                                                                    | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-006        | Linking a record to one of the other organisation, by the API, a form or an import, is refused as a missing record (a row of a file, where the id is a text, lands without the link), and a link picker never proposes it, while a record of her own is linked        | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-007        | A lookup, a rollup, a formula and a count over linked records never include a record of another organisation, a stored value included                                                                                                                                 | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-008        | The history, the comments, the read marks, the presence and the sheet operations of the other organisation's record answer as missing, a write to each lands nowhere, and her own record answers                                                                      | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-009        | The trash, the activity feed, the notifications, the recent items and the favourites hold nothing of the other organisation                                                                                                                                           | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-010        | A CSV and an XLSX export hold her organisation's records only, and staff's export holds both                                                                                                                                                                          | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-011        | A file attached to the other organisation's record, its thumbnail, its signed address request and the bucket list answer as missing, while her own file downloads                                                                                                     | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-012        | The global search and its suggestions return nothing of the other organisation, for a word only its records hold, while staff find it                                                                                                                                 | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-013        | A record created, changed or deleted in one organisation reaches the open pages of its people and staff, and no message of any kind reaches the other organisation's                                                                                                  | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-014        | A page, a detail page, a component and a form drawn on the server with the other organisation's record answer 404 or draw nothing of it, and an answer kept for one organisation is never served to the other, the person switching between them included             | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-015        | The MCP tools and an AI agent read, count and change her organisation's records only, for a person, a key and a connected client, and what an agent remembers in one organisation is not recalled in the other                                                        | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-016        | A link to a file, a record share and a calendar feed made in one organisation open its records only, and naming the other's record when making one answers as missing                                                                                                 | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-017        | An approval, a signature request and a form submission of one organisation are listed to, and decided by, its people only                                                                                                                                             | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-018        | A webhook sent on a record event carries the record's organisation, and a run a person or a key starts keeps her organisation through its retries, its waits and the automations it calls                                                                             | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-019        | A run's stored state, its digest and its deduplicated start under one key are separate in each organisation                                                                                                                                                           | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-020        | A row rule, a group and a `user_access` grant open records inside the person's organisation, and none opens one of another, the same record id included                                                                                                               | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-029        | A code step in a run of one organisation finds no `actions` in its context, however its code asks for it, while its computed value is used by the next step                                                                                                           | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-033        | A call an assistant holds for approval, and its line in the feed of assistants, are listed to the people of the organisation it was asked in and to staff; another organisation gets 404, and once approved the call runs where it was asked, as the person who asked | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-045        | Restoring a record whose unique value a newer one of the organisation took answers 409 naming the field and not the value, and succeeds once that value is free there, though another organisation uses it                                                            | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-REGRESSION | Two organisations fill the same tables, and each door is asked by a member of each, a person of both, a visitor and staff                                                                                                                                             | ✅     |

Links, mail, people and an assistant's memory keep to the same rule (DEC-2040, DEC-2043).

| Spec ID                               | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Status |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-ORGANIZATION-ISOLATION-034 | A link with no `selection` to a record of the other organisation, sent by a create, a change, a batch, an upsert or an import, is refused as an unknown id and stores nothing, one-to-one links included, while a link to her own record and to one of a shared table are stored. In a file, where a cell is a text, the row lands without the link, at the check as at the import, with the words it has for an id no record holds, and no record is added | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-035 | A field a `foreignKeys` entry declares takes a key of her own organisation's records only; one of the other organisation is refused as a key no record holds                                                                                                                                                                                                                                                                                                | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-036 | A record step linking to a record of another organisation fails and stores nothing, in the run of a customer and in a job of `organizations: all` naming the organisation it writes for, while a link inside that organisation is stored                                                                                                                                                                                                                    | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-037 | On a page naming no record, a person sees who else is there from her organisation only, staff see everybody, and no customer is told that staff are there                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-038 | A notification step run in one organisation, or whose source is a record of it, reaches the people of that organisation and staff: a person of the other one named beside them gets nothing in her list and no mail, and is not counted                                                                                                                                                                                                                     | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-039 | The mail asking for an approval goes to the people of the run's organisation who hold the role or are listed, and to staff who do, and to nobody of the other organisation                                                                                                                                                                                                                                                                                  | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-040 | The people a comment hands to an automation, by id and by address, are those of its record's organisation: one of the other organisation named in the comment is not among them, nor one who took part and has left since                                                                                                                                                                                                                                   | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-041 | A person of the other organisation already named in a record keeps showing there by her name, a change to another field keeps her, naming her anew is refused as an unknown account, and none of it writes to her                                                                                                                                                                                                                                           | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-042 | A file staff uploaded, or a visitor joined to a shared table only staff read, answers as missing to every customer, is in none of their lists and cannot be attached to their records, while staff read it and a file of a shared record is read by whoever reads that record                                                                                                                                                                               | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-043 | The facts an assistant remembers are counted in each organisation: past the number the app states, a chat of a member or of staff removes the oldest of its own and none kept for another organisation or for nobody                                                                                                                                                                                                                                        | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-044 | A question an assistant asked in one organisation answers as an unknown one from the other, and is answered once she works there again                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-057 | Once an organisation is erased, the calls an assistant held for it, waiting or answered, and their lines in the feed are read by nobody, staff included, without the server being started again; those of another organisation stay                                                                                                                                                                                                                         | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/auth/organizations.ts`, `src/domain/models/app/auth/organizations-service.ts` (`belongsToOrganizations`, `admitsCustomers`, `customersRead`)
- **The rule for shared and customer tables**: `src/domain/models/app/app-organization-table-validation.ts`
- **The rule for author code**: `src/domain/models/app/app-organization-code-validation.ts`
- **The narrower doors**: `organization-door-matrix.md`
- **Staff, visitors and shared tables**: `organization-staff.md`
- **What a key naming one organisation reads**: `organization-key.md`
- **What an app may declare**, refused by `sovrium validate`: `organization-declarations.md`
- **The sweep this one extends**: `row-level-door-matrix.md`, with its registry `specs/tables/permissions/row-level-doors.ts`
- **E2E Spec**: `specs/tables/permissions/organization-isolation.spec.ts`
