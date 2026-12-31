# Organisation Isolation: The Key of One Organisation

> **Feature Area**: Tables - Permissions (server-side)
> **Schema**: `src/domain/models/app/auth/organizations.ts` (`auth.organizations`). No new option: this story asks the rule of its parent of a program holding a key
> **E2E Specs**: `specs/tables/permissions/organization-key.spec.ts`
> **Door registry**: `specs/tables/permissions/organization-doors.ts`
> **Parent story**: [Organisation Isolation](./organization-isolation.md)
> **Decision**: DEC-2028, DEC-2040, DEC-2096
> **Status**: `[x]` Complete

---

## Overview

Staff read every organisation, and so does a key made by one of them. A key may also name one organisation: a program working for one customer is given that one, and reads the records of no other.

The records are the easy half. The console also holds lists, figures and people, and an assistant connected with the key is offered tools over them. What belongs to one organisation is answered for that one. What cannot be told apart is answered **404**, and the assistant is not offered it. An administrator signed in, and an older key naming no organisation, still read all of it.

The criteria keep the ids they were given in the parent story and in [the door matrix](./organization-door-matrix.md).

---

## US-TABLES-PERMISSIONS-ORGANIZATION-KEY: A Key Naming One Organisation Reads That One Alone

**As a** developer whose app serves several customers,
**I want to** give a program the key of one customer,
**so that** it can work for that customer and learn nothing of the others, not even how many they are.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                                                                                                             | Status |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-ORGANIZATION-DOOR-019       | A key naming one organisation gets nothing of another from the lists of the console: the answers of a form, the search and the conversations with an assistant, which an administrator signed in reads for both                                                                       | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-020       | A key naming one organisation gets nothing of another from the lists of the engine’s own tables an assistant reads, and an older key naming none, kept from before the app served several, reads both                                                                                 | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-030       | A key naming one organisation is refused with 404 the audit log, the list of accounts and every raw table that carries no organisation, which an administrator signed in, and an older key naming none, read                                                                          | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-044       | A key naming one organisation is refused with 404 what tells who or how many use the app (the overview of accounts, the invitations, the roles, the groups, the graph of who may do what), its list of customers holds that one alone, and the overview counts the people of that one | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-045       | An assistant connected with a key naming one organisation is not offered the tools that key would be refused, and is offered every other one                                                                                                                                          | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-046       | For a key naming one organisation, the number and the size of the stored files are those of that organisation, in the overview, on a bucket, in the storage overview and in what was sent day by day; signed in, staff read every file                                                | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-047       | For a key naming one organisation, what waits for attention counts the banned accounts of its people and the invitations into it, and nothing the app or another organisation is waiting for                                                                                          | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-048       | For a key naming one organisation, the records kept, deleted and written in each table are those of that organisation, and the runs that leave no trace are not counted, since nothing says whose they were                                                                           | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-049       | A key naming one organisation finds on a connection the people of that organisation who connected their account, and gets 404 for how much room the app takes                                                                                                                         | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-050       | The list of who joined an outside service, on the address a program asks, gives a key naming one organisation the people of that organisation, and an administrator signed in everybody                                                                                               | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-051       | A key naming one organisation gets 404 when it asks the assistants to learn every record again, which an administrator signed in does                                                                                                                                                 | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-052       | A key naming one organisation gets 404 for the copy of its owner's data, whether she belongs to several or to that one alone; signed in, and with an older key naming none, she gets what she did in every one                                                                        | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-053       | A key naming one organisation gets 404 for the list of the programs its owner connected, for a change of what one may do and for an end put to one, and none of them changes; signed in, and with an older key naming none, she lists them all                                        | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-054       | On the consent screen and the page of connected programs any key is a visitor, and is sent to sign in; signed in, a person reads her organisations there                                                                                                                              | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-056       | A key naming one organisation is told nothing of the engine's releases, neither a newer version nor a security advisory, by what waits for attention, by the facts of the instance, or by an assistant connected with it; signed in, an administrator reads them                      | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-052  | A key naming one organisation finds its signing requests in the list of the console, however many another organisation has sent since                                                                                                                                                 | ✅     |
| APP-TABLES-ORGANIZATION-KEY-REGRESSION | A program holding the key of one customer of a print shop asks the console for everything, and finds that customer alone                                                                                                                                                              | ✅     |

### Implementation References

- **What a key may name**: `src/domain/models/app/auth/organization-reach-service.ts`
- **E2E Spec**: `specs/tables/permissions/organization-key.spec.ts`
