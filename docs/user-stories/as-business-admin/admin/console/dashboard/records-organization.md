# Console: Whose Record It Is

> **Feature Area**: Admin Dashboard - the records of customer tables (`/_admin/records/{table}` and `/_admin/records/{table}/{id}`)
> **Schema**: wire contract `src/domain/models/api/auth/organization-surfaces/staff-organizations.ts` (`recordOrganizationNamesSchema`)
> **API Routes**: `GET /api/tables/:tableId/records`, `GET /api/tables/:tableId/records/:recordId`
> **E2E Specs**: `specs/admin/console/dashboard/records-organization.spec.ts`
> **Decision**: DEC-2065 (point 24)
> **Status**: `[x]` Complete

---

## Overview

An operator reads the records of every customer in one list. Every list and every record of a customer table says whose it is, so she never takes two customers' records for each other.

---

## US-ADMIN-CONSOLE-DASHBOARD-RECORDS-ORGANIZATION: The operator sees whose each record is

**As a** person who runs an app for several customers,
**I want to** read the customer on every record and keep to one when I choose,
**so that** I never take the record of one for another's.

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                                                                                                                                                      | Status |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-RECORDS-ORGANIZATION-001        | The list of a customer table has a column "Organisation" with the name of each record's own, and two records alike in two organisations are told apart by it                                                                                                   | ✅     |
| ADMIN-DASHBOARD-RECORDS-ORGANIZATION-002        | Filtering on one organisation shows its records only, with their true number; the address of the page keeps it, and "All organisations" shows them all                                                                                                         | ✅     |
| ADMIN-DASHBOARD-RECORDS-ORGANIZATION-003        | The filter finds an organisation by a part of its name in an app of hundreds, without listing them all in the page                                                                                                                                             | ✅     |
| ADMIN-DASHBOARD-RECORDS-ORGANIZATION-004        | The page of a record shows the organisation beside its title and says that its people change it in the app; it offers no edit, no deletion and no field to type in                                                                                             | ✅     |
| ADMIN-DASHBOARD-RECORDS-ORGANIZATION-005        | The records kept by law of an erased organisation read "Name erased" and are found by that filter                                                                                                                                                              | ✅     |
| ADMIN-DASHBOARD-RECORDS-ORGANIZATION-006        | A renamed organisation reads its new name on every one of its records at the next page                                                                                                                                                                         | ✅     |
| ADMIN-DASHBOARD-RECORDS-ORGANIZATION-007        | The list and the record of a shared table have no such column, filter nor name                                                                                                                                                                                 | ✅     |
| ADMIN-DASHBOARD-RECORDS-ORGANIZATION-008        | An administrator who works in one organisation still reads every organisation's records in the console, each named                                                                                                                                             | ✅     |
| ADMIN-DASHBOARD-RECORDS-ORGANIZATION-009        | The records API gives staff the names beside the records, one per organisation of the answer, and keeps a list, the deleted records' too, to one organisation or to the erased ones; a member gets neither id nor name, and naming one changes nothing for her | ✅     |
| ADMIN-DASHBOARD-RECORDS-ORGANIZATION-010        | A file exported from the list carries the name of the organisation on each line                                                                                                                                                                                | ✅     |
| ADMIN-DASHBOARD-RECORDS-ORGANIZATION-011        | An app without organisations has the list, the record and the answers it had                                                                                                                                                                                   | ✅     |
| ADMIN-DASHBOARD-RECORDS-ORGANIZATION-012        | Naming the organisations of a page costs one statement whatever the number of records, on SQLite and on PostgreSQL                                                                                                                                             | ✅     |
| ADMIN-DASHBOARD-RECORDS-ORGANIZATION-013        | In French the column, the filter and the line are French                                                                                                                                                                                                       | ✅     |
| ADMIN-DASHBOARD-RECORDS-ORGANIZATION-014        | `GET /api/tables/{table}/trash` gives staff the same names beside the deleted records as `?deleted=true` on the list, and a member neither id nor name                                                                                                         | ✅     |
| ADMIN-DASHBOARD-RECORDS-ORGANIZATION-REGRESSION | An operator reads two records alike, tells them apart, keeps to one customer, opens its record and finds nothing to change                                                                                                                                     | ✅     |

### What staff ask for, and get

- **The list keeps to one organisation** with `organization=<id>` on the records API and in the address of the page, and to the records of every erased organisation with `organization=erased`. The export takes the same two. It is read for staff only: from anybody else, either value is ignored, as a parameter the API does not know.
- **The exported file** has the name in the column `organization`, in place of the id. The cell is empty once the organisation is erased.

### What may not grow

The list of a shared table, and every list of an app without organisations: neither its statements nor its bytes.

### Implementation References

- **Config of the page**: the table and record pages of `src/admin/config/pages/data/`
- **The id staff already read**: `src/application/use-cases/tables/field-projection.ts`
