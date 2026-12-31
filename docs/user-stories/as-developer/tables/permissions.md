# Permissions

> **Feature Area**: Tables - Permissions & Access Control
> **Schema**: `src/domain/models/app/tables/`, `src/domain/models/app/tables/permissions.ts`
> **E2E Specs**: `specs/app/tables/permissions/`, `specs/api/tables/permissions/`

---

## Overview

Sovrium implements a layered permission system with Better Auth integration. Permissions are defined at two levels: table-level and field-level, with support for role-based access control (RBAC).

Permission values use a simplified 3-format system:

- `all` — Everyone (including unauthenticated users)
- `authenticated` — Any logged-in user
- `['admin', 'editor']` — Specific role names (array)

---

## US-TABLES-PERMISSIONS-001: Table-Level Access Control

**As a** developer,
**I want to** define table-level permissions for CRUD operations and comments,
**so that** I can control which users can read, create, update, delete, or comment on records in each table.

### Configuration

```yaml
tables:
  - name: articles
    permissions:
      read: all
      comment: authenticated
      create: ['admin', 'editor']
      update: ['admin', 'editor']
      delete: ['admin']
```

### Permission Format

Each operation accepts one of 3 formats:

| Format          | Meaning                        | Example                  |
| --------------- | ------------------------------ | ------------------------ |
| `all`           | Everyone (including anonymous) | `read: all`              |
| `authenticated` | Any logged-in user             | `comment: authenticated` |
| Role array      | Specific roles only            | `create: ['admin']`      |

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                     | Status |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-TABLE-PERMISSIONS-001           | A table with a role-based `read` permission allows member and denies viewer                                                                                                                                                   | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-002           | `authenticated` permission requires login for the operation                                                                                                                                                                   | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-003           | A table with no `permissions` block allows member and denies viewer on read                                                                                                                                                   | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-004           | Returns 401 for unauthenticated access to non-`all` operations                                                                                                                                                                | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-005           | Returns 404 for unauthorized role attempting restricted ops (S1 anti-enumeration)                                                                                                                                             | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-REGRESSION    | User can complete full table-permissions workflow                                                                                                                                                                             | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-007           | `comment` permission controls who can add comments to records                                                                                                                                                                 | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-008           | All 5 operations (read, comment, create, update, delete) supported                                                                                                                                                            | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-009           | Unknown role names in permissions trigger validation warning                                                                                                                                                                  | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-010           | A permissions block that omits `delete` denies a member the delete                                                                                                                                                            | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-011           | A table declaring `'all'` on create/update/delete permits a viewer                                                                                                                                                            | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-012           | A table declaring `'authenticated'` on create/update/delete permits any signed-in role                                                                                                                                        | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-013           | A permissions block that omits `create` denies a member the create                                                                                                                                                            | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-014           | A permissions block that omits `update` denies a member the update                                                                                                                                                            | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-015           | A permissions block that omits `read` denies a member the read                                                                                                                                                                | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-016           | A table with NO permissions block still allows a member every operation                                                                                                                                                       | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-017           | An admin overrides the omitted-operation deny on every operation                                                                                                                                                              | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-018           | A viewer named in an explicit `delete` allowlist keeps the grant                                                                                                                                                              | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-019           | A permissions block that declares no operation still allows a member every operation                                                                                                                                          | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-020           | A viewer named in an explicit `create` allowlist keeps the grant                                                                                                                                                              | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-021           | A viewer the config never names is still denied create on every table shape                                                                                                                                                   | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-022           | A single-record delete honours a `group:` grant                                                                                                                                                                               | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-023           | An upsert honours a `group:` grant on both its create and update branches                                                                                                                                                     | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-024           | The bulk-form delete and update gates honour a `group:` grant                                                                                                                                                                 | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-025           | The CSV export read gate honours a `group:` grant                                                                                                                                                                             | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-026           | `create: all` lets a signed-out visitor create a record through the records API, as a public form does, while a role list still refuses them                                                                                  | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-027           | A record a signed-out visitor creates on a `create: all` table with a `created-by` field is authored by the system actor, and an author the visitor sends is never kept                                                       | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-028           | Anonymous records created through the records API never count against a form's rate limit, even a form that happens to share their limiter name                                                                               | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-029           | On a table that also declares a row-level read rule, a `group:` read grant admits a member to a record the rule shows them, a record it hides stays missing, and a member of another group is refused as for a missing record | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-030           | On a table that also declares a row-level read rule, a `group:` read grant lists a member exactly the records the rule shows them                                                                                             | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-031           | On a table that also declares row-level rules, `group:` create and update grants let a member write the records the rules allow, and a record they refuse is still refused                                                    | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-032           | An update of a record on a table its caller may not read is answered as an update of a record that does not exist, by every update door, and nothing is written                                                               | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-033           | A create on a table its caller may not read hands back none of the record’s values                                                                                                                                            | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-035           | A malformed request on a table or view its caller may not read is answered with the 404 of a table that does not exist, never with a validation error                                                                         | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-036           | An export of a table its caller may not read is answered with the 404 of a table that does not exist                                                                                                                          | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-038           | Deleting a stored record, alone or by batch, on a table its caller may delete from but not read answers as deleting a record that does not exist, and deletes nothing                                                         | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-039           | A signed-out visitor creating on a table whose read is not `all` is answered `{ created: 1 }` alone, and a link she names into a record she may not read is refused exactly as a link to a missing record                     | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-040           | A member signed in under an app role named `guest` reads and creates on a table open to every signed-in caller: being signed out is decided by having no session, never by the name of a role                                 | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-041           | A member signed in under an app role named `guest` sees the label of a relationship into a table open to every signed-in caller, as any signed-in member does                                                                 | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-REGRESSION-13 | A signed-out visitor creating on a table she may not read is answered with a count alone, and may not link into a record she may not read                                                                                     | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-REGRESSION-14 | A member signed in under a role the app calls guest reads, creates and sees labels as every signed-in member does                                                                                                             | ✅     |
| APP-TABLES-TABLE-PERMISSIONS-REGRESSION-5  | Every table-level write gate honours a `group:` grant                                                                                                                                                                         | [ ]    |
| APP-TABLES-TABLE-PERMISSIONS-REGRESSION-7  | A table open to all takes an anonymous record, a table open to members does not                                                                                                                                               | [ ]    |
| APP-TABLES-TABLE-PERMISSIONS-REGRESSION-8  | A table open to all takes an anonymous record however it records authors, and limits it apart from any form                                                                                                                   | [ ]    |
| APP-TABLES-TABLE-PERMISSIONS-REGRESSION-9  | A `group:` grant reaches exactly the rows the row-level rules show a member                                                                                                                                                   | [x]    |

### A `group:` grant on a table with a row-level rule (`-029`..`-031`)

A row-level rule narrows which rows an admitted caller reaches; it never decides who is admitted.
So a `group:` grant on a table that also declares `rowLevelPermissions` admits a member exactly as
the same grant does on a table without one, and the rule then shows them its rows: they read a
record it shows (`-029`), list exactly the records it shows (`-030`), and create and edit the
records its `create` and `write` rules allow (`-031`). A record the rule hides or refuses answers
exactly as it does for a member granted by role — a missing record, `404`.

### The explicitly-allowlisted viewer

The three write evaluators all honour an author's explicit grant:

| Verb     | Order                               | `['viewer']` + viewer |
| -------- | ----------------------------------- | --------------------- |
| `create` | role array **then** viewer-deny     | granted               |
| `update` | role array **then** viewer-deny     | granted               |
| `delete` | viewer-branch **is** the array test | granted               |

Naming a role in an allowlist is the plainest statement of intent the permission format allows,
so every verb honours it. A viewer the config never names is denied create on every table shape, a
table with no `permissions` key included (`-021`).

### The omitted-operation default

The default splits on **author intent** — whether the block declares at least one
**operation** (`read`, `create`, `update`, `delete`, `comment`) — rather than on the
operation being asked about:

| Config                                                       | Behavior                                                            |
| ------------------------------------------------------------ | ------------------------------------------------------------------- |
| No `permissions` key at all                                  | Allow non-viewer (zero-config apps keep working)                    |
| Block declaring no operation (`{}`, `fields`/`inherit` only) | Allow non-viewer — it gates nothing, so it reads as an absent block |
| Block declares some operation, this one omitted              | **Deny** — declaring one operation is the author asking for gating  |
| Operation declared                                           | As declared                                                         |

The rule is **uniform across read, create, update, delete and comment**. A single
default is the point: an omitted operation denies, whichever it is.

The test is per **operation key**, not "does a block exist" — `fields`, `inherit` and
`override` do not make a block gating. `permissions: { fields: [{ field: 'salary',
read: ['admin'] }] }` restricts one column's visibility; reading it as a table-wide
gate would revoke the author's own access to every other column, a worse surprise than
the one this default removes. By the same rule an empty `permissions: {}` stays
equivalent to omitting the key (`-019`).

Anonymous read is **not** affected. `requireAuth` / `isPublicReadPath` gates it
separately on `permissions?.read === 'all'` (DEC-059), so the omitted-`read` deny only
ever reaches **authenticated** non-viewers — public pages are untouched.

### Implementation References

---

## US-TABLES-PERMISSIONS-002: Role-Based Access Control (RBAC)

**As a** developer,
**I want to** use roles to control table permissions,
**so that** I can implement fine-grained access control based on user roles.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  defaultRole: viewer
  roles:
    - name: editor
      description: 'Can edit content'
      level: 30

tables:
  - name: articles
    permissions:
      read: all
      create: ['admin', 'editor']
      update: ['admin', 'editor']
      delete: ['admin']
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                                | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TABLES-PERMISSIONS-001        | A table with an admin-only `read` permission denies both member and viewer                                                                                                                                               | ✅     |
| APP-TABLES-PERMISSIONS-002        | Sensitive fields are filtered out based on field-level permissions                                                                                                                                                       | ✅     |
| APP-TABLES-PERMISSIONS-003        | Hierarchical permissions combining table-level and field-level rules are enforced                                                                                                                                        | ✅     |
| APP-TABLES-PERMISSIONS-004        | Non-admin roles (member and viewer) are denied when a table restricts `read` to admin                                                                                                                                    | ✅     |
| APP-TABLES-PERMISSIONS-005        | The complete permission hierarchy is enforced, with admin overriding field restrictions                                                                                                                                  | ✅     |
| APP-TABLES-PERMISSIONS-006        | Custom roles beyond the default set are accepted in permissions                                                                                                                                                          | ✅     |
| APP-TABLES-PERMISSIONS-007        | A field permission referencing a non-existent field is rejected at boot                                                                                                                                                  | ✅     |
| APP-TABLES-PERMISSIONS-008        | Duplicate field permissions for the same field are rejected at boot                                                                                                                                                      | ✅     |
| APP-TABLES-PERMISSIONS-009        | Role changes take effect immediately without re-login                                                                                                                                                                    | ✅     |
| APP-TABLES-PERMISSIONS-010        | A circular relationship dependency between tables is rejected at boot                                                                                                                                                    | ✅     |
| APP-TABLES-PERMISSIONS-011        | A user whose stored role is empty or not declared by the app is refused every record operation on an open table, as for a missing record, and nothing is written                                                         | ✅     |
| APP-TABLES-PERMISSIONS-012        | Once the app stops declaring a role, an account stored with it finds no table open by default in the table list and no record of one in search                                                                           | ✅     |
| APP-TABLES-PERMISSIONS-013        | Once the app stops declaring a role, a chat turn of an account stored with it describes and reads only the tables open to everyone                                                                                       | ✅     |
| APP-TABLES-PERMISSIONS-014        | Once the app stops declaring a role, a form that still requires it answers an account stored with it as a form that does not exist, on its page, its steps and its submissions                                           | ✅     |
| APP-TABLES-PERMISSIONS-015        | Once the app stops declaring a role, an account stored with it cannot start by name an automation whose trigger requires that role, and a run she starts from a page lists and totals nothing of a table open by default | ✅     |
| APP-TABLES-PERMISSIONS-016        | Once the app stops declaring a role, an edit link of an account stored with it that moves a link to a row only that role may read is answered as a link to a missing row, and nothing changes                            | ✅     |
| APP-TABLES-PERMISSIONS-017        | Once the app stops declaring a role, an account stored with it cannot decide an approval request naming that role, which stops waiting on her                                                                            | ✅     |
| APP-TABLES-PERMISSIONS-REGRESSION | User can complete full permissions workflow                                                                                                                                                                              | ✅     |

### Implementation References

---

### A role the app does not declare holds no grant (`-011`)

A permission check knows only the roles the app declares: the built-in `admin`, `member` and `viewer`, plus every entry of `auth.roles`. A user whose stored role is anything else — empty, a role removed from the config after it was assigned, a typo, a hand-edited row — holds no grant at all. They are refused every record operation with the `404` a missing record answers, even on a table with no permissions block, where a declared member reads and writes freely. The refusal is never a silent fall-back to the member default.

The same holds on every other road that judges a person by her role (`-012` to `-017`), so removing a role from `auth.roles` takes away everything it granted at the next request, without editing a single account:

- the table list, the search box and a chat turn leave out every table she reached only through the role, a table with no permissions block included; a table open to everyone stays;
- a form whose `access.require` still names the role, a manual trigger whose `requiredRole` names it, and an approval request raised for it answer her exactly as a form, an automation or a request that does not exist;
- a run she starts from a page button reads as she does through the records API, so it lists and totals nothing of a table she no longer reads;
- an edit link judges a link she changes with her current role, so a row whose read rule names the removed role is answered as a missing row;
- an approval request no longer waits on an account holding the removed role: once the others cannot gather the approvals it asks for, it is rejected.

The config still accepts a form, a trigger or an approval that names a role `auth.roles` no longer declares; it names nobody until the role is declared again. An open live connection follows the same rule at its next grant check (see the real-time subscriptions story).

## US-TABLES-PERMISSIONS-003: Field-Level Permissions

**As a** developer,
**I want to** define read/write permissions at the field level,
**so that** I can hide sensitive fields from certain roles or make fields read-only.

### Configuration

```yaml
tables:
  - name: employees
    fields:
      - name: name
        type: text
      - name: salary
        type: currency
      - name: department
        type: text
    permissions:
      read: all
      create: ['admin']
      update: ['admin']
      delete: ['admin']
      fields:
        - field: name
          read: all
          write: ['admin', 'hr']
        - field: salary
          read: ['admin', 'hr']
          write: ['admin']
        - field: department
          read: all
          write: ['admin']
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                               | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-PERMISSIONS-001        | A field with an admin-only `read` permission is excluded for member and included for admin              | ✅     |
| APP-TABLES-FIELD-PERMISSIONS-002        | Fields with write restriction reject update attempts                                                    | ✅     |
| APP-TABLES-FIELD-PERMISSIONS-003        | Fields are filtered per role when multiple different `read` permissions are declared                    | ✅     |
| APP-TABLES-FIELD-PERMISSIONS-004        | A field with a public `read` permission is included for all authenticated users                         | ✅     |
| APP-TABLES-FIELD-PERMISSIONS-005        | A field `write` permission restricted to the member role admits member and 404s viewer via the API      | ✅     |
| APP-TABLES-FIELD-PERMISSIONS-006        | All fields are included when no field-level permissions are specified                                   | ✅     |
| APP-TABLES-FIELD-PERMISSIONS-007        | Field filtering leaves member with the base fields while admin sees every field                         | ✅     |
| APP-TABLES-FIELD-PERMISSIONS-008        | Field modification is prevented at the API level based on `write` permissions                           | ✅     |
| APP-TABLES-FIELD-PERMISSIONS-009        | Complementary permissions exclude an admin-only field for member while the table stays readable         | ✅     |
| APP-TABLES-FIELD-PERMISSIONS-010        | A table definition lists only the fields its reader may read; a field kept from the reader is not named | ✅     |
| APP-TABLES-FIELD-PERMISSIONS-REGRESSION | User can complete full field-permissions workflow                                                       | ✅     |

### Implementation References

---

## US-TABLES-PERMISSIONS-004: API Field Permission Enforcement

**As a** developer,
**I want to** API responses to respect field-level permissions,
**so that** sensitive fields are automatically filtered from responses.

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Status |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-PERMISSIONS-FIELD-001          | GET /records excludes fields user lacks read permission for                                                                                                                                                                                                                                                                                                                                                                                                           | ✅     |
| API-TABLES-PERMISSIONS-FIELD-002          | Admin with full read permission sees all fields in the API response                                                                                                                                                                                                                                                                                                                                                                                                   | ✅     |
| API-TABLES-PERMISSIONS-FIELD-003          | POST /records ignores fields user lacks write permission for                                                                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| API-TABLES-PERMISSIONS-FIELD-004          | A partial update is allowed when the caller has write permission for the fields being changed                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| API-TABLES-PERMISSIONS-FIELD-005          | Returns 404 when filtering by a restricted field (S1 anti-enumeration)                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| API-TABLES-PERMISSIONS-FIELD-006          | groupBy/aggregate denied for fields restricted by field perms                                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| API-TABLES-PERMISSIONS-FIELD-007          | Admin may filter/group/aggregate those same fields                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| API-TABLES-PERMISSIONS-FIELD-008          | Bulk-update returns 404 and writes nothing when it targets a field the role cannot write (S1)                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| API-TABLES-PERMISSIONS-FIELD-009          | Bulk-update returns 400 and writes nothing when it targets an engine-managed readonly column                                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| API-TABLES-PERMISSIONS-FIELD-010          | Bulk-update applies across every targeted record when the role may write the field                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| API-TABLES-PERMISSIONS-FIELD-011          | Bulk-update returns 422 and writes nothing when a multi-select value is not a declared option                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| API-TABLES-PERMISSIONS-FIELD-012          | Bulk-update sanitizes a `rich-text` column on every record it targets (S2)                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| API-TABLES-PERMISSIONS-FIELD-013          | PATCH and bulk-update store the same sanitized `rich-text` for the same payload                                                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| API-TABLES-PERMISSIONS-FIELD-014          | Every level of a nested `groupBy` is checked, not only the first (S1)                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| API-TABLES-PERMISSIONS-FIELD-015          | An admin may run the same nested `groupBy` a member was denied                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| API-TABLES-PERMISSIONS-FIELD-REGRESSION   | Complete field permission enforcement workflow                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| API-TABLES-PERMISSIONS-FIELD-REGRESSION-2 | Bulk-update honours field permissions, readonly columns and value rules                                                                                                                                                                                                                                                                                                                                                                                               | ⏳     |
| API-TABLES-PERMISSIONS-FIELD-016          | An admin may filter and group by a field whose read allowlist does not name admin                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| API-TABLES-PERMISSIONS-FIELD-REGRESSION-4 | Admin reads, filters and groups a field whose allowlist omits admin                                                                                                                                                                                                                                                                                                                                                                                                   | ⏳     |
| API-TABLES-PERMISSIONS-FIELD-REGRESSION-3 | Bulk-update sanitizes rich-text exactly as the single-record verb does                                                                                                                                                                                                                                                                                                                                                                                                | ⏳     |
| API-TABLES-PERMISSIONS-FIELD-017          | A restricted filter field wrapped in a nested group is denied, not only a flat leaf (S1)                                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| API-TABLES-PERMISSIONS-FIELD-018          | CSV export denies a restricted filter field supplied via `?filterField` (S1)                                                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| API-TABLES-PERMISSIONS-FIELD-019          | The row-level read predicate is not checked against the caller it scopes                                                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| API-TABLES-PERMISSIONS-FIELD-020          | An update naming a field the caller may not read, which has no `write` rule, is refused as a `write` rule refuses it, by PATCH and by the edit form, and the stored value is unchanged                                                                                                                                                                                                                                                                                | ✅     |
| API-TABLES-PERMISSIONS-FIELD-021          | A create naming a field the caller may not read, which has no `write` rule, is refused as a `write` rule refuses it, one record or a batch, and no record carries the value                                                                                                                                                                                                                                                                                           | ✅     |
| API-TABLES-PERMISSIONS-FIELD-022          | A batch update or a bulk update naming a field the caller may not read, which has no `write` rule, is refused as a `write` rule refuses it, and the stored value is unchanged                                                                                                                                                                                                                                                                                         | ✅     |
| API-TABLES-PERMISSIONS-FIELD-023          | An upsert naming a field the caller may not read, which has no `write` rule, is refused as a `write` rule refuses it, whether it merges onto a record or creates one                                                                                                                                                                                                                                                                                                  | ✅     |
| API-TABLES-PERMISSIONS-FIELD-024          | A field stays writable to a caller who reads it when it has no `write` rule, and to a caller its `write` rule names when they may not read it                                                                                                                                                                                                                                                                                                                         | ✅     |
| API-TABLES-PERMISSIONS-FIELD-025          | On an app with no `auth` block, a visitor's create naming a field kept to signed-in readers, which has no `write` rule, is refused as a `write` rule refuses it (one record, a batch or an import) and no record carries the value; a field whose `write` rule says `all` is still written                                                                                                                                                                            | ✅     |
| API-TABLES-PERMISSIONS-FIELD-026          | On an app with no `auth` block, a visitor's update naming a field kept to signed-in readers, which has no `write` rule, is refused as a `write` rule refuses it (by PATCH, the edit form, the batch route or bulk-update) and the stored value is unchanged                                                                                                                                                                                                           | ✅     |
| API-TABLES-PERMISSIONS-FIELD-027          | On an app with no `auth` block, a visitor's upsert naming a field kept to signed-in readers, which has no `write` rule, is refused as a `write` rule refuses it, whether it merges onto a record or creates one                                                                                                                                                                                                                                                       | ✅     |
| API-TABLES-PERMISSIONS-FIELD-028          | On a table holding a field the caller may neither read nor write, a create naming a field the table does not declare is answered exactly as one naming that field, byte for byte (one record, a batch, an import or an upsert), and so is a create naming a computed field she may not read; nothing is created                                                                                                                                                       | ✅     |
| API-TABLES-PERMISSIONS-FIELD-029          | On a table holding a field the caller may neither read nor write, an update naming a field the table does not declare is answered exactly as one naming that field (by PATCH, the edit form, the batch route or bulk-update), on both database engines, never as a server error, and the record is unchanged                                                                                                                                                          | ✅     |
| API-TABLES-PERMISSIONS-FIELD-030          | A caller who may read or write every field of a table is told which field of her write the table does not declare, with a `400` naming it, on every write road and both database engines, and nothing is written                                                                                                                                                                                                                                                      | ✅     |
| API-TABLES-PERMISSIONS-FIELD-031          | On an app with no `auth` block, a visitor writing a field the table does not declare is answered exactly as for a field she may not use where the table holds one, and told the field it does not declare where she may use every field                                                                                                                                                                                                                               | ✅     |
| API-TABLES-PERMISSIONS-FIELD-032          | A create naming a column the engine keeps (`id`, `created_at`, `updated_at`, `deleted_at`, `created_by`, `updated_by` or `deleted_by`) that the table does not declare is refused with `400`, `VALIDATION_ERROR` and `Cannot write to readonly field '<name>'` (one record, a batch, or an import that creates, skips or overwrites), on both database engines, before any field permission, and nothing is written                                                   | ✅     |
| API-TABLES-PERMISSIONS-FIELD-033          | An update naming a column the engine keeps, in any letter case, that the table does not declare is refused with `400` and `Cannot write to readonly field '<name>'` (by PATCH, the edit form, the batch route and both branches of an upsert), on both database engines, before any field permission, so no record moves to or from the trash outside the delete and restore verbs                                                                                    | ✅     |
| API-TABLES-PERMISSIONS-FIELD-034          | The refusal of a column the engine keeps depends on the name alone: a member, an admin and a visitor of an app with no `auth` block get the same answer, and a field the table declares under such a name keeps its own rule (a declared created-by field named `created_by` is still stamped by the engine)                                                                                                                                                          | ✅     |
| API-TABLES-PERMISSIONS-FIELD-035          | A bulk update naming a column the engine keeps (`id`, `created_at`, `updated_at`, `deleted_at`, `created_by`, `updated_by` or `deleted_by`) that the table does not declare is refused with `400` and `Cannot write to readonly field '<name>'`, on both database engines, before any field permission, and no record moves to the trash or changes                                                                                                                   | ✅     |
| API-TABLES-PERMISSIONS-FIELD-036          | A visitor who is not signed in, on an app with an `auth` block, creating a record that names `created_by` or `updated_by` where the table declares no such field is refused with `400` and `Cannot write to readonly field '<name>'`, as every other caller is, and nothing is created                                                                                                                                                                                | ✅     |
| API-TABLES-PERMISSIONS-FIELD-037          | A writer who may neither read nor write a field the table declares under the name of a column the engine keeps (a created-by field named `created_by`, say) is answered for that name exactly as on a table that declares no such field: `400` and `Cannot write to readonly field '<name>'`, status and body alike, on a create and on an update, so the answer never tells her the field is there. A writer who may read or write it keeps the field's own rule     | ✅     |
| API-TABLES-PERMISSIONS-FIELD-038          | A field the table declares under the name of a column the engine keeps (a created-by field named `created_by`, say) follows its own `read` rule on every read: a reader that rule leaves out finds it neither among the table definition's fields, nor among a record's fields, nor as the author at the record's root, in a list or a single read; an engine column the table does not declare stays readable to every reader, and an admin reads the declared field | ✅     |
| API-TABLES-PERMISSIONS-FIELD-039          | A view grouped by a field a reader may not read serves her its rows ungrouped, with no group named after a value of that field, while a reader of the field still gets the groups                                                                                                                                                                                                                                                                                     | ✅     |
| API-TABLES-PERMISSIONS-FIELD-040          | sovrium validate names a view that filters or sorts on a field some of its readers may not read, and the config still loads                                                                                                                                                                                                                                                                                                                                           | ✅     |
| API-TABLES-PERMISSIONS-FIELD-041          | A create naming a created-at, updated-at or deleted-at field the table declares, under any name, is refused with `400` and `Cannot write to readonly field '<name>'` on one record, a batch, an import and an upsert that creates, for a member and an admin alike, on both database engines, and nothing is written                                                                                                                                                  | ✅     |
| API-TABLES-PERMISSIONS-FIELD-042          | An update naming the deleted-at or a created-at field the table declares is refused with `400` and `Cannot write to readonly field '<name>'` by `PATCH`, the edit form, a batch update, bulk-update and an upsert that merges: a member who may update but not delete a record can neither trash nor restore it, and an admin uses the delete and restore routes                                                                                                      | ✅     |
| API-TABLES-PERMISSIONS-FIELD-043          | A field whose `write` is `authenticated` admits signed-in people only: on an app with no `auth` block, where nobody signs in, a create, an update and an upsert naming it answer `404`, as for a `write` naming roles, and nothing is stored                                                                                                                                                                                                                          | ✅     |
| API-TABLES-PERMISSIONS-FIELD-REGRESSION-6 | A finance member sets the budget she reads, and a member drops a note in a box she cannot read                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| API-TABLES-PERMISSIONS-FIELD-REGRESSION-5 | A restricted filter field is refused through every shape and entry point                                                                                                                                                                                                                                                                                                                                                                                              | ⏳     |

#### A visitor of an app with no `auth` block (FIELD-025 to FIELD-027)

An app with no `auth` block has no signed-in readers, so a field kept to `authenticated` is one its visitor may not read, and the rule above (FIELD-020 to FIELD-023) says such a field, with no `write` rule, is not hers to write, on every records-API write road.

DEC-1317, point 10: the visitor of an app with no `auth` block is held to the same field write rule as any caller. A field she may not read, with no `write` rule, is refused exactly as a field whose `write` rule leaves her out (`404`, the same body, nothing written); a field whose `write` rule says `all` is written, and not handed back to her. A hosted form is not concerned: it writes the columns its author declared on it.

#### A field the table does not declare (FIELD-028 to FIELD-031)

DEC-1331: a caller who may read or write every field of a table is told the undeclared field by name (`400`, `VALIDATION_ERROR`, "Field 'x' is not declared on this table"), on every road and engine, because the table definition already shows her every name. Any other caller is answered for an undeclared field exactly as for a field she may not write: the same status and the same body, byte for byte, on the same road; a computed field she may not read is answered the same way. Nothing is written in either case.

#### A column the engine keeps (FIELD-032 to FIELD-037)

Every table carries columns the engine keeps on its own: `id`, `created_at`, `updated_at` and `deleted_at`, and `created_by`, `updated_by` and `deleted_by` where the table records authorship.

DEC-1337: no client write sets a column the engine keeps. A write naming one, on a table that declares no field of that name, is refused with `400`, `VALIDATION_ERROR` and `Cannot write to readonly field '<name>'` on every records-API road, and nothing is written: a batch, an import chunk or an upsert writes none of its rows. The names are judged first, on the whole payload, before field permissions and before the rule on undeclared names (FIELD-028 to FIELD-031). The answer depends on the name alone, the same for every caller, admins and visitors of an app with no `auth` block included. A row enters and leaves the trash only through the delete and restore verbs, and authorship is the engine's stamp. A field the table declares under one of these names keeps its own rule.

A name is matched in any letter case, because SQLite resolves a quoted column name without regard to case; the refusal names the key as sent (DEC-1337, points 9 and 10). A visitor who is not signed in, on an app with `auth`, is refused like every other caller (FIELD-036).

A declared field a writer may neither read nor write is, for this refusal, a field the table does not declare: she gets the `400` in both cases (DEC-1337, point 11, FIELD-037).

A field declared under an engine name follows its own `read` rule on every read: among a record's fields, in the table definition and as the record's root author value. An engine name is always readable only when the table declares no field of that name (DEC-1501, FIELD-038).

#### A date the engine stamps, declared as a field (FIELD-041, FIELD-042)

A table may declare the engine's dates as its own fields (`created_at` of type `created-at`, `updated_at` of type `updated-at`, `deleted_at` of type `deleted-at`) or add another created-at field under any name.

DEC-1683: a created-at, updated-at or deleted-at field, whatever its name, is never written by a record write. A write naming one is refused with `400`, `VALIDATION_ERROR` and `Cannot write to readonly field '<name>'` on every road, for every caller, admins included, and nothing is written. A record enters and leaves the trash through the delete and restore routes only. A field she may neither read nor write is answered as such a name already is (FIELD-037), never with a refusal that names it. Creation dates from another system come in through the seed, which the operator runs.

### Implementation References

#### One field check, every filter shape, every entry point (FIELD-017 / FIELD-018 / FIELD-019)

A filter is refused on a field its caller may not read, whatever shape carries it and
whichever entry point it arrives at.

**Shape.** `FilterNode` (`src/presentation/api/tables/row-level-read-helpers.ts`) is recursive, so the check is too:
`findForbiddenFilterField` walks arrays, `and` and `or` alike, and narrows structurally on
`unknown`, because `parseFilterParameter` (`tables/filter-parser.ts`) is a raw `JSON.parse`
with no schema validation.

**Entry point.** The filter entry points are `?filter=` JSON, `?filter=field:value`,
`?filterByFormula=`, `?aggregate=`, and export's `?filterField=` / `?recordIds=`.
`parseFilter` (`tables/list-records-filter.ts`) is the single point where a list request
becomes a filter, so both syntaxes of `?filter=` and `?filterByFormula=` meet one check.
`checkExportGates` (`export-handlers.ts`) runs the table gate, then the same field check on
the export filter. `?groupBy=` and `?aggregate=` keep their own per-level checks.

**What is judged (FIELD-019).** The check runs on the caller's own filter, before the
row-level read predicate, the saved view's filter and the `?q=` search group are merged into
it. Those name columns the server or the schema author chose, which the caller may be
forbidden to read: a table partitioned by a column hidden from its readers is scoped, not
emptied. The caller's own filter on that same column is still refused.

Each of the three specs carries its own positive control, for the reason
FIELD-014's note gives: a denial alone cannot distinguish an enforced permission
from a route that refuses the parameter shape outright. A fix that rejected every
nested filter, or stopped honouring `?filterField=` at all, would satisfy the
404s and be wrong.

#### Nested `groupBy` is checked per level (FIELD-014 / FIELD-015)

`?groupBy=` is a COMMA-SEPARATED list of up to three nesting levels, as the
data table groups three deep
(`US-PAGES-DATA-COMPONENTS-DATA-TABLE-NESTED-GROUP`). Every level reaches the
reader as a group header label, so every level is judged: `validateGroupByParam`
(`src/presentation/api/tables/field-permission-validation.ts`) splits the parameter and checks each level for
existence and for readability.

The pair mirrors FIELD-006 / FIELD-007: denials in the first, the admin positive
control in the second, because a set of 404s alone cannot distinguish an enforced
permission from a parameter shape the route rejects outright. FIELD-014 also asserts
that the **readable** two-level case returns 200.

Every field-naming parameter of the list — `filter`, `sort`, `groupBy`, `aggregate` —
answers an unknown field with the same 404 as a restricted one, and `?fields` omits
both (DEC-254).

#### Bulk-update write path

`POST /api/tables/:tableId/records/bulk-update` (`handleFormBulkUpdate`,
`src/presentation/api/tables/bulk-form-handlers.ts`) enforces the table-level update
permission and the Z-3 row-level gate, then applies the form-encoded `_data` blob across every
targeted row. The contract it must keep is the single-record JSON verb `handleUpdateRecord`
(`src/presentation/api/tables/record-write-handlers.ts`): forbidden fields are REJECTED
with the S1 anti-enumeration 404 (`validateUpdateForbiddenFields`), readonly columns with 400
(`validateUpdateReadonlyFields`), and value-rule violations with 422 (`validateUpdateFieldValues`) —
each guard running before the write, so a mixed payload writes nothing. The bulk route runs them via
`resolveBulkUpdateFields` (FIELD-008/009/011), and FIELD-010 is the control: an allowed update applies
to every targeted record.

The bulk route sanitizes a `rich-text` value as the JSON verb does (FIELD-012/013), at its hand-off to
the write: `sanitizeUpdateRichTextFields` (`src/presentation/api/tables/record-update-guards.ts`) transforms the value rather than
refusing it. The sanitized output is the one allowlist in `src/domain/kernel/sanitize/html-sanitization.ts`.

---

## US-TABLES-PERMISSIONS-005: Permission Inheritance

**As a** developer,
**I want to** define permission inheritance rules,
**so that** I can avoid duplicating permission configuration across related tables.

### Configuration

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                     | Status |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-PERMISSION-INHERITANCE-001        | Child table inherits parent table permissions                                                                 | ✅     |
| APP-TABLES-PERMISSION-INHERITANCE-002        | Override permissions take precedence over inherited                                                           | ✅     |
| APP-TABLES-PERMISSION-INHERITANCE-003        | Circular inheritance is detected and rejected                                                                 | ✅     |
| APP-TABLES-PERMISSION-INHERITANCE-004        | Inherited permissions update when parent changes                                                              | ✅     |
| APP-TABLES-PERMISSION-INHERITANCE-005        | Multiple levels of inheritance are supported                                                                  | ✅     |
| APP-TABLES-PERMISSION-INHERITANCE-006        | Inheritance chain is validated at configuration time                                                          | ✅     |
| APP-TABLES-PERMISSION-INHERITANCE-007        | Batch create honours an inherited create restriction, exactly as the single-record path does                  | ✅     |
| APP-TABLES-PERMISSION-INHERITANCE-008        | Batch create honours a `group:` grant, exactly as the single-record path does                                 | ✅     |
| APP-TABLES-PERMISSION-INHERITANCE-009        | A table that inherits its permissions downloads only to the roles its own export rule, or its parent's, names | ✅     |
| APP-TABLES-PERMISSION-INHERITANCE-REGRESSION | User can complete full permission-inheritance workflow                                                        | ✅     |

### Batch Create Resolves Inheritance Too (APP-TABLES-PERMISSION-INHERITANCE-007)

Every write path resolves inheritance. The criterion is parity: whatever the
single-record path decides, the batch path decides identically, and on a refusal
no row lands.

### Implementation References

---

## US-TABLES-PERMISSIONS-006: Check User Permissions

**As a** developer,
**I want to** check what permissions a user has for a specific table,
**so that** I can conditionally show/hide UI elements based on user capabilities.

### API Request

```
GET /api/tables/:tableId/permissions
```

### Response

```json
{
  "table": {
    "read": true,
    "create": true,
    "update": true,
    "delete": false
  },
  "fields": {
    "name": { "read": true, "write": true },
    "email": { "read": true, "write": false }
  }
}
```

The map exists only for a caller who may read the table: anyone else gets the `404` a table that does
not exist gets, so the endpoint does not confirm the table either, and a `200` always carries
`table.read: true`. Its `fields` map has one entry for every field the caller may read — a field with
no rule included — and none for a field the caller may not read. A field kept from the caller
(`salary`, readable by an admin only) is left out of a member's answer rather than reported as
`{ "read": false, "write": false }`, so the endpoint never names what the table definition hides. A
field read grant naming one of the caller's groups counts as one naming their role. Each entry's
`write` is the write path's own answer for that field: `true` for a readable field with no `write`
rule, and `false` for a field whose `write` names only a group, since a field's `write` audience is
matched against the caller's role. A field missing from the map is not readable; such a field is
writable only through an explicit write grant (a suggestion box: `read: ['admin']`,
`write: ['member']`).

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                               | Status |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-PERMISSIONS-CHECK-001          | All table permissions are reported as true for admin                                                                                                                                                                                    | ✅     |
| API-TABLES-PERMISSIONS-CHECK-002          | Reported permissions reflect the role restrictions of a member                                                                                                                                                                          | ✅     |
| API-TABLES-PERMISSIONS-CHECK-003          | Returns 401 when not authenticated                                                                                                                                                                                                      | ✅     |
| API-TABLES-PERMISSIONS-CHECK-004          | Returns 404 Not Found for a non-existent table                                                                                                                                                                                          | ✅     |
| API-TABLES-PERMISSIONS-CHECK-005          | Sensitive fields are shown as blocked in the permissions response                                                                                                                                                                       | ✅     |
| API-TABLES-PERMISSIONS-CHECK-006          | All write operations are shown as false for a viewer                                                                                                                                                                                    | ✅     |
| API-TABLES-PERMISSIONS-CHECK-007          | The permissions map leaves out every field the caller may not read; a field kept from the caller is not named                                                                                                                           | ✅     |
| API-TABLES-PERMISSIONS-CHECK-008          | The permission map of a table its caller may not read names none of its fields                                                                                                                                                          | ✅     |
| API-TABLES-PERMISSIONS-CHECK-009          | A caller refused a table is answered 404 with the same body as for a table that does not exist, so its existence is not disclosed                                                                                                       | ✅     |
| API-TABLES-PERMISSIONS-CHECK-010          | The permission map of a table admits each caller exactly as the table’s records do: a role an assignment gives her on a table with row-level rules, a group she belongs to, and nothing once that assignment or membership is withdrawn | ✅     |
| API-TABLES-PERMISSIONS-CHECK-REGRESSION   | User checks table permissions                                                                                                                                                                                                           | ✅     |
| API-TABLES-PERMISSIONS-CHECK-REGRESSION-2 | A caller refused a table learns nothing of it from its permission map                                                                                                                                                                   | ✅     |

### Implementation References

---

## US-TABLES-PERMISSIONS-007: Password Read Grant

**As a** developer of a members' site,
**I want to** let the visitors who typed the password of a page read the table that page draws,
**so that** a club, an association or a client portal can keep its directory to the people given the password without making each of them an account.

### Configuration

```yaml
env:
  - key: MEMBERS_PASSWORD
    description: Password of the members area
    required: true
tables:
  - id: 1
    name: members
    permissions:
      readPassword: $env.MEMBERS_PASSWORD # the variable the members page's password names
      read: ['admin'] # optional: roles that read without the password
      fields:
        - field: phone
          read: ['admin'] # still kept from the password readers
pages:
  - name: members
    path: /members
    access:
      require: all
      password: $env.MEMBERS_PASSWORD
```

### Behaviour

A visitor who types the password on a page guarded by the variable a table's `readPassword` names reads that table, on every read door, for as long as that page stays unlocked for her (a week from the moment she typed it, or until the password changes). The password is typed on the page and nowhere else; no read takes a password. She is still a visitor: she is judged as signed out on everything else, a field rule keeps from her what it keeps from any signed-out reader, and no create, update or delete is granted. Without the unlock, every read of the table answers her exactly as for a table that does not exist.

The password admits a visitor who is not signed in. A signed-in account reads what her roles grant, whether or not her browser carries an unlock; signing out with the unlock still in the browser reads as the visitor again.

The feed and the sitemap are the same document for every reader: they list what a visitor with no unlock may open, whoever asks, and never take the unlock.

A list whose items draw a body shows it to the visitor who typed the password, prepared as for any signed-out reader: a field kept from signed-out readers draws no body.

Every answer the unlock opened is marked `Cache-Control: private, no-store`, and on an app whose tables declare a `readPassword` every answer the unlock can change, locked or open, carries `Vary: Cookie`.

The variable a `readPassword` names must hold at least 12 characters: it opens a whole table and its download, where a page password opens one page. A start, or a reload, on a shorter value is refused, naming the variable and the table and never the value.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                  | Status |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-PASSWORD-READ-001        | A visitor who has not typed the password is answered on the list, a record, a view, the figures and the export exactly as for a table that does not exist, while the public table answers                                  | ✅     |
| APP-TABLES-PASSWORD-READ-002        | Once a visitor typed the password on the members page, the list, a record, a view, the figures and the export answer her the directory                                                                                     | ✅     |
| APP-TABLES-PASSWORD-READ-003        | The pages, the record pages and the search palette show the directory to a visitor who typed the password, and the pages, the feed, the sitemap and the search palette show nothing of it to one who did not               | ✅     |
| APP-TABLES-PASSWORD-READ-004        | The unlock of a page guarded by another password admits nothing of the directory, and a password sent with a request instead of typed on the page admits nothing either                                                    | ✅     |
| APP-TABLES-PASSWORD-READ-005        | A visitor who typed the password cannot create, change or delete a member, and nothing is stored                                                                                                                           | ✅     |
| APP-TABLES-PASSWORD-READ-006        | A visitor who typed the password never receives a field kept to the club secretary, on the API or on a page, while the rest of the record reaches her                                                                      | ✅     |
| APP-TABLES-PASSWORD-READ-007        | On an app with sign-in, the typed password admits a signed-out visitor to the directory, an admin reads it by her role, and the history of a record stays closed to a visitor                                              | ✅     |
| APP-TABLES-PASSWORD-READ-008        | A readPassword written as a literal, on a table everyone may read, or naming a variable no page asks for is refused when the config is read, naming the table                                                              | ✅     |
| APP-TABLES-PASSWORD-READ-009        | The feed and the sitemap list no member for a visitor who typed the password, nor for a signed-in account below the read rule holding the same unlock, whose list and search answer as her role does                       | ✅     |
| APP-TABLES-PASSWORD-READ-010        | A list whose items draw a member's biography shows each member and her biography to a visitor who typed the password, on the page and on every read the list makes                                                         | ✅     |
| APP-TABLES-PASSWORD-READ-011        | Every read the typed password opened is marked private and never stored, and every answer of the directory's doors, locked or open, varies with the cookie                                                                 | ✅     |
| APP-TABLES-PASSWORD-READ-012        | A tampered unlock cookie admits nothing of the directory, nor does the unlock once the password's value changes and the server starts again                                                                                | ✅     |
| APP-TABLES-PASSWORD-READ-013        | A start whose table password holds fewer than 12 characters is refused, naming the variable and the table and never the value                                                                                              | ✅     |
| APP-TABLES-PASSWORD-READ-014        | A reload that points the directory and its page at another password variable closes every unlock typed under the former one, and the new password opens the directory                                                      | ✅     |
| APP-TABLES-PASSWORD-READ-015        | A reload whose table password holds fewer than 12 characters is refused, naming the variable and the table and never the value, and the running configuration keeps serving                                                | ✅     |
| APP-TABLES-PASSWORD-READ-016        | A visitor who typed the password reads a table and may add to it where anyone may, and is offered no import of it: no Import button on the page, and the import answers as for a table that does not exist                 | ✅     |
| APP-TABLES-PASSWORD-READ-017        | On an app with no `auth`, a grid, a list, a gallery and a board reading the table through a saved view with no `read` of its own draw its records for a visitor who typed the password, without a field kept from visitors | ✅     |
| APP-TABLES-PASSWORD-READ-REGRESSION | A club member types the password once and reads the directory on every door, and nothing more                                                                                                                              | ✅     |

### Unit contracts

Each contract keeps its unit test, which is cheaper; the ones an end-to-end criterion now also proves name it.

- The grant is decided by the single read verdict every read door already asks: a door gains nothing of its own, so a door that forgets the grant refuses the reader rather than admitting one.
- The comparison of a typed password is in constant time, and the unlock attempts are limited per client address before the comparison, as for every page password.
- Neither the password nor the unlock cookie is ever written to a log, an activity entry or an error.
- Every door asks the one read verdict with the caller's real signed-in state and the request's unlocks; no door states that a signed-in caller is signed out, and no module but the verdict's asks the password grant directly.
- A reload on a changed password value closes every unlock sealed under the former value, as a restart does; an unlock past its week admits nothing. Covered end to end by `APP-TABLES-PASSWORD-READ-014`: a reload cannot change a variable's value, so the site sets two variables at the start and the reload points the table and its page at the other one.
- A reload whose `readPassword` variable holds fewer than 12 characters is refused and the running configuration stays. Covered end to end by `APP-TABLES-PASSWORD-READ-015`.
- The wrong-password limit of a page door is counted per server process and keeps its count across a reload of the configuration. Covered end to end by `APP-FORMS-610` (`docs/user-stories/as-developer/forms/access-control.md`).
- `HEAD` on a records read the unlock opened answers as `GET` does, without the body.
- A file of an unlocked table reaches the visitor as a signed address, valid for its lifetime, as for any reader of the table.

### Implementation References

- Schema: `src/domain/models/app/tables/permissions.ts` (`readPassword`, `TableReadPasswordSchema`)
- Page password door: `src/presentation/api/forms/shared-password-door.ts`
- E2E: `specs/tables/permissions/password-read-grant.spec.ts`
- Decision: DEC-1540 point 6 and its Amendments A1 and A3

---

## Regression Tests

| Spec ID                                        | Workflow                                                                                      | Status |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------- | ------ |
| `APP-TABLES-PERMISSIONS-REGRESSION`            | Developer configures RBAC and permissions work correctly                                      | `[x]`  |
| `API-TABLES-PERMISSIONS-CHECK-REGRESSION`      | User checks table permissions                                                                 | `[x]`  |
| `API-TABLES-PERMISSIONS-CHECK-REGRESSION-2`    | A caller refused a table learns nothing of it from its permission map                         | `[x]`  |
| `API-TABLES-PERMISSIONS-FIELD-REGRESSION`      | Complete field permission enforcement workflow                                                | `[x]`  |
| `APP-TABLES-PERMISSION-INHERITANCE-REGRESSION` | Permission inheritance workflow                                                               | `[ ]`  |
| `APP-TABLES-PASSWORD-READ-REGRESSION`          | A club member types the password once and reads the directory on every door, and nothing more | `[x]`  |

---

## Coverage Summary

| User Story                | Title                        | Spec Count             | Status   |
| ------------------------- | ---------------------------- | ---------------------- | -------- |
| US-TABLES-PERMISSIONS-001 | Table-Level Access Control   | 38                     | Partial  |
| US-TABLES-PERMISSIONS-002 | Role-Based Access Control    | 17                     | Complete |
| US-TABLES-PERMISSIONS-003 | Field-Level Permissions      | 10                     | Complete |
| US-TABLES-PERMISSIONS-004 | API Field Permission Enforce | 43                     | Complete |
| US-TABLES-PERMISSIONS-005 | Permission Inheritance       | 9                      | Partial  |
| US-TABLES-PERMISSIONS-006 | Check User Permissions       | 10                     | Complete |
| US-TABLES-PERMISSIONS-007 | Password Read Grant          | 17                     | Complete |
| **Total**                 |                              | **144 + 6 regression** |          |
