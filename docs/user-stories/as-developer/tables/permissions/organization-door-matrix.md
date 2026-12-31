# Organisation Isolation: The Door Matrix

> **Feature Area**: Tables - Permissions (server-side)
> **Schema**: `src/domain/models/app/auth/organizations.ts` (`auth.organizations`). No new option: this story asks the rule of its parent at the doors it does not name
> **E2E Specs**: `specs/tables/permissions/organization-door-matrix.spec.ts`
> **Door registry**: `specs/tables/permissions/organization-doors.ts`
> **Parent story**: [Organisation Isolation](./organization-isolation.md)
> **Decision**: DEC-2028, DEC-2040, DEC-2096
> **Status**: `[x]` Complete

---

## Overview

The parent story asks the wide doors onto a customer's records: a list, a write, a search, a file, a page. A page also opens narrower ones beside them. It prints a list, sends several reads together, copies a record, starts one from a template, colours a cell, presses a button, proposes a value or translates a text.

The question is the same at each. A record of another organisation answers exactly as an id no record holds, the same status and the same body, nothing of it is written, and the person's own record answers at the same door.

One app serves them all: a print shop whose two customers file jobs, proofs, briefs, invoices and contracts, with an assistant and two languages.

Some of what an app keeps follows a conversation, a form or an operator rather than a record: what an assistant was asked, the places of a form, the figures of the console. The criteria from -018 say what each owes to the organisation (DEC-2040). [The people named on a record](./organization-people.md) and [the key of one organisation](./organization-key.md) have stories of their own.

---

## US-TABLES-PERMISSIONS-ORGANIZATION-DOOR-MATRIX: Every Narrower Door Keeps To One Organisation

**As a** developer whose app serves several customers,
**I want to** know that every button and every small read of a page stays with one customer's records,
**so that** I never have to check which feature forgot the rule.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                  | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TABLES-ORGANIZATION-DOOR-001        | A list opened to be printed holds the records of her organisation only, and staff's holds both                                                                                                                                             | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-002        | Several reads sent in one request answer each as they would alone: the other organisation's record as a missing one, a list and a count over hers only                                                                                     | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-003        | The previews of the links in a record, and their pictures, answer as missing for a record of the other organisation                                                                                                                        | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-004        | Duplicating a record of the other organisation answers as missing and copies nothing, and the copy of her own belongs to her organisation                                                                                                  | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-005        | A record started from a template belongs to her organisation with every record it brings, and a repeating template creates its record once in each organisation, even when its minute comes twice                                          | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-006        | A cell is coloured on her own record only: a colour on one of the other organisation is not kept, alone or in a batch, and answers as for a missing record                                                                                 | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-007        | A proposal is asked for and dismissed on her own records only: on one of the other organisation both answer as missing, and the proposal waiting there still waits                                                                         | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-008        | A selection filled in or deleted at once changes her records only: one naming the other organisation's answers as one naming a missing record                                                                                              | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-009        | A button pressed on the other organisation's record answers as missing and starts nothing                                                                                                                                                  | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-010        | A value the other organisation holds is free in hers, and one that a rule keeps unique across all is refused by naming the field, never the record or its organisation                                                                     | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-011        | A translation started on the other organisation's record sends none of its text, writes nothing on it and remembers nothing of it                                                                                                          | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-012        | A value an assistant computed, and whether it is still being computed, are read with the records of her organisation only                                                                                                                  | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-018        | What an assistant was asked to do for an organisation is erased with that organisation, and what it did for the other one stays                                                                                                            | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-021        | An automation putting an app back to its seed is refused when a table of the app belongs to customers, and accepted when none does                                                                                                         | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-022        | The people, invitations, keys and export of an organisation answer its owner, and answer the owner of another as an organisation that does not exist; so do removing a person of it, revoking one of its keys and closing it               | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-023        | A form counts its places, the units of an option and one answer per account in each organisation, and offers a person of two the draft and the earlier answers of the one she works in only                                                | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-024        | The private link to change an answer, or to read the result of a quiz, opens for the person who holds it and for staff, and answers a person working in another organisation as a link that never existed                                  | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-025        | The feed of a page over the records of customers lists none of them, whoever asks, while the feed of a page over a shared table lists its records                                                                                          | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-026        | The live connections a page opens, one for its table and one for the whole page, carry the changes of her organisation and none of the other’s                                                                                             | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-027        | A search by meaning finds the records of her organisation only, and staff find those of both                                                                                                                                               | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-028        | A conversation with an assistant and a file given to it are those of the organisation she had it in: working in her other one she is answered as for a conversation nobody had                                                             | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-029        | The figures of the console, the list of stored files and the search for a mistyped word answer a member nothing of another organisation, and staff everything                                                                              | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-031        | A booking takes its time from its own organisation only: the time is gone for her colleagues, and still free for the people of another, who may book it too                                                                                | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-032        | The time of a timed form runs apart in each organisation: a person of two starts her full time in the second, and finds the first still running                                                                                            | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-033        | The activity of a table under a row rule shows a person of two organisations what the rule allows her in the one she works in, and nothing she wrote in the other                                                                          | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-034        | The answered steps of a form of several steps stay in the organisation she answered them in: the other offers her none, and the first still holds them                                                                                     | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-041        | While one organisation waits for the approval of a whole table, its people alone are refused changes to it with 409; the other still files records there, and may ask for the approval of its own                                          | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-042        | Runs past the number an automation takes at once are counted, held and released in each organisation: a burst in one holds no run of the other, and an answer given in one settles its own runs only                                       | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-043        | The approvals asked about a record of a shared table are listed to the people of the organisation that asked and to staff, and another organisation reading the same record finds none                                                     | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-055        | A person who sends the same answer to a form, or the same press on a page, again under one key gets the first answer again in the same organisation; sent from the other one she works in, it is filed there and gets an answer of its own | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-REGRESSION | Two customers of a print shop work a day in the same app and meet at no door                                                                                                                                                               | ✅     |

### Implementation References

- **The boundary each door reads through**: `src/infrastructure/database/table-queries/statement/tenant-relation.ts`
- **Every door, with the criterion that asks it**: `specs/tables/permissions/organization-doors.ts`
- **The people named on a record, and their accounts**: `organization-people.md`
- **What a key naming one organisation reads**: `organization-key.md`
- **E2E Spec**: `specs/tables/permissions/organization-door-matrix.spec.ts`
