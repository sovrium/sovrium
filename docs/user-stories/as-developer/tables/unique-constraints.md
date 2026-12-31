# Unique Constraints

> **Feature Area**: Tables - Unique Constraints
> **Schema**: `src/domain/models/app/tables/`
> **E2E Specs**: `specs/tables/unique-constraints.spec.ts`

---

## Overview

Sovrium supports unique constraints at the single-field level via the `unique: true` field property, and at the composite (multi-field) level via the table's `unique` entries, which may carry a `where` condition and a `name`. These constraints are enforced at the PostgreSQL database level and follow SQL standard behavior for NULL handling.

---

### Single-Field Unique Constraint

**As a** developer,
**I want to** mark individual fields as unique,
**so that** no two records can have the same value for that field.

#### Configuration

```yaml
tables:
  - id: 1
    name: users
    fields:
      - id: 1
        name: email
        type: email
        unique: true # No duplicate emails allowed
      - id: 2
        name: username
        type: text
        unique: true # No duplicate usernames allowed
      - id: 3
        name: name
        type: text
        unique: false # Duplicates allowed (default)
```

#### In an App Serving Several Organisations

In an app declaring `auth.organizations`, a unique field and a unique rule of a customer table hold inside each organisation: two customers may each have a project named `website`. A value only one customer may own, such as a domain name, says so with `across: all-organizations`. A customer choosing a value another one holds is told that it is taken, and nothing about who holds it.

```yaml
name: hosting

auth:
  strategies:
    - type: emailAndPassword
  organizations: {}

tables:
  - name: domains
    fields:
      - { id: 1, name: hostname, type: single-line-text }
      - { id: 2, name: label, type: single-line-text }
    unique:
      - { fields: [hostname], across: all-organizations }
      - { fields: [label] }
```

### Acceptance Criteria

> See [field-types/common/unique.md](field-types/common/unique.md) for single-field unique constraint acceptance criteria (`APP-TABLES-FIELD-UNIQUE-001` through `005`).

---

## US-TABLES-UNIQUE-CONSTRAINTS: Composite Unique Indexes and NULL Handling

**As a** developer,
**I want to** define composite unique indexes across multiple fields and rely on documented PostgreSQL NULL-handling semantics for unique constraints,
**so that** I can enforce uniqueness on field combinations, understand how NULL values interact with unique constraints, and design schemas correctly for optional unique fields.

### Configuration

```yaml
tables:
  # Composite unique index
  - id: 1
    name: order_items
    fields:
      - id: 1
        name: order_id
        type: integer
        required: true
      - id: 2
        name: product_id
        type: integer
        required: true
      - id: 3
        name: quantity
        type: integer
    unique:
      - { fields: [order_id, product_id], name: idx_order_product } # Same product can't be in order twice

  # 3-field composite
  - id: 2
    name: user_roles
    fields:
      - id: 1
        name: user_id
        type: integer
      - id: 2
        name: role_id
        type: integer
      - id: 3
        name: organization_id
        type: integer
    unique:
      - { fields: [user_id, role_id, organization_id], name: idx_user_role_org } # 3-field composite

  # Optional unique field (NULL handling)
  - id: 3
    name: profiles
    fields:
      - id: 1
        name: user_id
        type: integer
        required: true
      - id: 2
        name: phone
        type: phone
        required: false # Optional
        unique: true # Unique when provided
      - id: 3
        name: linkedin_url
        type: url
        required: false
        unique: true

  # Partial unique index (uniqueness only for non-NULL)
  - id: 4
    name: accounts
    fields:
      - id: 1
        name: name
        type: single-line-text
        required: true
      - id: 2
        name: username
        type: single-line-text
        required: false
    unique:
      - { fields: [username], where: 'username IS NOT NULL', name: idx_accounts_username_unique }

  # UNIQUE + CHECK for conditional NULL rules
  - id: 5
    name: members
    fields:
      - id: 1
        name: name
        type: single-line-text
        required: true
      - id: 2
        name: email
        type: email
        unique: true
        required: false
      - id: 3
        name: is_active
        type: checkbox
        default: false
    constraints:
      - name: chk_active_members_have_email
        check: '(is_active = false) OR (email IS NOT NULL)'
```

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                                                                                                                                   | Status |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-001             | A unique rule without a name gets the name the engine gives it: `uq_`, the table, its fields and its position                                                                               | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-002             | Update to duplicate combination returns constraint error                                                                                                                                    | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-003             | Composite unique index rejects a duplicate combination and allows a distinct one                                                                                                            | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-004             | Index exists and is queryable via pg_indexes                                                                                                                                                | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-005             | Inserting a duplicate (`email`, `tenant_id`) combination is rejected with a unique constraint violation, while the same email under a different tenant is allowed                           | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-006             | Insert without constraint allows duplicates                                                                                                                                                 | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-007             | Supports 2 fields in composite index (minimum)                                                                                                                                              | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-008             | Supports 3+ fields in composite index                                                                                                                                                       | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-009             | Index name matching pattern is accepted                                                                                                                                                     | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-010             | A unique rule name that is not lowercase letters, digits and underscores starting with a letter is refused, saying what a name may hold                                                     | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-011             | Index name is preserved exactly in metadata                                                                                                                                                 | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-012             | A unique rule naming a field the table does not have is refused, naming the rule and the field                                                                                              | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-013             | Two unique rules of one table under the same name are refused, naming the name                                                                                                              | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-014             | A unique rule with a `where` condition holds only among the records meeting it, on PostgreSQL                                                                                               | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-015             | A unique rule with a `where` condition holds only among the records meeting it, on SQLite                                                                                                   | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-016             | A unique rule carrying the name of a partial unique index an earlier version made keeps that index as it is                                                                                 | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-017             | A unique rule whose `where` condition breaks the formula rules, or whose name starts with `sovrium_`, is refused                                                                            | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-018             | A unique rule whose name an ordinary index already holds rebuilds that index as unique under the same name, the records already there kept                                                  | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-019             | A unique rule named like an earlier unique index over every record keeps the name and holds among live records, so a trashed record's value may be used again                               | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-020             | In an app declaring `auth.organizations`, two organisations each hold the same value of a unique field and of a unique rule, while a second one inside one organisation is refused with 409 | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-021             | A rule with `across: all-organizations` refuses with 409 the value another organisation holds, naming the field and neither the record nor the organisation, and accepts it once it is free | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-022             | `sovrium validate` refuses `across: all-organizations` in an app without `auth.organizations` and on a shared table, and names the table                                                    | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-023             | A unique rule removed from the config, named or not, stops holding at the next start: its values are accepted again, and a unique index made by hand on the table still holds               | ⏳     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-024             | A rule with `across: all-organizations` removed from the config stops holding at the next start: another organisation may take the value                                                    | ⏳     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-025             | A unique rule given another name in the config holds once from the next start, under the new name: no index is left under the old one                                                       | ⏳     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-026             | A unique rule whose fields change under the same name holds over the new fields alone from the next start                                                                                   | ⏳     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-027             | A unique rule whose `where` condition changes under the same name holds among the records meeting the new condition alone from the next start                                               | ⏳     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-028             | A unique rule that loses `across: all-organizations` holds inside each organisation from the next start, and one that gains it holds over all of them                                       | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-CUI-029             | The index an earlier version of the engine left of a rule since removed from the config goes at the next start, the config unchanged, and an index no rule ever named stays                 | ⏳     |
| APP-TABLES-UNIQUECONSTRAINTS-NULL-001            | Multiple NULL values are allowed for unique fields (SQL standard)                                                                                                                           | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-NULL-002            | Composite UNIQUE constraint allows multiple NULL combinations                                                                                                                               | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-NULL-003            | Unique non-NULL values enforced while allowing multiple NULLs                                                                                                                               | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-NULL-004            | required+unique enforces NOT NULL; optional+unique allows multiple NULLs                                                                                                                    | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-NULL-005            | A unique rule with the condition `username IS NOT NULL` holds only among the records with a username                                                                                        | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-NULL-006            | PostgreSQL treats each NULL as distinct, so multiple global settings rows with a NULL `user_id` are allowed under the same `setting_key`                                                    | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-NULL-007            | UNIQUE + CHECK constraints can model conditional NULL-required rules                                                                                                                        | ✅     |
| APP-TABLES-UNIQUECONSTRAINTS-WORKFLOW-REGRESSION | End-to-end workflow across composite unique indexes and NULL handling                                                                                                                       | ✅     |

### A Rule Edited Between Two Starts

After a start, the database holds the rules the config declares, as it declares them, and no other one the engine made. Nobody runs a command for it.

| Edit to the rule                                  | From the next start                                                                                       |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Removed                                           | It holds no more: a value it refused is accepted                                                          |
| Given another name                                | It holds as before, under the new name alone                                                              |
| Its `fields` or its `where` change, same name     | It holds as now written, and no longer as before                                                          |
| `across: all-organizations` removed, or added     | It holds inside each organisation, or over all of them                                                    |
| Changed so that records already there break it    | The start is refused and nothing changes, as for any new rule                                             |
| None: an earlier version left the index of a rule | The index goes when a config this database has already applied gave that name to a rule of the same table |

An index made by hand stays, whatever it holds. One a rule takes over by carrying its name becomes the rule's, and goes with it.

Decision: DEC-2103.

### Implementation References

- **Schema**: `src/domain/models/app/tables/table-unique.ts`
- **E2E Spec**: `specs/tables/unique-constraints.spec.ts`

---

## Configuration Examples

### Basic Unique Index Example

```yaml
tables:
  - id: 1
    name: documents
    fields:
      - id: 1
        name: title
        type: text
      - id: 2
        name: status
        type: single-select
        options: [draft, published, archived]
    unique:
      - { fields: [title], name: idx_unique_document_title }
```

### Single-Field Unique

```yaml
tables:
  - id: 1
    name: users
    fields:
      - id: 1
        name: email
        type: email
        unique: true
```

---

## Regression Tests

| Spec ID                                            | Workflow                                                     | Status |
| -------------------------------------------------- | ------------------------------------------------------------ | ------ |
| `APP-TABLES-UNIQUECONSTRAINTS-WORKFLOW-REGRESSION` | Composite unique indexes + NULL-handling end-to-end workflow | `[x]`  |

---

## Coverage Summary

| User Story                   | Title                                    | Spec Count            | Status   |
| ---------------------------- | ---------------------------------------- | --------------------- | -------- |
| US-TABLES-UNIQUE-001         | Single-Field Unique Constraint           | 5                     | Complete |
| US-TABLES-UNIQUE-CONSTRAINTS | Composite Unique Indexes & NULL Handling | 36                    | Partial  |
| **Total**                    |                                          | **41 + 1 regression** |          |
