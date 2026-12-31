# Relationships

> **Feature Area**: Tables - Relationships
> **Schema**: `src/domain/models/app/tables/`
> **E2E Specs**: `specs/tables/relationships/`

---

## Overview

Sovrium supports relational data modeling with linked records, lookups, rollups, and counts. Relationships are implemented as foreign key constraints in PostgreSQL with configurable cascade behaviors.

---

## US-TABLES-RELATIONSHIPS-CONSTRAINTS: Foreign Key Constraints and Schema Init

**As a** developer,
**I want to** create foreign key constraints between tables and have the schema build in an order that satisfies them,
**so that** referential integrity is enforced at the database level and the app starts whatever order I declared my tables in.

### Configuration

```yaml
tables:
  - id: 1
    name: customers
    fields:
      - id: 1
        name: name
        type: text
        required: true

  - id: 2
    name: orders
    fields:
      - id: 1
        name: customer_id
        type: relationship
        relatedTable: customers
        relationType: many-to-one
        onDelete: cascade
        onUpdate: cascade
```

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                                                                       | Status |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FK-001                      | Creates foreign key column referencing parent table                                                                                                                                                                                             | ✅     |
| APP-TABLES-FK-002                      | Rejects INSERT when foreign key references non-existent                                                                                                                                                                                         | ✅     |
| APP-TABLES-FK-003                      | Rejects DELETE of parent record with dependent children                                                                                                                                                                                         | ✅     |
| APP-TABLES-FK-004                      | CASCADE DELETE removes child records with parent                                                                                                                                                                                                | ✅     |
| APP-TABLES-FK-005                      | SET NULL on child records when parent is deleted                                                                                                                                                                                                | ✅     |
| APP-TABLES-FK-006                      | Supports self-referential foreign keys                                                                                                                                                                                                          | ✅     |
| APP-TABLES-FK-007                      | Allows circular dependencies between tables                                                                                                                                                                                                     | ✅     |
| APP-TABLES-FK-008                      | Creates index on foreign key column by default                                                                                                                                                                                                  | ✅     |
| APP-TABLES-FK-009                      | Supports composite foreign keys                                                                                                                                                                                                                 | ✅     |
| APP-TABLES-FK-010                      | Rejects FK creation when parent table does not exist                                                                                                                                                                                            | ✅     |
| APP-TABLES-FK-011                      | Rejects FK when referenced column is not unique/PK                                                                                                                                                                                              | ✅     |
| APP-TABLES-FK-012                      | CASCADE UPDATE updates child records when parent changes                                                                                                                                                                                        | ✅     |
| APP-TABLES-FK-013                      | Supports one-to-one relationship via unique FK                                                                                                                                                                                                  | ✅     |
| APP-TABLES-FK-014                      | Supports many-to-many via junction table with FKs                                                                                                                                                                                               | ✅     |
| APP-TABLES-FK-015                      | Resolves FK column type for explicit TEXT/UUID parent PK                                                                                                                                                                                        | ✅     |
| APP-TABLES-FK-016                      | Resolves FK column type for scope-table implicit TEXT PK                                                                                                                                                                                        | ✅     |
| APP-TABLES-FK-017                      | Orders view-backed (rollup) parent base table before its FK-referencing child declared first                                                                                                                                                    | ✅     |
| APP-TABLES-VIEW-ROLLUP-SOURCE-001      | A view-backed table that is also a rollup source boots (CREATE VIEW ordered before FK children), accepts INSERT/UPDATE through its view (INSTEAD OF triggers, no GENERATED-column writes), and its consumer rollup aggregates, on both dialects | ✅     |
| APP-TABLES-VIEW-ROLLUP-SOURCE-002      | A table that sums, or counts by, a computed field of a table which copies one of its stored columns back boots whichever of the two is declared first, and both read the right values, on both dialects                                         | ✅     |
| APP-TABLES-FK-REGRESSION               | User can complete full foreign key workflow                                                                                                                                                                                                     | ✅     |
| APP-TABLES-FK-VIEW-ORDERING-REGRESSION | View-backed parent declared after FK-child boots and rolls up on both dialects                                                                                                                                                                  | ✅     |

### Implementation References

- Spec file: [`specs/tables/relationships/foreign-key-constraints-and-schema-init.spec.ts`](../../../../specs/tables/relationships/foreign-key-constraints-and-schema-init.spec.ts)
- Sidecars: [`specs/tables/relationship-typed-primary-key-fk.spec.ts`](../../../../specs/tables/relationship-typed-primary-key-fk.spec.ts) (FK-015/016), [`specs/tables/relationship-view-backed-ordering.spec.ts`](../../../../specs/tables/relationship-view-backed-ordering.spec.ts) (FK-017), [`specs/tables/view-backed-rollup-source.spec.ts`](../../../../specs/tables/view-backed-rollup-source.spec.ts) (VIEW-ROLLUP-SOURCE-001)

---

## US-TABLES-RELATIONSHIPS-VIOLATIONS: Constraint Violation Status and Disclosure

**As a** developer whose caller sent a bad reference or omitted a required field,
**I want to** get a 4xx that names the shape of the problem and nothing about the schema,
**so that** ordinary bad input does not page whoever is on call, and a rejection never hands an attacker my column names.

Its sibling
[US-TABLES-RELATIONSHIPS-CONSTRAINTS](#us-tables-relationships-constraints-foreign-key-constraints-and-schema-init)
owns the constraints themselves — that the foreign key exists, that the schema builds, that CASCADE
and SET NULL do what they say. This story owns the other half: what the API tells the caller once one
of those constraints fires. Two properties, asserted on every write path — single-record create,
single-record update, batch create and batch update:

1. **Status.** A constraint the caller's own VALUE violated is caller error — `400 VALIDATION_ERROR`,
   never a 500. A 500 asserts the server malfunctioned and invites a retry that will fail identically
   forever.
2. **Disclosure.** The rejection names the SHAPE of the problem and nothing else: no driver text, no
   internal table name, no column name (standing rule S4).

Every criterion here is dialect-parameterized. The two engines report these violations with different
codes and different text, and the answer is the same on both.

### Acceptance Criteria

| Spec ID                                           | Criterion                                                                                                                                           | Status |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FK-018                                 | Answers 400 VALIDATION_ERROR when a created record references a non-existent related record (not 500)                                               | ✅     |
| APP-TABLES-FK-019                                 | Still creates the record when the referenced related record exists (inverse control for FK-018)                                                     | ✅     |
| APP-TABLES-FK-VIOLATION-STATUS-REGRESSION         | Developer gets a 4xx for a bad reference and a 201 for a good one                                                                                   | ✅     |
| APP-TABLES-FK-020                                 | Answers 400 VALIDATION_ERROR when a created record omits a required field (not 500)                                                                 | ✅     |
| APP-TABLES-FK-021                                 | A not-null rejection echoes neither the driver text nor the column name (standing rule S4)                                                          | ✅     |
| APP-TABLES-FK-022                                 | Still creates the record when the required field is supplied (inverse control for FK-020)                                                           | ✅     |
| APP-TABLES-NOT-NULL-VIOLATION-STATUS-REGRESSION   | Developer gets a 4xx for a missing required field and a 201 when it is supplied                                                                     | [ ]    |
| APP-TABLES-FK-023                                 | A batch create that violates a foreign key answers the client-safe CONSTRAINT_MESSAGES wording, never the driver text                               | ✅     |
| APP-TABLES-FK-024                                 | A batch update that violates a foreign key answers the same wording (batch update carries its own wrap)                                             | ✅     |
| APP-TABLES-FK-025                                 | A batch create that violates not-null discloses neither driver text, internal table name, nor column name (standing rule S4)                        | ✅     |
| APP-TABLES-FK-026                                 | A batch update that violates not-null discloses no schema either                                                                                    | ✅     |
| APP-TABLES-FK-027                                 | A valid batch create still lands (inverse control for FK-023..026)                                                                                  | ✅     |
| APP-TABLES-FK-028                                 | Answers 400 VALIDATION_ERROR, disclosing no schema, when a required field is sent as an EXPLICIT null, the payload that actually reaches the column | ✅     |
| APP-TABLES-FK-029                                 | Accepts an explicit null for a field that is NOT required (inverse control for FK-028)                                                              | ✅     |
| APP-TABLES-BATCH-CONSTRAINT-DISCLOSURE-REGRESSION | Developer gets one client-safe wording from every batch write path                                                                                  | [ ]    |

> **What a constraint violation answers.** A write naming a record that does not
> exist is the caller's bad input: `foreign-key`, like `check` and `not-null`,
> maps to `VALIDATION_ERROR` / **400** in
> `src/presentation/api/runtime/error-sanitizer-answers.ts` — all three mean "the
> database rejected the caller's VALUE against a declared rule about that value".
> `unique` keeps **409**, because a uniqueness conflict is a collision with
> existing state rather than malformed input.
>
> **Not 404** (standing rule S1, anti-enumeration): reaching this point already
> required authentication and create permission on the table, and such a caller
> can read the related table directly — so a 400 discloses nothing a plain GET
> would not. Hardening this to 404 would hide a caller's own typo behind a
> phantom-resource answer.

### Implementation References

- Spec file: [`specs/tables/relationships/constraint-violation-status-and-disclosure.spec.ts`](../../../../specs/tables/relationships/constraint-violation-status-and-disclosure.spec.ts)

---

### Many-to-One Relationships

**As a** developer,
**I want to** define many-to-one relationships between tables,
**so that** I can link multiple records to a single parent record.

#### Configuration

```yaml
tables:
  - id: 1
    name: authors
    fields:
      - id: 1
        name: name
        type: text
        required: true

  - id: 2
    name: books
    fields:
      - id: 1
        name: title
        type: text
        required: true
      - id: 2
        name: author_id
        type: relationship
        relatedTable: authors
        relationType: many-to-one
        onDelete: cascade
        onUpdate: cascade
```

#### Acceptance Criteria

> See [field-types/advanced/relationship.md](field-types/advanced/relationship.md) for acceptance criteria (`APP-TABLES-FIELD-TYPES-RELATIONSHIP-001` through `005`).

#### Implementation References

---

### One-to-One Relationships

**As a** developer,
**I want to** define one-to-one relationships between tables,
**so that** I can create exclusive links between records.

#### Configuration

```yaml
tables:
  - id: 1
    name: users
    fields:
      - id: 1
        name: email
        type: email
        required: true

  - id: 2
    name: user_profiles
    fields:
      - id: 1
        name: user_id
        type: relationship
        relatedTable: users
        relationType: one-to-one
        onDelete: cascade
        unique: true
      - id: 2
        name: bio
        type: long-text
```

#### Acceptance Criteria

> See [field-types/advanced/relationship.md](field-types/advanced/relationship.md) for acceptance criteria (`APP-TABLES-FIELD-TYPES-RELATIONSHIP-006` through `008`).

#### Implementation References

---

### Many-to-Many Relationships

**As a** developer,
**I want to** define many-to-many relationships between tables,
**so that** I can link multiple records to multiple records.

#### Configuration

```yaml
tables:
  - id: 1
    name: students
    fields:
      - id: 1
        name: name
        type: text
        required: true

  - id: 2
    name: courses
    fields:
      - id: 1
        name: title
        type: text
        required: true
      - id: 2
        name: students
        type: relationship
        relatedTable: students
        relationType: many-to-many
        reciprocalField: courses # Creates reverse link on students table
```

#### Acceptance Criteria

> See [field-types/advanced/relationship.md](field-types/advanced/relationship.md) for acceptance criteria (`APP-TABLES-FIELD-TYPES-RELATIONSHIP-009` through `013`).

#### Implementation References

---

### Self-Referencing Relationships

**As a** developer,
**I want to** define self-referencing relationships,
**so that** I can create hierarchical data structures.

#### Configuration

```yaml
tables:
  - id: 1
    name: categories
    fields:
      - id: 1
        name: name
        type: text
        required: true
      - id: 2
        name: parent_id
        type: relationship
        relatedTable: categories # Self-reference
        relationType: many-to-one
        onDelete: set-null
```

#### Acceptance Criteria

> See [field-types/advanced/relationship.md](field-types/advanced/relationship.md) for acceptance criteria (`APP-TABLES-FIELD-TYPES-RELATIONSHIP-014` through `018`).

#### Implementation References

---

### Cascade Behaviors

**As a** developer,
**I want to** configure cascade behaviors for relationships,
**so that** I can control what happens when related records are modified or deleted.

#### Configuration

```yaml
tables:
  - id: 1
    name: orders
    fields:
      - id: 1
        name: customer_id
        type: relationship
        relatedTable: customers
        relationType: many-to-one
        onDelete: restrict # Prevent deletion if orders exist
        onUpdate: cascade # Update foreign key if customer ID changes

  - id: 2
    name: order_items
    fields:
      - id: 1
        name: order_id
        type: relationship
        relatedTable: orders
        relationType: many-to-one
        onDelete: cascade # Delete items when order is deleted
```

#### Acceptance Criteria

> See [field-types/advanced/relationship.md](field-types/advanced/relationship.md) for cascade-related acceptance criteria (`APP-TABLES-FIELD-TYPES-RELATIONSHIP-003`, `004`, `005`, `010`, `019`).

#### Implementation References

---

### Lookup Fields

**As a** developer,
**I want to** define lookup fields to display values from related records,
**so that** I can show related data without additional queries.

#### Configuration

```yaml
tables:
  - id: 1
    name: orders
    fields:
      - id: 1
        name: customer_id
        type: relationship
        relatedTable: customers
        relationType: many-to-one
      - id: 2
        name: customer_name
        type: lookup
        relationshipField: customer_id
        relatedField: name # Field from customers table
      - id: 3
        name: customer_email
        type: lookup
        relationshipField: customer_id
        relatedField: email
```

#### Acceptance Criteria

> See [field-types/advanced/lookup.md](field-types/advanced/lookup.md) for acceptance criteria (`APP-TABLES-FIELD-TYPES-LOOKUP-*`).

#### Implementation References

---

### Rollup Fields

**As a** developer,
**I want to** define rollup fields to aggregate values from related records,
**so that** I can calculate summaries like totals, counts, and averages.

#### Configuration

```yaml
tables:
  - id: 1
    name: orders
    fields:
      - id: 1
        name: customer_id
        type: relationship
        relatedTable: customers
        relationType: many-to-one

  - id: 2
    name: customers
    fields:
      - id: 1
        name: name
        type: text
      - id: 2
        name: total_orders
        type: rollup
        relationshipField: orders
        relatedField: id
        aggregation: count
      - id: 3
        name: total_spent
        type: rollup
        relationshipField: orders
        relatedField: total
        aggregation: sum
      - id: 4
        name: average_order
        type: rollup
        relationshipField: orders
        relatedField: total
        aggregation: avg
```

#### Acceptance Criteria

> See [field-types/advanced/rollup.md](field-types/advanced/rollup.md) for acceptance criteria (`APP-TABLES-FIELD-TYPES-ROLLUP-*`).

#### Implementation References

---

### Count Fields

**As a** developer,
**I want to** define count fields to count related records,
**so that** I can display relationship counts efficiently.

#### Configuration

```yaml
tables:
  - id: 1
    name: authors
    fields:
      - id: 1
        name: name
        type: text
      - id: 2
        name: book_count
        type: count
        relationshipField: books # Count books linked to this author
```

#### Acceptance Criteria

> See [field-types/advanced/count.md](field-types/advanced/count.md) for acceptance criteria (`APP-TABLES-FIELD-TYPES-COUNT-*`).

#### Implementation References

---

### Relationship Display Options

**As a** developer,
**I want to** configure how related records are displayed,
**so that** users see meaningful information in the UI.

#### Configuration

```yaml
tables:
  - id: 1
    name: books
    fields:
      - id: 1
        name: author_id
        type: relationship
        relatedTable: authors
        relationType: many-to-one
        displayField: name # Show author name instead of ID
```

#### Acceptance Criteria

> See [field-types/advanced/relationship.md](field-types/advanced/relationship.md) for display-related acceptance criteria (`APP-TABLES-FIELD-TYPES-RELATIONSHIP-020` through `023`).

#### Implementation References

---

### Regression Tests

| Workflow                                              | Status |
| ----------------------------------------------------- | ------ |
| Developer creates and manages foreign key constraints | `[ ]`  |
| Developer creates tables with all relationship types  | `[ ]`  |
| Cascade behaviors work correctly on CRUD operations   | `[ ]`  |
| Lookup and rollup fields compute correctly            | `[ ]`  |

---

## Coverage Summary

| User Story                          | Title                                      | Spec Count            | Status   |
| ----------------------------------- | ------------------------------------------ | --------------------- | -------- |
| US-TABLES-RELATIONSHIPS-CONSTRAINTS | Foreign Key Constraints and Schema Init    | 20                    | Complete |
| US-TABLES-RELATIONSHIPS-VIOLATIONS  | Constraint Violation Status and Disclosure | 15                    | Complete |
| (ref)                               | Many-to-One Relationships                  | 5                     | Partial  |
| US-TABLES-RELATIONSHIPS-002         | One-to-One Relationships                   | 3                     | Complete |
| US-TABLES-RELATIONSHIPS-003         | Many-to-Many Relationships                 | 5                     | Partial  |
| US-TABLES-RELATIONSHIPS-004         | Self-Referencing                           | 5                     | Complete |
| US-TABLES-RELATIONSHIPS-005         | Cascade Behaviors                          | 5                     | Complete |
| US-TABLES-RELATIONSHIPS-006         | Lookup Fields                              | 5                     | Complete |
| US-TABLES-RELATIONSHIPS-007         | Rollup Fields                              | 7                     | Complete |
| US-TABLES-RELATIONSHIPS-008         | Count Fields                               | 5                     | Complete |
| US-TABLES-RELATIONSHIPS-009         | Display Options                            | 4                     | Complete |
| **Total**                           |                                            | **59 + 4 regression** |          |
