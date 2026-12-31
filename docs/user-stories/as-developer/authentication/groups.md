# Groups

> **Feature Area**: Authentication - Groups
> **Schema**: `src/domain/models/app/auth/groups/`
> **Terminology**: "Groups" is the canonical user-facing term throughout Sovrium. "Teams" appears only as proper-noun references to Better Auth's internal model (the organization plugin's `Team` type). See [ADR 014](../../../architecture/decisions/014-groups-as-canonical-term.md) for the convention.

---

## Overview

Role-based access control (RBAC) assigns each user a single role (admin, member, viewer, or custom). Real-world applications often need to organize users into **groups** that cut across roles:

- A "Marketing" group that includes members and editors who all need access to marketing tables
- A "Finance" group that restricts sensitive data to a specific set of users
- A "Project Alpha" group with cross-functional members from different departments

Groups complement roles by providing **many-to-many user-to-group membership**. A user can belong to multiple groups, and permissions can reference groups alongside roles.

### Competitive Landscape

| Platform        | Implementation                                                                                      | Key Strengths                                                     | Limitations                                                     |
| --------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------- |
| **Airtable**    | User Groups (Enterprise) — groups of users invited to workspaces/bases with shared permission level | Simple model, most-permissive-wins resolution                     | Enterprise-only, no nested groups                               |
| **Notion**      | Groups + Teamspaces — groups for bulk membership, teamspaces for content boundaries                 | Groups streamline teamspace membership, open/closed/private types | Groups are purely membership containers, not permission holders |
| **Retool**      | Permission Groups — users added to groups, groups granted Use/Edit/Own on apps/resources            | Clear separation of RBAC (org settings) vs groups (object access) | Custom groups require Business/Enterprise plan                  |
| **Better Auth** | Organization plugin with Teams — members grouped within organizations, role-based permissions       | Native teams support, custom permissions per role                 | Teams scoped to organizations, no standalone groups             |

### Sovrium Approach

Sovrium implements groups as a **configuration-as-code** primitive defined in `auth.groups`. Groups are:

- **Declarative**: Defined in YAML/JSON/TypeScript config, not through a UI
- **Permission-compatible**: Groups can be referenced anywhere roles are used in permission arrays
- **Flat by default**: No nested groups (simplicity over complexity)
- **Self-hosted**: No external service dependency, groups stored in local database

**In an app serving several organisations** (`auth.organizations`), groups stay the app's: the config names them and staff give them, to people of any organisation. A group opens records inside the person's organisation and never reaches another one. An organisation has no groups of its own; `organization:owner` and `organization:member` are its two roles (`tenant-organizations.md`).

Permission resolution follows the **most-permissive-wins** rule (consistent with Airtable): if a user's role grants `read` and their group grants `update`, the user gets both `read` and `update`.

---

## US-AUTH-GROUPS-001: Define Groups in Auth Config

**As a** developer building a Sovrium app,
**I want to** define groups in my app configuration with a name, description, and default role,
**so that** I can organize users into logical groups for permission management.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  defaultRole: member
  roles:
    - name: editor
      description: 'Can edit content'
      level: 30
  groups:
    - name: marketing
      description: 'Marketing department'
    - name: finance
      description: 'Finance group with access to financial data'
    - name: project-alpha
      description: 'Cross-functional group for Project Alpha'
```

### Acceptance Criteria

| Spec ID             | Criterion                                                                    | Status |
| ------------------- | ---------------------------------------------------------------------------- | ------ |
| APP-AUTH-GROUPS-001 | Groups defined in `auth.groups` array with `name` and optional `description` | ✅     |
| APP-AUTH-GROUPS-002 | Group names must be unique (no duplicates)                                   | ✅     |
| APP-AUTH-GROUPS-003 | Group names follow naming convention (lowercase, alphanumeric, hyphens)      | ✅     |
| APP-AUTH-GROUPS-004 | Empty groups array is valid (no groups configured)                           | ✅     |
| APP-AUTH-GROUPS-005 | Schema validation error for duplicate group names                            | ✅     |
| APP-AUTH-GROUPS-006 | Schema validation error for invalid group name format                        | ✅     |
| APP-AUTH-GROUPS-007 | Group names cannot conflict with built-in or custom role names               | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/auth/groups/`

---

## US-AUTH-GROUPS-002: Assign Users to Multiple Groups

**As a** developer,
**I want to** assign users to one or more groups,
**so that** users inherit permissions from all their group memberships.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  groups:
    - name: marketing
      description: 'Marketing department'
    - name: project-alpha
      description: 'Cross-functional Project Alpha group'
```

### API Usage (Native Better Auth Organization Team Endpoints)

```
# Add user to team (group)
POST /api/auth/organization/add-team-member
{ "teamId": "<team-uuid>", "userId": "user-123" }

# Remove user from team
POST /api/auth/organization/remove-team-member
{ "teamId": "<team-uuid>", "userId": "user-123" }

# List team members
GET /api/auth/organization/list-team-members?teamId=<team-uuid>

# List all teams (filter by membership client-side)
GET /api/auth/organization/list-teams

# Get full organization data including all team memberships
GET /api/auth/organization/get-full-organization
```

> **Note**: Better Auth uses POST for all mutations (not REST DELETE/PATCH) and identifies
> teams by UUID, not by name. See `docs/infrastructure/auth/organization-plugin.md` for
> the full endpoint reference.

### Assigning membership by name

The native team endpoints identify a group by its team UUID and, for an API-key caller, need
the `organizationId` too. Three doors assign membership by the group's NAME instead, with
the organization resolved by the server:

- the `auth` action's `addToGroup` / `removeFromGroup` operators, also callable from code as
  `context.actions.auth.*` — `US-AUTOMATIONS-ACTIONS-AUTH-ADD-TO-GROUP`,
  `US-AUTOMATIONS-ACTIONS-AUTH-REMOVE-FROM-GROUP`;
- `PUT /api/admin/users/:userId/groups` with `{ "groups": [...] }`, the whole desired set —
  `US-ADMIN-DASHBOARD-AUTH-ENDUSERS` (`ADMIN-DASHBOARD-DATA-USERS-043 .. -047`);
- the console's **Change groups** control in the Users directory — same story (`-048`).

A literal group name an `auth` action uses must be declared in `auth.groups`
(`APP-AUTH-GROUPS-042`, below in US-AUTH-GROUPS-006).

### Acceptance Criteria

| Spec ID             | Criterion                                                                         | Status |
| ------------------- | --------------------------------------------------------------------------------- | ------ |
| APP-AUTH-GROUPS-008 | Users can be assigned to one or more groups                                       | ✅     |
| APP-AUTH-GROUPS-009 | Users can be removed from groups without affecting other memberships              | ✅     |
| APP-AUTH-GROUPS-010 | A user's effective permissions combine role permissions and all group permissions | ✅     |
| APP-AUTH-GROUPS-011 | Permission resolution uses most-permissive-wins across role and all groups        | ✅     |
| APP-AUTH-GROUPS-012 | Removing a user from a group immediately revokes group-granted permissions        | ✅     |
| APP-AUTH-GROUPS-013 | Users with no group memberships fall back to role-only permissions                | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/auth/groups/`

---

## US-AUTH-GROUPS-003: Group-Based Table Permissions

**As a** developer,
**I want to** reference groups alongside roles in table permission arrays,
**so that** I can grant table access based on group membership.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: editor
      level: 30
  groups:
    - name: marketing
      description: 'Marketing department'
    - name: finance
      description: 'Finance group'

tables:
  - name: campaigns
    permissions:
      read: all
      create: ['admin', 'editor', 'group:marketing']
      update: ['admin', 'editor', 'group:marketing']
      delete: ['admin']
  - name: invoices
    permissions:
      read: ['admin', 'group:finance']
      create: ['admin', 'group:finance']
      update: ['admin', 'group:finance']
      delete: ['admin']
    fields:
      - name: amount
        type: currency
      - name: vendor
        type: text
    permissions:
      fields:
        - field: amount
          read: ['admin', 'group:finance']
          write: ['admin']
```

### Permission Format Extension

Groups are referenced with the `group:` prefix to distinguish them from roles:

| Format                         | Meaning                        | Example                                |
| ------------------------------ | ------------------------------ | -------------------------------------- |
| `all`                          | Everyone (including anonymous) | `read: all`                            |
| `authenticated`                | Any logged-in user             | `comment: authenticated`               |
| `['admin', 'editor']`          | Specific roles only            | `create: ['admin', 'editor']`          |
| `['admin', 'group:marketing']` | Roles and groups mixed         | `update: ['admin', 'group:marketing']` |

On a field rule, a group counts on the `read` side only. A field `read` grant naming a group opens
the column to that group's members wherever records are read — lists, single records, the trash,
CSV export, search, `filter`, `sort`, `groupBy` and `aggregate`, the record a write hands back, the
record history, the table definition, view definitions, the permissions map and the MCP record
tools — and a caller in no group or another group still reads none of it. A field's `write`
audience is matched against the caller's role: a `group:` entry there admits nobody but an admin,
and the permissions map reports that field as not writable.

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                                                                                  | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTH-GROUPS-014                      | Permission arrays accept `group:` prefixed entries                                                                                                                                                                                                                                         | ✅     |
| APP-AUTH-GROUPS-015                      | `group:marketing` grants access to all members of the marketing group                                                                                                                                                                                                                      | ✅     |
| APP-AUTH-GROUPS-016                      | Roles and groups can be mixed in the same permission array                                                                                                                                                                                                                                 | ✅     |
| APP-AUTH-GROUPS-017                      | Schema validation error when permission references undefined group                                                                                                                                                                                                                         | ✅     |
| APP-AUTH-GROUPS-018                      | Field-level permissions also accept group references                                                                                                                                                                                                                                       | ✅     |
| APP-AUTH-GROUPS-019                      | Group permissions combine with role permissions (most-permissive-wins)                                                                                                                                                                                                                     | ✅     |
| APP-AUTH-GROUPS-020                      | Returns 404 for users without matching role or group membership (prevents enumeration)                                                                                                                                                                                                     | ✅     |
| APP-AUTH-GROUPS-031                      | A member of the granted group reads the field on every listed record                                                                                                                                                                                                                       | ✅     |
| APP-AUTH-GROUPS-032                      | A member of the granted group reads the field on a single record                                                                                                                                                                                                                           | ✅     |
| APP-AUTH-GROUPS-033                      | A caller outside the granted group does not read the field, whether in no group or in another one                                                                                                                                                                                          | ✅     |
| APP-AUTH-GROUPS-034                      | A member of the granted group may filter, sort, aggregate and group by the field                                                                                                                                                                                                           | ✅     |
| APP-AUTH-GROUPS-035                      | Restoring a trashed record admits a member of the granted group exactly as deleting one does                                                                                                                                                                                               | ✅     |
| APP-AUTH-GROUPS-036                      | A batch restore admits a member of the granted group exactly as a batch delete does                                                                                                                                                                                                        | ✅     |
| APP-AUTH-GROUPS-037                      | Deleting a record from a form admits a member of the granted group exactly as the records API’s delete does                                                                                                                                                                                | ✅     |
| APP-AUTH-GROUPS-038                      | Pressing a record’s automation button admits a member of the granted group exactly as updating the record does                                                                                                                                                                             | ✅     |
| APP-AUTH-GROUPS-039                      | A caller in no group, in another group, or whose assignment and membership were just withdrawn is refused by every door onto the table as a table that does not exist, and writes nothing                                                                                                  | ✅     |
| APP-AUTH-GROUPS-DOOR-PARITY-REGRESSION   | A caller the records refuse is refused by every door onto the table                                                                                                                                                                                                                        | [ ]    |
| APP-AUTH-GROUPS-040                      | A viewer admitted to a table only through a group is offered no create or edit on its pages (no grid create or inline edit, no related-section create, no create form placed with `formRef`, a read-only update form), and a viewer the table names in its write grant is offered them all | ✅     |
| APP-AUTH-GROUPS-VIEWER-WRITES-REGRESSION | A viewer in a granted group is offered no write on a page, and a viewer the table names is offered every one                                                                                                                                                                               | [ ]    |
| APP-AUTH-GROUPS-041                      | A grid column declared `editable` and a record drawer offer a viewer admitted to a table only through a group no inline editor and no save button, and offer a viewer the table names in its write grant both                                                                              | ✅     |
| APP-AUTH-GROUPS-044                      | In an app declaring `auth.organizations`, a table opened to `group:finance` shows a person of that group the records of her organisation only, and a person of another organisation in the same group hers only                                                                            | ✅     |
| APP-AUTH-GROUPS-AUTHOR-WRITES-REGRESSION | A viewer in a granted group meets no editor and no save button an author declared, and a viewer the table names meets both                                                                                                                                                                 | [ ]    |

### A group opens a table to a viewer's reads, never to her writes

The records API judges a `viewer` account's writes on her own role alone, so a page offers her only
the writes the API accepts: a table she reads through a group offers her no create button, no inline
edit, no create in a related section, no create form, and draws its update form read-only. A table
that names `viewer` in its write grant offers her every one of them (APP-AUTH-GROUPS-040).

The same holds for a write the author declares: a grid column declared `editable` gives her no
inline editor, and a record drawer draws no save button when she may change none of its fields, on a
table she reads through a group; a table naming `viewer` in its write grant offers both
(APP-AUTH-GROUPS-041).

### Groups and row-level rules

A `group:` grant counts wherever a role grant counts, including on a table that also declares
`rowLevelPermissions`. The row-level rule narrows which rows an admitted member reaches; it never
decides who is admitted. So a member granted a table through a group reads, lists, comments on,
creates and edits exactly the rows the rule shows them — the rows a member granted the same table
by role would reach — and a row the rule hides still answers as a missing one.

The group half of that contract on row-rule tables is covered where each operation is specified:
`APP-TABLES-TABLE-PERMISSIONS-029` to `-031` (read by id, list, create and update —
`docs/user-stories/as-developer/tables/permissions.md`), `API-TABLES-RECORDS-COMMENTS-PERMISSION-013`
(the comment thread — `docs/user-stories/as-developer/records-api/record-history.md`) and
`API-TABLES-RECORDS-CREATE-034` (a link to such a row —
`docs/user-stories/as-developer/records-api/crud-operations.md`). With all three shipped,
`APP-AUTH-GROUPS-010`, `-011` and `-019` hold on a table with a row rule exactly as on one without.

### Implementation References

- **Schema**: `src/domain/models/app/auth/groups/`, `src/domain/models/app/tables/permissions.ts`

---

## US-AUTH-GROUPS-004: Group-Based Page Access Control

**As a** developer,
**I want to** restrict page access by group membership,
**so that** internal pages are only visible to members of specific groups.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  groups:
    - name: marketing
      description: 'Marketing department'
    - name: executives
      description: 'Executive leadership'

pages:
  - name: Marketing Dashboard
    path: /marketing
    access: ['admin', 'group:marketing']
  - name: Executive Reports
    path: /executive-reports
    access: ['admin', 'group:executives']
  - name: Public Home
    path: /
    access: all
```

### Acceptance Criteria

| Spec ID             | Criterion                                                             | Status |
| ------------------- | --------------------------------------------------------------------- | ------ |
| APP-AUTH-GROUPS-021 | Page `access` arrays accept `group:` prefixed entries                 | ✅     |
| APP-AUTH-GROUPS-022 | Users in the referenced group can access the page                     | ✅     |
| APP-AUTH-GROUPS-023 | Users not in the group are denied access (redirect or 403)            | ✅     |
| APP-AUTH-GROUPS-024 | Schema validation error when page access references undefined group   | ✅     |
| APP-AUTH-GROUPS-025 | Page access combines role and group membership (most-permissive-wins) | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/auth/groups/`, `src/domain/models/app/pages/`

---

## US-AUTH-GROUPS-005: Admin API for Group Management

**As a** developer,
**I want to** manage groups and their members through the Better Auth organization API,
**so that** I can programmatically create, update, and delete groups (provisioned as Better Auth Teams under the hood) and manage membership without custom endpoints.

### API Endpoints (Native Better Auth Organization Plugin)

All team management uses Better Auth's native organization plugin endpoints at `/api/auth/organization/*`.
Better Auth uses **POST for all mutations** and identifies teams by **UUID**, not by name.

```
# Team CRUD (via native Better Auth organization plugin)
POST /api/auth/organization/create-team              # Create team
GET  /api/auth/organization/list-teams               # List all teams
GET  /api/auth/organization/get-team?teamId=<uuid>   # Get team details
POST /api/auth/organization/update-team              # Update team
POST /api/auth/organization/delete-team              # Delete team

# Membership management (via native Better Auth organization plugin)
POST /api/auth/organization/add-team-member          # Add member
POST /api/auth/organization/remove-team-member       # Remove member
GET  /api/auth/organization/list-team-members?teamId=<uuid>  # List members
GET  /api/auth/organization/get-full-organization    # Get org with all teams + members
```

> **Note**: There is no native "list teams for a specific user" endpoint. Use
> `get-full-organization` which returns all members and team assignments, or
> iterate through `list-teams` + `list-team-members`.

### Example: Create Team

```json
POST /api/auth/organization/create-team
{
  "name": "marketing"
}
```

### Example: Add Member

```json
POST /api/auth/organization/add-team-member
{
  "teamId": "a1b2c3d4-...",
  "userId": "user-123"
}
```

### Example: List Team Members Response

```json
GET /api/auth/organization/list-team-members?teamId=a1b2c3d4-...
{
  "members": [
    { "userId": "user-123", "name": "Alice Johnson", "email": "alice@example.com" },
    { "userId": "user-456", "name": "Bob Smith", "email": "bob@example.com" }
  ]
}
```

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                                                                                                                | Status |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-GROUPS-001                   | POST /organization/create-team creates a new team                                                                                                                                                                                                                                        | ✅     |
| API-AUTH-GROUPS-002                   | GET /organization/list-teams returns list of all teams                                                                                                                                                                                                                                   | ✅     |
| API-AUTH-GROUPS-003                   | GET /organization/get-team returns team details by teamId                                                                                                                                                                                                                                | ✅     |
| API-AUTH-GROUPS-004                   | POST /organization/update-team updates team data                                                                                                                                                                                                                                         | ✅     |
| API-AUTH-GROUPS-005                   | POST /organization/delete-team removes team and all memberships                                                                                                                                                                                                                          | ✅     |
| API-AUTH-GROUPS-006                   | POST /organization/add-team-member adds user to team                                                                                                                                                                                                                                     | ✅     |
| API-AUTH-GROUPS-007                   | POST /organization/remove-team-member removes user from team                                                                                                                                                                                                                             | ✅     |
| API-AUTH-GROUPS-008                   | GET /organization/list-team-members returns team member list                                                                                                                                                                                                                             | ✅     |
| API-AUTH-GROUPS-009                   | User team memberships can be determined via list-teams plus the member data; this test reads them back from `get-full-organization` (`list-team-members` itself is not called)                                                                                                           | ✅     |
| API-AUTH-GROUPS-010                   | Returns error for non-existent team                                                                                                                                                                                                                                                      | ✅     |
| API-AUTH-GROUPS-011                   | Returns error when adding user already in team                                                                                                                                                                                                                                           | ✅     |
| API-AUTH-GROUPS-012                   | Returns 401 for unauthenticated requests                                                                                                                                                                                                                                                 | ✅     |
| API-AUTH-GROUPS-013                   | Only admin/owner role can manage teams (returns 404 for non-admins, S1 anti-enumeration)                                                                                                                                                                                                 | ✅     |
| API-AUTH-GROUPS-014                   | Deleting a team removes all permission references (cascading cleanup, Sovrium-custom)                                                                                                                                                                                                    | ✅     |
| APP-AUTH-ORGANIZATION-LIST-SQLITE-001 | `list-teams` + `list-team-members` return the full nested organization (auto-seeded teams + populated `teamMembers` join) under the SQLite engine, which locks `api/auth/organization-team-routes.ts:36,117,135-137,181-269` for the SQLite branch of the Better Auth org-plugin adapter | ✅     |
| API-AUTH-GROUPS-015                   | The first account to sign up joins the organisation as a plain member unless it is an administrator, and an administrator who signs up later still manages groups and their members                                                                                                      | ✅     |
| API-AUTH-GROUPS-016                   | Every organisation and group change answers 404 to a caller who is not an administrator, even one whose membership records the organisation's owner, while reading the groups stays open to members                                                                                      | ✅     |
| API-AUTH-GROUPS-017                   | A caller who is not an administrator is answered 404 by the organisation's member list, its full description, its invitation list and the role of any account but her own, on both database engines; her own role and the groups stay readable, and an administrator reads all of it     | ✅     |
| API-AUTH-GROUPS-018                   | An administrator demoted to another role is no longer the organisation's owner, and becomes it again once made administrator                                                                                                                                                             | ✅     |
| APP-AUTH-GROUPS-045                   | In an app declaring `auth.organizations`, an administrator adds a person to a group and removes her from it, an owner of an organisation gets 404 on both, and the store holding the groups is listed to nobody as an organisation                                                       | ✅     |
| API-AUTH-GROUPS-019                   | An account that is no longer an administrator is refused the members of a group it is not in, with the answer any member outside the group gets, even when its organisation role still says owner; an administrator outside the group reads them                                         | ✅     |
| API-AUTH-GROUPS-020                   | The groups another account is in are answered 404 to a caller who is not an administrator, and to an account that is no longer one even when its organisation role still says owner; each still reads the groups of her own account, and an administrator reads anyone's                 | ✅     |

### Who may change the organisation

Group and organisation changes belong to the app's administrators — the accounts holding `admin` or a role at its level — and to nobody else. Creating, renaming or deleting a group, adding or removing its members, inviting someone, changing a member's role and editing the organisation itself all answer `404` to any other caller, the answer a route that does not exist gives. Reading the groups stays open to members; who is in a group is read by the people in it and by administrators. Which groups another account is in is read by administrators only, and anyone reads her own (`-020`).

Sign-up order confers nothing: the first account created is an ordinary member unless it is an administrator, and an administrator created after other people manages groups exactly as one created first. An organisation membership an earlier version marked as owner grants a non-administrator nothing, and an administrator made a plain member stops managing groups at once: who is an administrator is read from the account, never from the organisation role (`-019`). Where administrators need a passkey, the same routes ask for it ([passkeys.md](passkeys.md), `APP-AUTH-PASSKEYS-ADMIN-008`, `-009`).

### Implementation References

- **Native endpoints**: Better Auth organization plugin (`src/infrastructure/auth/better-auth/plugins/organization.ts`)
- **Endpoint docs**: `docs/infrastructure/auth/organization-plugin.md`
- **Sovrium-specific**: Cascading cleanup (API-AUTH-GROUPS-014) and maxMembers enforcement require custom middleware

---

## US-AUTH-GROUPS-006: Group Membership Limits and Validation

**As a** developer,
**I want to** configure limits on group membership,
**so that** I can control the size of groups and prevent unlimited growth.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  groups:
    - name: marketing
      description: 'Marketing department'
      maxMembers: 50
    - name: all-hands
      description: 'Company-wide group'
      # No maxMembers = unlimited
```

### Acceptance Criteria

| Spec ID             | Criterion                                                                                                                                                                 | Status |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTH-GROUPS-026 | Optional `maxMembers` limits the number of users in a group                                                                                                               | ✅     |
| APP-AUTH-GROUPS-027 | Returns 422 when adding a member would exceed maxMembers                                                                                                                  | ✅     |
| APP-AUTH-GROUPS-028 | Groups without maxMembers allow unlimited members                                                                                                                         | ✅     |
| APP-AUTH-GROUPS-029 | A user cannot be added to the same group twice (idempotency check)                                                                                                        | ✅     |
| APP-AUTH-GROUPS-030 | Schema validation error for maxMembers < 1                                                                                                                                | ✅     |
| APP-AUTH-GROUPS-042 | `sovrium validate` refuses an `auth` action (`addToGroup` / `removeFromGroup`) naming a group that `auth.groups` does not declare, and names the group                    | ✅     |
| APP-AUTH-GROUPS-043 | Adding a member to a full group says the group is full only to an administrator; a caller with no session is answered 401 and a member 404, as for any other group change | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/auth/groups/`

---

## Cross-Feature Dependencies

| Dependency            | Feature                                                             | Impact                                                |
| --------------------- | ------------------------------------------------------------------- | ----------------------------------------------------- |
| **Roles**             | `docs/user-stories/as-developer/authentication/role-definitions.md` | Groups extend the permission model built on roles     |
| **Table Permissions** | `docs/user-stories/as-developer/tables/permissions.md`              | Permission arrays extended to accept `group:` prefix  |
| **Page Access**       | `docs/user-stories/as-developer/pages/creating-pages.md`            | Page access arrays extended to accept `group:` prefix |
| **Better Auth**       | Organization plugin with teams                                      | Groups may leverage Better Auth teams under the hood  |

---

## Regression Tests

Each sub-feature is covered by a dedicated @regression spec instead of a single
catch-all — keeps individual runs under the CI per-spec time budget and lets
each sub-feature regress independently.

| Spec ID                                  | Workflow                                                                | Status |
| ---------------------------------------- | ----------------------------------------------------------------------- | ------ |
| `APP-AUTH-GROUPS-DEFINE-REGRESSION`      | Developer configures groups in auth config                              | `[x]`  |
| `APP-AUTH-GROUPS-ASSIGN-REGRESSION`      | Multi-group membership and permission combining                         | `[x]`  |
| `APP-AUTH-GROUPS-TABLE-REGRESSION`       | Group-based table permissions workflow                                  | `[x]`  |
| `APP-AUTH-GROUPS-FIELD-GRANT-REGRESSION` | A field read grant given to a group opens the field to its members only | `[x]`  |
| `APP-AUTH-GROUPS-PAGE-REGRESSION`        | Group-based page access control workflow                                | `[x]`  |
| `APP-AUTH-GROUPS-LIMITS-REGRESSION`      | Group membership limits and validation workflow                         | `[x]`  |
| `API-AUTH-GROUPS-REGRESSION`             | Admin manages groups and membership via API                             | `[x]`  |

---

## Coverage Summary

| User Story         | Title                           | Spec Count            | Status   |
| ------------------ | ------------------------------- | --------------------- | -------- |
| US-AUTH-GROUPS-001 | Define Groups in Auth Config    | 7                     | Complete |
| US-AUTH-GROUPS-002 | Assign Users to Multiple Groups | 6                     | Complete |
| US-AUTH-GROUPS-003 | Group-Based Table Permissions   | 19                    | Partial  |
| US-AUTH-GROUPS-004 | Group-Based Page Access Control | 5                     | Complete |
| US-AUTH-GROUPS-005 | Admin API for Group Management  | 22                    | Complete |
| US-AUTH-GROUPS-006 | Group Membership Limits         | 5                     | Complete |
| **Total**          |                                 | **64 + 7 regression** |          |

### Inspiration

- [Airtable User Groups](https://support.airtable.com/docs/user-groups) — Enterprise feature for bulk sharing with most-permissive-wins resolution
- [Notion Groups + Teamspaces](https://www.notion.com/help/create-and-manage-groups) — Groups for bulk membership management, teamspaces for content boundaries
- [Retool Permission Groups](https://docs.retool.com/permissions/quickstart) — Use/Edit/Own access levels per group
- [Better Auth Organization Plugin](https://better-auth.com/docs/plugins/organization) — Teams within organizations with role-based permissions
