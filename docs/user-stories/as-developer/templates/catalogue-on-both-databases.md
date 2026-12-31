# Templates — The Whole Library on Both Databases

> **Feature Area**: Templates — every template of the catalogue, loaded on SQLite and on PostgreSQL
> **Schema**: none — it runs what each template's config already declares
> **E2E Specs**: `specs/templates/catalogue-on-both-databases.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

A template is written once and must work on the database its reader picks: SQLite, which an app uses when nothing is said, or PostgreSQL, which a hosted app uses.

**Why this story exists.** The specs of a template describe what its app does, and most of them run on SQLite alone. This story holds the library itself, so that the next formula, view or sample that only one database accepts is seen before a template ships.

It asks one question of every template and says nothing of what the app does:

- **The list is the catalogue** (`src/templates/catalog.json`). A template added to it is covered with no edit to the spec.
- **A template is compared with itself**, table by table, on the other database. No number is written in the spec, so a change of samples never touches it.
- **A table read in place from an outside database** is in neither database, so it is not counted.
- **A template that ships no samples** is started instead of loaded.

---

## US-TEMPLATES-CATALOGUE-ON-BOTH-DATABASES: Every template works on both databases

**As a** developer starting from a template,
**I want to** use any template of the library on SQLite or on PostgreSQL,
**so that** the choice of a database is mine and never decides whether the app starts or what it holds.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                            | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATES-CATALOGUE-001        | Every template of the catalogue loads its samples on an empty SQLite database and on an empty PostgreSQL one, and each table then holds the same number of records on both; a template with no samples starts on both. A template that fails is named, with the database's own error | ✅     |
| APP-TEMPLATES-CATALOGUE-002        | A template that ships a second entry file for PostgreSQL (`app.postgres.yaml`) loads its samples from it on an empty PostgreSQL database, and each table holds the same number of records as `app.yaml` gives on SQLite                                                              | ✅     |
| APP-TEMPLATES-CATALOGUE-REGRESSION | The whole library loads on both databases with the same records                                                                                                                                                                                                                      | ✅     |

### Implementation References

- **Spec file**: [`specs/templates/catalogue-on-both-databases.spec.ts`](../../../../specs/templates/catalogue-on-both-databases.spec.ts)
- **Catalogue**: `src/templates/catalog.json`
