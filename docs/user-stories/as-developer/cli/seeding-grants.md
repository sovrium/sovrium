# Seeding Access Grants

> **Feature Area**: CLI - Seeding
> **Schema**: `src/domain/models/seed/seed-users.ts`
> **E2E Specs**: `specs/cli/seeding-grants.spec.ts`
> **Canonical Story**: [Seeding Data](./seeding-data.md) (`US-CLI-SEEDING-DATA`)
> **Status**: `[x]` Complete

---

## Overview

An app that lists tables in `auth.scopeTables` decides who sees which of their records through grants, so a seeded client portal needs the grants as well as the accounts and the records. `grants` on an account in `seed/users.yaml` gives that account its grants, written with the same `@<table>.<key>` references a table seed file uses:

```yaml
# seed/users.yaml
users:
  - email: margot@harbourworks.example
    name: Margot Lefèvre
    role: admin
  - email: nadia@quayside.example
    name: Nadia Benali
    role: member
    grants:
      - table: projects
        records: ['@projects.harbour-refit', '@projects.quay-lighting']
        role: client
```

### Rules

- A grant names **one scope table** (listed in `auth.scopeTables`), **at least one record of that table**, and **one role** (declared in `auth.roles`). A record written as a reference into another table, or as a bare id, is refused when the file is read.
- Grants are written **after the tables**, once every key resolves to the id the database gave its record. A key no seed file defines, a table that is not a scope table, or an undeclared role is refused **before anything is written** — no account, no record, no grant — with the file, the account and the reason.
- A run restricted with `--table` writes the grants over the tables it seeds and **leaves the others alone**: a grant whose table the run does not seed is neither written nor an error.
- A replay (`--mode upsert`, the nightly reset of a demo) leaves **one** grant per account, table and role, naming the same records — never a second copy.
- Several entries of one account with the **same table and role** combine into that one grant, naming every record any of them lists. Combining, rather than refusing the file, keeps a roster written one line per project valid — the shape an export from another tool produces. A replay brings the grant to the records the file names now, so a record dropped from every entry is no longer granted.
- A reference that resolves to a record **in the trash** is refused, naming the account and the reference, and the account's grant is left as it was (`CLI-SEED-GRANT-007`, DEC-655). The case arises on a later run whose table is not rewritten — the default `--mode if-empty` leaves a table that already holds rows alone, so its references are looked up in the database — after someone trashed one of its records.

### Why on the account, and not in a file of its own

A grant has no meaning without its account, and the account file is the one place the account is named by email rather than by an id the auth layer invents. Writing the grants beside the account keeps the person and what they may see in one entry a reviewer can read at once, and needs no new `@user:` reference to join them back together. A separate `seed/user_access.yaml` would be a file of rows keyed by references in both directions, for no gain in what it can express.

---

## US-CLI-SEEDING-GRANTS: Seed Access Grants

**As a** template author or demo operator,
**I want to** give a seeded account its access grants in `seed/users.yaml`,
**so that** a seeded client portal opens with each client seeing exactly the records granted to them, with no script to run after the seed.

### Acceptance Criteria

| Spec ID            | Criterion                                                                                                                                                     | Status |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-SEED-GRANT-001 | An account seeded with grants holds them, naming the records by their ids, and reads exactly those records once signed in                                     | ✅     |
| CLI-SEED-GRANT-002 | A grant naming a record key no seed file defines is refused before anything is written, naming the file, the account and the reference                        | ✅     |
| CLI-SEED-GRANT-003 | A grant over a table that is not a scope table, or under a role the app does not declare, is refused before anything is written                               | ✅     |
| CLI-SEED-GRANT-004 | Seeding again in `upsert` mode leaves each grant once, naming the same records                                                                                | ✅     |
| CLI-SEED-GRANT-005 | A run restricted with `--table` to other tables writes no grant over a table it does not seed, and is not refused for it                                      | ✅     |
| CLI-SEED-GRANT-006 | Several grant entries of one account with the same table and role combine into one grant naming every record they list, and a replay keeps exactly that grant | ✅     |
| CLI-SEED-GRANT-007 | A grant naming a record that is in the trash is refused, naming the account and the reference, and the grant the account already holds is left as it was      | ✅     |

### Regression Tests

| Spec ID                   | Workflow                                                                                 | Status |
| ------------------------- | ---------------------------------------------------------------------------------------- | ------ |
| CLI-SEED-GRANT-REGRESSION | An operator seeds a client portal whose clients see exactly the projects granted to them | ⏳     |

### Implementation References

- **Schema**: `src/domain/models/seed/seed-users.ts` (`grants`, `SeedGrantSchema`; a grant naming no record, or a record that is not a reference into the grant's own table, is refused on decode)
- **Command**: `src/cli/commands/seed/accounts.ts` (`planAccounts` — where grants are checked against `auth.scopeTables` and `auth.roles` before anything is written)
- **Grant writer**: the `UserAccessRepository` port, the same one the access-grant routes write through
- **E2E Spec**: `specs/cli/seeding-grants.spec.ts`

---

## Coverage Summary

| User Story            | Title              | Spec Count       | Status   |
| --------------------- | ------------------ | ---------------- | -------- |
| US-CLI-SEEDING-GRANTS | Seed Access Grants | 7 + 1 regression | Complete |
