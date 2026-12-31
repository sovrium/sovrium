# Table API

> **Feature Area**: Tables — API Exposure & Endpoint Configuration
> **Schema**: `src/domain/models/app/tables/index.ts`
> **API Routes**: `GET /api/tables`, `GET /api/tables/:tableId`

---

## US-TABLES-TABLE-API: Tables API Exposure & Endpoint Configuration

**As a** developer,
**I want to** retrieve tables and their schemas via the API and control whether table endpoints are exposed,
**so that** I can integrate Sovrium tables into my applications, respect per-role permissions, and disable endpoints when no tables are configured.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                       | Status |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-LIST-001               | List endpoint returns 200 OK with array of tables                                                                                                                                                               | ✅     |
| API-TABLES-LIST-002               | List endpoint returns 200 OK with empty array when no tables                                                                                                                                                    | ✅     |
| API-TABLES-LIST-003               | List endpoint returns 401 when not authenticated                                                                                                                                                                | ✅     |
| API-TABLES-LIST-004               | List endpoint returns 200 with an empty list to a viewer whose records serve no table                                                                                                                           | ✅     |
| API-TABLES-LIST-005               | List endpoint only returns tables user has read permission for                                                                                                                                                  | ✅     |
| API-TABLES-LIST-006               | A table declaring no read permission is listed to exactly the callers its records endpoint serves, and to no other                                                                                              | ✅     |
| API-TABLES-LIST-008               | A table granted to a group is listed to the members of that group, and not to a member of another group                                                                                                         | ✅     |
| API-TABLES-LIST-009               | The list never names a table whose records refuse the caller, an override narrowing the inherited read included, and names a table whose read the caller holds through inheritance                              | ✅     |
| API-TABLES-LIST-010               | A viewer lists exactly the tables whose records she may read: a table open to every signed-in role or naming her role is listed, an admin-only table and a table declaring no read are not                      | ✅     |
| API-TABLES-GET-001                | Get-by-id endpoint returns 200 OK with full table configuration                                                                                                                                                 | ✅     |
| API-TABLES-GET-002                | Get-by-id endpoint returns 404 Not Found for non-existent table                                                                                                                                                 | ✅     |
| API-TABLES-GET-003                | Get-by-id endpoint returns 401 when not authenticated                                                                                                                                                           | ✅     |
| API-TABLES-GET-004                | Get-by-id endpoint returns 404 when user lacks read permission for table (S1 anti-enumeration)                                                                                                                  | ✅     |
| API-TABLES-GET-005                | Get-by-id response includes fields array with type information                                                                                                                                                  | ✅     |
| API-TABLES-GET-006                | Get-by-id response includes views array                                                                                                                                                                         | ✅     |
| API-TABLES-GET-007                | Get-by-id response includes permissions configuration                                                                                                                                                           | ✅     |
| API-TABLES-GET-008                | A table definition admits exactly the callers its records admit and refuses the others with the 404 of a table that does not exist, through inheritance, an override, an undeclared read and the admin override | ✅     |
| API-TABLES-DISABLED-001           | List endpoint returns 200 with empty array when no tables configured                                                                                                                                            | ✅     |
| API-TABLES-DISABLED-002           | Get-by-id endpoint returns 404 when no tables configured                                                                                                                                                        | ✅     |
| API-TABLES-DISABLED-003           | Records endpoint returns 404 when no tables configured                                                                                                                                                          | ✅     |
| API-TABLES-DISABLED-004           | Create-record endpoint returns 404 when no tables configured                                                                                                                                                    | ✅     |
| API-TABLES-TABLE-API-REGRESSION   | End-to-end workflow across list, get-by-id, and no-tables scenarios                                                                                                                                             | ✅     |
| API-TABLES-LIST-007               | In an app without auth, listing the tables answers the tables, never 500, on both engines                                                                                                                       | ✅     |
| API-TABLES-TABLE-API-REGRESSION-2 | A visitor of a public app without auth discovers its tables, on either engine                                                                                                                                   | [ ]    |
| API-TABLES-TABLE-API-REGRESSION-5 | A table declaring no read permission is listed to exactly the callers its records serve                                                                                                                         | ✅     |

### An app without auth (`LIST-007`)

In an app with no `auth` block, the list answers `200` with the tables the
visitor may read, exactly as for a signed-in reader.

### A viewer lists what she reads (`LIST-010`)

The table list answers exactly the tables the records route admits the caller to, for every role, the viewer included. No role is refused the whole list: a viewer is named each table whose `read` admits her, and `LIST-004` — a viewer on an app whose one table declares no `read` — answers 200 with an empty list.

### Implementation References

- **Schema**: `src/domain/models/app/tables/index.ts`
- **API Routes**: `src/presentation/api/tables/routes.ts`

---

## Regression Tests

| Spec ID                             | Workflow                                                                                                                                       | Status |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `API-TABLES-TABLE-API-REGRESSION`   | End-to-end workflow: list (auth/permissions), get-by-id (404/403/200 with full payload), and no-tables-configured (empty list + 404 endpoints) | `[x]`  |
| `API-TABLES-TABLE-API-REGRESSION-2` | A visitor of a public app with no `auth` block lists its tables and gets them, on both engines                                                 | `[ ]`  |

---

## Coverage Summary

| User Story          | Title                                        | Spec Count            | Status   |
| ------------------- | -------------------------------------------- | --------------------- | -------- |
| US-TABLES-TABLE-API | Tables API Exposure & Endpoint Configuration | 16                    | Complete |
| **Total**           |                                              | **16 + 1 regression** |          |
