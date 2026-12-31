# Organisation Isolation: People and Their Accounts

> **Feature Area**: Tables - Permissions (server-side)
> **Schema**: `src/domain/models/app/auth/organizations.ts` (`auth.organizations`). No new option: this story asks the rule of its parent of the people named on a record, and of their accounts
> **E2E Specs**: `specs/tables/permissions/organization-people.spec.ts`
> **Door registry**: `specs/tables/permissions/organization-doors.ts`
> **Parent story**: [Organisation Isolation](./organization-isolation.md)
> **Decision**: DEC-2028, DEC-2040
> **Status**: `[x]` Complete

---

## Overview

A record belongs to an organisation, and it also names people: who filed it, who follows it, who booked it. Those people do not stay still. One belongs to two customers, one leaves, one is staff, one asks for her account to be erased.

Two rules meet here. A customer is offered, and may name, the people of her own organisation alone. And a person who goes takes with her what is hers, while the record, its files and the time it holds stay with the customer it was filed for.

The criteria keep the ids they were given in the parent story and in [the door matrix](./organization-door-matrix.md).

---

## US-TABLES-PERMISSIONS-ORGANIZATION-PEOPLE: People Come and Go, and the Records Stay With Their Organisation

**As a** developer whose app serves several customers,
**I want to** let people join, leave and be erased without touching what their organisation keeps,
**so that** a customer never loses a record because a person left, and never learns who works for another.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                       | Status |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-ORGANIZATION-DOOR-013          | A person is offered the people of the organisation she works in only, in a person field, a question of a form and a mention, and staff are offered everybody                                                                    | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-014          | A person of another organisation is refused in a person field exactly as an account nobody has, and nothing is written; a colleague is accepted                                                                                 | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-015          | The export of her own data holds the records she wrote in the organisations she belongs to now, never those of one she left or that closed, and staff’s export of her holds them all                                            | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-016          | When a person’s account is erased, the records she filed stay in the organisation with their files, and nothing on them says who she was                                                                                        | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-017          | A record kept by law stays for staff until its date when the account of the person who filed it is erased, and no longer names her                                                                                              | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-036          | The files listed in the export of her own data are those no record names and those of the records of the organisations she belongs to now, never one a record she left names, and staff’s export of her lists them all          | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-037          | An image shown in the text of a record still opens for its organisation when the account of the person who sent it is erased, and a file of hers that no record shows is gone                                                   | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-038          | A person who left the organisation stays on the record that names her when a change, a batch or an upsert sends her back with another value, is refused on any other record as an account nobody has, and is left out of a copy | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-039          | A customer naming staff on a record of her organisation is refused exactly as for an account nobody has, and one already named there is shown to her and stays when she changes the record                                      | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-040          | A visit a person booked stays in her organisation, its time still taken, when her account is erased, and her private link to it answers 404                                                                                     | ✅     |
| APP-TABLES-ORGANIZATION-PEOPLE-REGRESSION | The people of two customers of a print shop are named, leave, export their data and are erased, and the records of each customer stay whole                                                                                     | ✅     |

### Implementation References

- **What the erasure of an account reaches**: `src/infrastructure/database/account-purge-webhooks.ts` and its neighbours
- **E2E Spec**: `specs/tables/permissions/organization-people.spec.ts`
