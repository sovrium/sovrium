# Organisation Isolation: What an App May Declare

> **Feature Area**: Tables - Permissions (`sovrium validate`)
> **Schema**: `src/domain/models/app/auth/organizations.ts` (`auth.organizations.sharedTables`), judged by `src/domain/models/app/app-organization-table-validation.ts` and `src/domain/models/app/app-organization-code-validation.ts`
> **E2E Specs**: `specs/tables/permissions/organization-declarations.spec.ts`
> **Parent story**: [Organisation Isolation](./organization-isolation.md)
> **Decision**: DEC-2028, DEC-2040, DEC-2043
> **Status**: `[x]` Complete

---

## Overview

The engine keeps the records of each customer apart while the app runs. A few declarations would undo that by what they say: a customer table opened to everyone, a shared table linking to a customer's record, code of the author reading records in a run a customer started. `sovrium validate` refuses each of them before the app starts, naming the place, and accepts the same app without it.

The rule for shared and customer tables, with an example, is in the parent story. The criteria keep the ids they were given there and in [the door matrix](./organization-door-matrix.md).

---

## US-TABLES-PERMISSIONS-ORGANIZATION-DECLARATIONS: A Declaration That Would Open One Customer to Another Is Refused

**As a** developer whose app serves several customers,
**I want to** be told before the app starts when what I declared would show one customer the records of another,
**so that** I correct the configuration instead of finding out from a customer.

**Status**: `[x]` Complete

### Acceptance Criteria

> No server starts and no database is read, so each criterion runs once.

| Spec ID                                         | Criterion                                                                                                                                                                                                                                                                                                                            | Status |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TABLES-ORGANIZATION-ISOLATION-025           | `sovrium validate` refuses a shared table that customers both read and add to, by a permission or by a form, one that lets customers change, delete or comment, and one that does not say who reads it                                                                                                                               | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-026           | `sovrium validate` refuses a customer table opened to everyone, given a public view or a feed, fed by a form open to everyone, or read from an outside database, naming the table and the way out                                                                                                                                    | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-027           | `sovrium validate` refuses a link or a foreign key from a shared table to a customer table, and accepts the link the other way                                                                                                                                                                                                       | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-028           | `sovrium validate` refuses a code step using `context.actions` in an automation a customer starts, through a loop or a reusable action too, and accepts the same step computing on `inputData` and the same code in an automation with `organizations: all`                                                                          | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-030           | `sovrium validate` refuses an agent holding `code.runTypescript`, a scheduled agent holding a customer table, a database function customers may call and a database trigger on a customer table                                                                                                                                      | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-031           | `sovrium validate` refuses a customer table declaring a field named `organization`, the name each record already carries its own under for staff and in automations                                                                                                                                                                  | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-047           | `sovrium validate` accepts an app whose page, or an automation its people start, names a fixed file of a private bucket, and warns once for each place that only staff will read it, naming the bucket and the ways to open it; it says nothing of a public bucket, of an automation of every organisation or of an app serving none | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-056           | `sovrium validate` warns of no fixed file of a private bucket shown in a component only administrators see, itself or through what it stands in, and still warns when the roles it is limited to include another                                                                                                                     | ✅     |
| APP-TABLES-ORGANIZATION-DOOR-035                | A table declaring `legalKeep` with a required person field is refused, naming the table and the field, and accepted once the field may be empty                                                                                                                                                                                      | ✅     |
| APP-TABLES-ORGANIZATION-DECLARATIONS-REGRESSION | An app serving several customers is refused for each declaration that would open one to another, and accepted without it                                                                                                                                                                                                             | ✅     |

### Implementation References

- **The rule for shared and customer tables**: `src/domain/models/app/app-organization-table-validation.ts`
- **The rule for author code**: `src/domain/models/app/app-organization-code-validation.ts`
- **E2E Spec**: `specs/tables/permissions/organization-declarations.spec.ts`
