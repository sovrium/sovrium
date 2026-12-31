# User Access Junction (Multi-Tenant Scoping)

> **Feature Area**: Tables — Permissions (multi-tenant access junction)
> **Schema**: `src/domain/models/app/tables/permissions.ts` (`UserAccessRowSchema`)
> **E2E Specs**: `specs/tables/permissions/user-access-junction.spec.ts`

---

## Overview

The `user_access` junction is the **engine-level primitive** that powers
multi-tenant scoping in Sovrium portals. Each row grants a user access to
**one or more records** in **one app table** with **one role**. The schema is
fully generic and table-agnostic: `table_slug` + `record_ids` + `role` —
which means an app schema declares its own scope tables (via
`auth.scopeTables`) and roles (via `auth.roles`) without engine code changes.

This is intentionally **more flexible than every surveyed competitor**:

- **Noloco** assumes one Company per user (single-tenant lookup)
- **Stacker** ties access to a single user-record relationship field
- **Glide** uses email-string Row Owners with no role granularity
- **Airtable Interfaces** uses workspace/base permissions per user (single
  workspace per role)

Sovrium's `(user, table_slug, record_ids[], role)` tuple supports all of
those patterns AND multi-record assignments (a fractional CFO with three
client engagements) AND mixed-table scopes (engineer with `clients` access
plus `projects` access to a different set of records).

---

## US-TABLES-PERMISSIONS-USER-ACCESS-JUNCTION: User Access Junction

**As a** developer,
**I want to** grant users access to specific records in scope tables with a
specific role,
**so that** I can build multi-tenant portals where each customer sees only
the records they're entitled to, with the role-spectrum granularity the
business requires.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: customer-admin
    - name: customer-member
    - name: engineer
  scopeTables: [clients, projects]
```

The junction itself is created automatically by the engine when
`auth.scopeTables` is non-empty. Apps interact with it through the records
API (`/api/tables/user_access/records`) using the standard CRUD endpoints.

### Junction Row Shape

| Column     | Type      | Notes                                                           |
| ---------- | --------- | --------------------------------------------------------------- |
| id         | UUID PK   | Auto-generated                                                  |
| user_id    | UUID FK   | Foreign key to Better Auth `user.id`                            |
| table_slug | String    | Validated against `auth.scopeTables` at insert time             |
| record_ids | UUID[]    | Non-empty; engine flattens these for `$currentUser.assignments` |
| role       | String    | Validated against `auth.roles[].name` at insert time            |
| created_at | Timestamp | Audit                                                           |
| created_by | UUID      | Audit (which user granted the access)                           |

A change (`PATCH`) takes `record_ids`, `role`, or both, under `fields`. Any other
name answers `400` naming it and changes nothing, `recordIds` included. A change
naming a role alone changes it on every record the grant names.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                                                                                                 | Status |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-USERACCESS-001          | A row with `table_slug=clients`, `record_ids=['c1']` grants access to records `c1` AND records related back via Stacker-style ownership chains                                                                                                                                                                                                            | ✅     |
| APP-TABLES-USERACCESS-002          | A row with `table_slug=projects`, `record_ids=['p1','p2']` grants access ONLY to those two specific records                                                                                                                                                                                                                                               | ✅     |
| APP-TABLES-USERACCESS-003          | Engine rejects a row with `table_slug` not in `auth.scopeTables` (returns 400 with explanatory message)                                                                                                                                                                                                                                                   | ✅     |
| APP-TABLES-USERACCESS-004          | Engine rejects a row with `role` not in `auth.roles[].name`                                                                                                                                                                                                                                                                                               | ✅     |
| APP-TABLES-USERACCESS-005          | Engine rejects a row with empty `record_ids` array                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-TABLES-USERACCESS-006          | A user can have multiple rows: different `table_slug` values, OR same table with different `record_ids`+`role`                                                                                                                                                                                                                                            | ✅     |
| APP-TABLES-USERACCESS-007          | `user_access.role` is independent of Better Auth global role (a global `member` may have row `role: 'customer-admin'`)                                                                                                                                                                                                                                    | ✅     |
| APP-TABLES-USERACCESS-008          | `created_at` and `created_by` audit columns capture grant provenance                                                                                                                                                                                                                                                                                      | ✅     |
| APP-TABLES-USERACCESS-REGRESSION   | User can complete full junction-table workflow                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-TABLES-USERACCESS-009          | A non-admin cannot mint a `user_access` grant, including one for itself                                                                                                                                                                                                                                                                                   | ✅     |
| APP-TABLES-USERACCESS-010          | A non-admin cannot enumerate the grant table: `GET /api/tables/user_access/records` answers `404`, never the roster of who holds which grant                                                                                                                                                                                                              | ✅     |
| APP-TABLES-USERACCESS-011          | A value the database refuses (a NUL character in a grant or in the `?user_id=` filter) answers the sanitized `400` of a refused value: no SQL text, bound value or driver message reaches the caller                                                                                                                                                      | ✅     |
| APP-TABLES-USERACCESS-012          | On a scope table, whose ids are generated text, reading one record by its id answers the record, as it does for an integer id; an id naming no record still answers `404`                                                                                                                                                                                 | ✅     |
| APP-TABLES-USERACCESS-013          | On a scope table, updating (`PATCH`) and deleting (`DELETE`) one record by its text id succeed                                                                                                                                                                                                                                                            | ✅     |
| APP-TABLES-USERACCESS-014          | On a scope table, a batch update names its records by their text ids and updates every one of them, reporting the count it updated                                                                                                                                                                                                                        | ✅     |
| APP-TABLES-USERACCESS-015          | An edit page bound to a scoped record opens on the record's values, and saving it without scripts (the native `POST …/records/:id/update`) stores the change                                                                                                                                                                                              | ✅     |
| APP-TABLES-USERACCESS-016          | An admin reads one grant by its id (`GET /api/tables/user_access/records/:id`); an id naming no grant answers `404`                                                                                                                                                                                                                                       | ✅     |
| APP-TABLES-USERACCESS-017          | An admin changes the records or the role of a grant (`PATCH …/user_access/records/:id`), under the same validation as minting; the grant's account and table cannot change; the account reads what the grant now names on its next request                                                                                                                | ✅     |
| APP-TABLES-USERACCESS-018          | An admin revokes a grant (`DELETE …/user_access/records/:id`, `204`): the grant is erased, not hidden, and the account loses the records only that grant gave it on its next request                                                                                                                                                                      | ✅     |
| APP-TABLES-USERACCESS-019          | A non-admin, the grant's own holder included, can neither read, change nor revoke a grant: each answers `404`, and the grant is left as it was                                                                                                                                                                                                            | ✅     |
| APP-TABLES-USERACCESS-020          | An admin lists the grants naming one record with `?table_slug=<table>&record_id=<id>`                                                                                                                                                                                                                                                                     | ✅     |
| APP-TABLES-USERACCESS-021          | An admin lists one account's grants by its email address with `?user_email=<address>`, matched without regard to case and combinable with the other filters; an address no account holds answers an empty list                                                                                                                                            | ✅     |
| APP-TABLES-USERACCESS-022          | Each grant a listing answers names its account (`user_email`, `user_name`, absent when the grant names no existing account) and labels each of its records (`record_labels`, in the order of `record_ids`): the value of the scope table's first single-line-text field that is not write-only, or the record id when there is none                       | ✅     |
| APP-TABLES-USERACCESS-023          | On an app that declares no `auth.scopeTables`, an admin's grant listing answers an empty list rather than `404`; minting a grant is still refused, and a non-admin's listing is still `404`                                                                                                                                                               | ✅     |
| APP-TABLES-USERACCESS-024          | A scope table whose first single-line-text field is write-only labels a granted record with its first readable single-line-text field; the write-only value appears nowhere in the listing, not even to an admin                                                                                                                                          | ✅     |
| APP-TABLES-USERACCESS-025          | On PostgreSQL, a many-to-many relationship whose related table is a scope table starts, and links records by their text ids                                                                                                                                                                                                                               | ✅     |
| APP-TABLES-USERACCESS-026          | Minting a grant for a `user_id` that names no account answers `400` naming `user_id`, and stores nothing                                                                                                                                                                                                                                                  | ✅     |
| APP-TABLES-USERACCESS-027          | Minting a grant whose `record_ids` names an id that is no record of `table_slug` answers `400` naming `record_ids` and the id, and stores nothing, not even the ids that do exist; a change naming such an id is refused the same way and leaves the grant as it was                                                                                      | ✅     |
| APP-TABLES-USERACCESS-028          | Minting a grant for an account, table and role the account already holds a grant for adds the new records to that grant, answered `200` with its id, instead of storing a second one; minting records it already names answers `200` and changes nothing; a different role still mints a grant of its own, answered `201`                                 | ✅     |
| APP-TABLES-USERACCESS-029          | Changing a grant's `role` to a role the account already holds a grant under on that table merges the changed grant's records into the grant held under that role, answered `200` with that grant's id, and the changed grant no longer exists; a change to a role the account holds no grant under changes the grant in place                             | ✅     |
| APP-TABLES-USERACCESS-030          | A record in the trash is no record a grant may name: minting or changing a grant to name only such an id answers `400` naming `record_ids` and the id, and stores nothing; a grant over a record trashed after it was granted is left as it is, and restoring the record gives the access back                                                            | ✅     |
| APP-TABLES-USERACCESS-031          | On a table that declares no field rule, a reader whose own role may not open the table and who holds a grant on some of its records lists exactly the granted records: a record the row rule passes but no grant of hers names is not listed, and reading it by its id answers `404`. A grant's role counts on the records the grant names only           | ✅     |
| APP-TABLES-USERACCESS-032          | A scope table renamed in the config under the id its author wrote keeps its grants: an account granted one record still reads it, and only it, under the new name                                                                                                                                                                                         | ✅     |
| APP-TABLES-USERACCESS-033          | A change of a grant holding a name the route does not know, among its fields or beside them, is refused with `400` naming it and the grant keeps its records and its role                                                                                                                                                                                 | ✅     |
| APP-TABLES-USERACCESS-034          | On a scope table, a grant's role rules the records the grant names: changing, deleting or restoring any other record she reads, one at a time, by batch, bulk or upsert, follows the role of her account, and a refusal answers `404`. Two grants under two roles each rule their own records; a batch naming a record she may not write is refused whole | ✅     |
| APP-TABLES-USERACCESS-REGRESSION-4 | Tasks span several scope-table projects on PostgreSQL                                                                                                                                                                                                                                                                                                     | [ ]    |

### Who May Mint And Who May Read A Grant (APP-TABLES-USERACCESS-009 / -010)

Everything above describes what a grant _means_ once it exists. These two
criteria fix who may create one and who may see the set of them.

**Minting (-009).** Only an admin mints a grant. Anyone else is refused, no row
lands, and the caller's effective access is unchanged afterwards: the criterion
asserts all three.

**Reading (-010).** The grant table is the roster of who has access to which
records, so it is the admin's to read too. `GET /api/tables/user_access/records`
answers `404` to a non-admin rather than `403`, per the standing
anti-enumeration rule (S1).

### Scope Tables Are Keyed By Text (APP-TABLES-USERACCESS-012 to -015)

A table listed in `auth.scopeTables` gets a generated text primary key instead
of an integer, so a grant can name its records in one portable column. Every
route that addresses one record by its id must therefore accept a text id on
such a table exactly as it accepts an integer on any other: reading, updating,
deleting, a batch update naming the ids in its body, and the native
`…/records/:id/update` an edit form posts without scripts. A relationship
picker and a record drawer look a linked record up through the same
single-record read, so they follow from -012.

The check that an id _could_ be a key — the one that answers a malformed id
`404` before any query runs — reads the same effective key the database was
built with.

### Managing A Grant (APP-TABLES-USERACCESS-016 to -020)

Revoking a grant is a hard delete: a revoked grant leaves nothing a later query
could bring back.

The same admin-only gate as minting applies to every one of these routes
(-009, -010), and a refusal answers `404`. A change keeps the grant's account
and table: moving a grant to someone else is a revocation and a new grant. `?table_slug=&record_id=` answers "who can see this
record?", the question an operator console and an automation both ask (an
automation asks it through the `auth` action that lists a record's grantees).

### A Grant Names Real Accounts And Real Records, Once Per Role (APP-TABLES-USERACCESS-026 to -030)

- **An unknown account or record is a refused value (`400`), not a `404`.**
  Only an admin-equivalent role reaches this validation (-009); everyone else
  is refused with `404` before the body is read. An admin may already list
  every account and read every record, so naming which value is wrong tells
  them nothing they could not learn, and lets a console show the field to fix.
  The refusal names the field (`user_id`, `record_ids`) and, for a record, the
  id that names nothing; it never names the database (-011). A grant with one
  missing record is refused whole: storing the rest would make the operator's
  request half-true. A change naming a missing record is refused the same way.
- **One grant per account, table and role.** A second mint for the same three
  adds its records to the grant that exists, exactly as the `grantAccess`
  automation action does (`changed: false` when nothing moved), and answers
  `200` with that grant's id rather than `201`: nothing was created. A record
  the grant already names is not repeated. A different role on the same table
  is a different grant (-006), since one person can manage a project and use
  it as a client at once.
- **Grants stored before this rule** — an account since erased by hand, a
  record since deleted — are still listed as they are (-022): no road writes
  them any more, but a listing must still read what a database holds.

- **A change never makes a second grant for one role (-029).** Changing a
  grant's role to one the account already holds a grant under on that table
  folds it into that grant: the grant that was there first survives with its
  id, its records joined by the changed grant's (not repeated, in the order
  first granted), and the changed grant is removed. The answer is the grant
  that survives. A change to a role the account holds no grant under changes
  the grant in place.
- **A trashed record is not a grantable record (-030).** A record in the trash
  is refused as a record id that names nothing, on a mint and on a change.
  A grant that already names a record when it goes to the trash is left
  alone: trashing is reversible, and a restore must give back exactly the
  access the record had, without anyone re-granting it.

The invitation road follows the same rule: an invitee inherits one grant per
scope table, under the invited role, naming every record the inviter reaches
there (`US-AUTH-SCOPED-INVITATIONS`, `API-AUTH-SCOPED-INVITE-004`).

Decision: DEC-655.

### Reading A Grant Without A Second Request (APP-TABLES-USERACCESS-021 to -023)

A listing is read by people as often as by programs, and a grant made of raw ids
answers nothing a person can act on. So every grant a listing returns carries,
read-only and computed when it is read, the account's address and name and a
label for each record it names. A record's label is the value of its table's
first declared single-line-text field that is not write-only — the field a
person names a project or a client by — and falls back to the record id when the
table declares no such field, the value is empty, or no record has that id. A
write-only field is skipped because its value is returned to no role, the admin
included: a door code or a passphrase kept in a table's first text field must
never be printed as the record's name (-024). None of it is stored on the
grant, and a write never accepts it.

`?user_email=` narrows the listing to one account by its address, for a reader
that knows the person rather than their id. It is caller-supplied exactly like
`?user_id=`, so it changes nothing about who may list: the admin gate runs
first, and everyone else still gets `404`.

An app that declares no scope tables can hold no grant. Its listing answers an
admin the true state, an empty list, so a reader shows "no access granted"
instead of interpreting an error; minting stays refused there, because there is
no table a grant could cover.

### A Scope Table Can Be The Target Of A Many-To-Many Link (APP-TABLES-USERACCESS-025)

The link table a many-to-many relationship creates keys a scope table by the
same text id every other road uses, on both engines. A link to a scope table is
what a membership rule reads (`projects contains
$currentUser.assignments.projects`, see the row rule membership story).

### Competitive Precedent

- **Noloco** — "User's Company" is a single relationship lookup. Multi-Client
  customers (fractional CFOs) are an explicit pain point. Sovrium's
  multi-row design solves this directly.
- **Stacker** — Ownership filter operates on a single user-record
  relationship. Sovrium's `record_ids[]` array generalizes that pattern.
- **Glide** — Row Owners are email-string scalars per row. Sovrium's
  UUID-keyed junction supports role granularity Glide cannot.
- **Retool Embedded** — Tenant ID is a JWT claim (server-side
  responsibility). Sovrium's junction is the database-of-record for grants;
  no JWT-claim juggling.

### Implementation References

- **Schema**: `src/domain/models/app/tables/permissions.ts` —
  `UserAccessRowSchema`
- **Auth Config**: `src/domain/models/app/auth/index.ts` — `scopeTables`,
  `roles` provide the validation allowlists
- **Resolver**: Z-1 `$currentUser.assignments.<tableSlug>` reads from this
  junction at request time
- **Defense-in-depth**: Z-3 `tablePermissions.read.when` predicates
  consume the same junction for server-side row-level enforcement
