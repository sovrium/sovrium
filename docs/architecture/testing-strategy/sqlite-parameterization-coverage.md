# SQLite Parameterization Coverage

Sovrium runs on two database engines: SQLite, the zero-config default, and PostgreSQL. This page
says which E2E specs run on both, how to make one do so, and what differs between the engines that a
test written on one of them does not see. `bun run check:sqlite-coverage` holds the two lists below
equal to `specs/`.

## Why it matters

A capability that forks on the engine (`isSqliteRuntime()`) has two implementations, and a suite that
runs on one engine tests one of them. The usual false green is a spec that covers the path fully, on
the engine that is not the shipped default. When you write or change a fork, parameterize the spec
that already covers it.

## How a spec runs on both engines

`eachDialect(title, build)` (`specs/fixtures/dialect-parameterize.ts`) produces two sibling
`test.describe` blocks, `[postgres]` and `[sqlite]`. Thread the dialect into
`startServerWithSchema(schema, { databaseEngine })`:

- `'postgres'` (the fixture's default): a template-based `bun-sql` database;
- `'sqlite'`: a `file:<path>` database per test, and the same path serves `executeQuery`.

Wrap `@regression` tests by default. Wrap a `@spec` only when the mechanism under test is itself
different on each engine, so that one engine cannot answer for the other. The cost is small: a SQLite
run is faster than its PostgreSQL counterpart.

Raw SQL is not translated. Internal tables are `system.x` on PostgreSQL and `system_x` on SQLite, and
bound parameters are `$1` and `?`. Two fixtures carry the differences:

| Fixture                              | What it normalizes                                                                                                                      |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `specs/fixtures/catalog-helpers.ts`  | Catalog reads: foreign keys, nullability, index, column and row counts, view existence, a column's storage type and its declared length |
| `specs/fixtures/user-access-seed.ts` | The INSERT that seeds a `user_access` scope grant                                                                                       |

## Classification

| Category            | Meaning                                                                                                                                        |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `[parameterized]`   | Wrapped in `eachDialect`                                                                                                                       |
| `[parameterizable]` | No dialect divergence in its assertions, not wrapped yet                                                                                       |
| `[postgres-only]`   | Its subject is a PostgreSQL feature: `jsonb` operators, `tsvector`, `LISTEN`/`NOTIFY`, deferred constraints, column types SQLite does not have |
| `[sqlite-only]`     | A probe of the SQLite engine alone (the second list below)                                                                                     |

What keeps a spec `[postgres-only]` is its subject, not its style: `VARCHAR(n)` length errors, `CHECK`
counts read from the catalog, `generate_series`, `FOR UPDATE`, GIN indexes, `DROP SCHEMA … CASCADE`.

## What differs between the engines

Read this before asserting a value or seeding a row on both.

| Subject                                     | PostgreSQL                                             | SQLite                                                     | What a portable test does                                                                       |
| ------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Numbers read by raw SQL                     | `NUMERIC` and `COUNT(*)` come back as strings          | Numbers                                                    | `Number(value)`                                                                                 |
| Booleans read by raw SQL                    | `true` / `false`                                       | `1` / `0`                                                  | `Boolean(value)`                                                                                |
| Dates read by raw SQL                       | A `Date` instance (local midnight for `DATE`)          | The stored text                                            | Branch on the shape; never `.toISOString().slice(0, 10)`                                        |
| Column types                                | Distinct                                               | Four storage classes: `text`, `integer`, `real`, `blob`    | `getColumnInfo` for those four; `boolean`, `datetime` and `json` cannot be told apart on SQLite |
| Array-valued fields                         | `text[]`                                               | JSON in a text column                                      | Assert the array through the API, never the column                                              |
| A JS array bound to one placeholder         | Refused                                                | A one-element array is stored as a bare scalar, silently   | Cover zero, one and two elements                                                                |
| `LIKE`                                      | Case-sensitive, backslash is the default escape        | Case-insensitive, no default escape                        | Assert case and `%`, `_`, `\` on both                                                           |
| Constraint errors                           | Wrapped by the driver, with the SQL and its parameters | Raw constraint text, naming the column                     | Pin the public message; "no driver text" is not enough                                          |
| `CHECK` with array membership               | Enforced by the database                               | Not expressible                                            | The write path enforces it; test it through the API                                             |
| Generated columns                           | `STORED`                                               | `VIRTUAL` (the only form `ALTER TABLE ADD COLUMN` accepts) | Assert the value                                                                                |
| Database-side defaults of `system_*` tables | Present                                                | Some exist only in the ORM (`$defaultFn`)                  | A raw INSERT supplies every `NOT NULL` column                                                   |
| Views with computed fields                  | `INSTEAD OF` triggers through a function               | Inline `INSTEAD OF` triggers                               | Write through the table's public name on both                                                   |

Two rules follow from tests that passed for the wrong reason:

- **Assert the divergence instead of skipping it.** An early return on `dialect === 'sqlite'` records a
  belief about the engine that nothing re-checks.
- **Assert equality with the engine that was booted**, never a pattern that either engine satisfies.

`playwright.config.ts` pins `TZ=UTC` for the runner and every server, so a date does not shift by a
day on a developer's machine.

## Specs that run on both engines

A path is recorded here on a line carrying the `[parameterized]` tag; the check reads that tag.

**`specs/account/`**

- `specs/account/erasure-coverage.spec.ts` `[parameterized]`: erasure coverage; what erasure reaches in the records and runs of other people
- `specs/account/erasure-failures.spec.ts` `[parameterized]`
- `specs/account/erasure-files.spec.ts` `[parameterized]`: the files erasure removes; what erasure removes from storage
- `specs/account/organization-closing.spec.ts` `[parameterized]`
- `specs/account/organization-lifecycle.spec.ts` `[parameterized]`

**`specs/admin/`**

- `specs/admin/buckets/files.spec.ts` `[parameterized]`: the type filter means the same thing on both engines; the file browser sorts names the same way on both engines
- `specs/admin/config/version.spec.ts` `[parameterized]`: runtime label reflects the booted engine
- `specs/admin/console/dashboard/buckets-data.spec.ts` `[parameterized]`
- `specs/admin/console/dashboard/global-search.spec.ts` `[parameterized]`
- `specs/admin/console/dashboard/records-organization.spec.ts` `[parameterized]`: the criteria about stored records
- `specs/admin/dashboard/data-users.spec.ts` `[parameterized]`: GET /api/admin/users works on both dialects
- `specs/admin/dashboard/gdpr.spec.ts` `[parameterized]`: self-service export works on both database dialects
- `specs/admin/dashboard/organisation-graph.spec.ts` `[parameterized]`: the access graph resolves identically on both database dialects
- `specs/admin/organizations/customer-organizations.spec.ts` `[parameterized]`: the criteria about stored data and the regression

**`specs/ai/`**

- `specs/ai/mcp/server-audit.spec.ts` `[parameterized]`: audit trail persists on both dialects
- `specs/ai/mcp/server-auth-tokens.spec.ts` `[parameterized]`: Z-3 reaches a keyed caller
- `specs/ai/rag/sqlite-rag.spec.ts` `[parameterized]`: cross-dialect RAG parity workflow

**`specs/api/`**

- `specs/api/error-response-contract.spec.ts` `[parameterized]`

**`specs/authentication/`**

- `specs/authentication/device-approval-page.spec.ts` `[parameterized]`: the regression only
- `specs/authentication/device-authorization.spec.ts` `[parameterized]`: one criterion, the others on one engine
- `specs/authentication/groups/admin-api-for-group-management.spec.ts` `[parameterized]`: better-auth org-plugin team CRUD endpoints (create / list / get / update / add/remove member / delete)
- `specs/authentication/groups/assign-users-to-multiple-groups.spec.ts` `[parameterized]`: multi-group membership + most-permissive-wins permission combining + immediate revocation
- `specs/authentication/groups/group-based-table-permissions.spec.ts` `[parameterized]`: group field read grant
- `specs/authentication/organization-answers.spec.ts` `[parameterized]`: the regression only
- `specs/authentication/organization-invitation-page.spec.ts` `[parameterized]`: the regression only
- `specs/authentication/organization-members.spec.ts` `[parameterized]`: one criterion and the regression
- `specs/authentication/organization-pages.spec.ts` `[parameterized]`: the regression only
- `specs/authentication/organization-stale-page.spec.ts` `[parameterized]`: the regression only
- `specs/authentication/scoped-api-keys.spec.ts` `[parameterized]`: keys limited to some records, the others on PostgreSQL
- `specs/authentication/tenant-organizations.spec.ts` `[parameterized]`: the criteria about stored data and the regression

**`specs/automations/`**

- `specs/automations/actions/ai/agent.spec.ts` `[parameterized]`
- `specs/automations/actions/browser/session.spec.ts` `[parameterized]`: one criterion
- `specs/automations/actions/record/filter-fields.spec.ts` `[parameterized]`
- `specs/automations/actions/record/list.spec.ts` `[parameterized]`
- `specs/automations/environment-variables.spec.ts` `[parameterized]`: env-var redaction in durable run history
- `specs/automations/instance-automations.spec.ts` `[parameterized]`
- `specs/automations/retry-and-failure/interrupted-runs.spec.ts` `[parameterized]`: interrupted runs workflow
- `specs/automations/triggers/record-condition-fields.spec.ts` `[parameterized]`

**`specs/forms/`**

- `specs/forms/availability.spec.ts` `[parameterized]`
- `specs/forms/display.spec.ts` `[parameterized]`: per-form display overrides + theme tokens scoped per form + i18n translation chain (`$t:` resolver)
- `specs/forms/submission-authorship.spec.ts` `[parameterized]`: anonymous submission into a table with created-by fields

**`specs/infrastructure/`**

- `specs/infrastructure/cross-dialect-catalog-helpers.spec.ts` `[parameterized]`

**`specs/internationalization/`**

- `specs/internationalization/record-content/a-translatable-slug-unique-in-each.spec.ts` `[parameterized]`: A translatable slug, unique in each language
- `specs/internationalization/record-content/turn-translatable-on-or-off-add.spec.ts` `[parameterized]`: turn translatable on or off, add or remove a language

**`specs/migrations/`**

- `specs/migrations/attachment-url-bucket-backfill.spec.ts` `[parameterized]`: attachment URL bucket backfill
- `specs/migrations/schema-evolution/field-property-modifications.spec.ts` `[parameterized]`: making a field required with a default
- `specs/migrations/schema-evolution/view-backed-table-data-preservation.spec.ts` `[parameterized]`: topology changes; installed view definitions; scope tables; declared table views across table DDL

**`specs/pages/`**

- `specs/pages/access/hidden-field-names.spec.ts` `[parameterized]`: two criteria, over a table with lookups
- `specs/pages/access/scoped-sidebar.spec.ts` `[parameterized]`
- `specs/pages/command-search/hardening.spec.ts` `[parameterized]`: the record scan is FTS-accelerated and index-fresh
- `specs/pages/command-search/index.spec.ts` `[parameterized]`: A palette query matches its metacharacters literally; A single-text-column table is searchable; A translatable field is searchable in every language
- `specs/pages/data-components/data-binding/cross-component-shared-filter-period-binding.spec.ts` `[parameterized]`: shared-filter regression workflow
- `specs/pages/data-components/data-binding/system-read-endpoint-data-source.spec.ts` `[parameterized]`: regression workflow for list
- `specs/pages/data-components/data-binding/system-single-record-detail-binding.spec.ts` `[parameterized]`: page-level system single regression workflow
- `specs/pages/data-components/data-binding/system-source-catalog.spec.ts` `[parameterized]`: named-catalog regression workflow
- `specs/pages/data-components/data-calendar/system-read-endpoint-data-source.spec.ts` `[parameterized]`
- `specs/pages/data-components/data-gallery/system-read-endpoint-data-source.spec.ts` `[parameterized]`
- `specs/pages/data-components/data-kanban/system-read-endpoint-data-source.spec.ts` `[parameterized]`
- `specs/pages/data-components/data-table/field-type-cell-editors.spec.ts` `[parameterized]`
- `specs/pages/data-components/data-timeline/system-read-endpoint-data-source.spec.ts` `[parameterized]`
- `specs/pages/data-components/record-detail-view/quick-edit-drawer.spec.ts` `[parameterized]`: one criterion, the stored columns after a save from the sheet
- `specs/pages/data-components/record-detail-view/system-detail-binding-for-record-field.spec.ts` `[parameterized]`
- `specs/pages/data-loading/page-window-cost.spec.ts` `[parameterized]`: ledger pages drawn as today
- `specs/pages/form-controls/file-upload/upload-submission-success-effects.spec.ts` `[parameterized]`: upload submission + onSuccess effects workflow
- `specs/pages/interactivity/interactive-patterns/action-onsuccess-client-state-effects.spec.ts` `[parameterized]`
- `specs/pages/interactivity/interactive-patterns/standalone-button-fetch-action.spec.ts` `[parameterized]`
- `specs/pages/organizations/api-keys.spec.ts` `[parameterized]`: the regression only
- `specs/pages/organizations/people.spec.ts` `[parameterized]`: the regression only
- `specs/pages/organizations/settings.spec.ts` `[parameterized]`: the regression only
- `specs/pages/organizations/switcher.spec.ts` `[parameterized]`: the regression only
- `specs/pages/overlays/record-drawer.spec.ts` `[parameterized]`: record-drawer capabilities regression workflow
- `specs/pages/sitemap/sitemap-generation.spec.ts` `[parameterized]`: a collection filtered on a field holding several values, and one criterion on an address field

**`specs/records-api/`**

- `specs/records-api/batch-operations/batch-create-and-update-records.spec.ts` `[parameterized]`: batch writes are all-or-nothing
- `specs/records-api/batch-operations/batch-upsert-parity-and-constraint-handling.spec.ts` `[parameterized]`: batch upsert update path with array-valued fields; upsert constraint mapping; upsert unique violation status; upsert matches live records only
- `specs/records-api/batch-operations/batch-write-parity-and-constraint-handling.spec.ts` `[parameterized]`: view-backed batch create; array-valued batch create; array-valued batch update; many-to-many batch update; JSONB-valued batch update; batch write parity workflow; batch-path unique violation status
- `specs/records-api/crud-operations/create-a-record-with-a-many-to-many.spec.ts` `[parameterized]`: a create is one write with its links
- `specs/records-api/crud-operations/create-record.spec.ts` `[parameterized]`
- `specs/records-api/crud-operations/timestamps-serialize-as-iso.spec.ts` `[parameterized]`: record timestamps serialize as ISO-8601
- `specs/records-api/crud-operations/update-record.spec.ts` `[parameterized]`: array-valued record update; JSONB-valued record update; an update is one write with its links
- `specs/records-api/filtering-sorting/aggregate-read.spec.ts` `[parameterized]`: aggregate read cost
- `specs/records-api/filtering-sorting/bounded-list-request-parameters.spec.ts` `[parameterized]`: A filter at every bound at once
- `specs/records-api/filtering-sorting/listing-sorting-and-field-selection.spec.ts` `[parameterized]`: default order under paging; labels skip the trash; SQL pagination
- `specs/records-api/filtering-sorting/related-rows-nested-in-one-read.spec.ts` `[parameterized]`: expanded read cost
- `specs/records-api/filtering-sorting/server-side-paging-and-search.spec.ts` `[parameterized]`: out-of-range pagination parameters; search term is literal text, not a LIKE pattern; text matching ignores case; search tolerates one typo per word
- `specs/records-api/filtering-sorting/views-grouping-aggregation-and-filter-safety.spec.ts` `[parameterized]`: view-based filtering; boolean shorthand filter; checkbox literal in a JSON filter; filter value its column cannot hold; filter on a relationship read through a non-text display field; notIn filter; flat-object filter; boolean operator on a non-boolean column; min and max over dates; min and max over no values
- `specs/records-api/query-cost.spec.ts` `[parameterized]`: record listing query cost; typo-tolerant search cost; grouped search cost; window answers kept exactly
- `specs/records-api/soft-delete-restore/delete.spec.ts` `[parameterized]`: view-backed delete
- `specs/records-api/upsert-merge-field-permission-gate.spec.ts` `[parameterized]`

**`specs/security/`**

- `specs/security/sql-injection-record-api.spec.ts` `[parameterized]`

**`specs/tables/`**

- `specs/tables/business-rules/editability-hints.spec.ts` `[parameterized]`
- `specs/tables/business-rules/lock-rules.spec.ts` `[parameterized]`
- `specs/tables/business-rules/transition-rules.spec.ts` `[parameterized]`
- `specs/tables/business-rules/validate-rules.spec.ts` `[parameterized]`
- `specs/tables/external-sources.spec.ts` `[parameterized]`: one block
- `specs/tables/field-types/advanced/array.spec.ts` `[parameterized]`: an array field round-trips as an array through the API
- `specs/tables/field-types/advanced/button.spec.ts` `[parameterized]`: a button on a table that also carries a lookup or a count
- `specs/tables/field-types/advanced/code.spec.ts` `[parameterized]`: `code` → TEXT storage + plain-text roundtrip (`getColumnInfo` 'text')
- `specs/tables/field-types/advanced/count.spec.ts` `[parameterized]`: count over one-to-many without an explicit foreignKey; count column wire type; a count filtered by an or group; a count through a many-to-many or many-to-one relationship
- `specs/tables/field-types/advanced/formula-rollup.spec.ts` `[parameterized]`: formula Over Rollup
- `specs/tables/field-types/advanced/formula/core.spec.ts` `[parameterized]`: base-table formula computation
- `specs/tables/field-types/advanced/formula/date-time.spec.ts` `[parameterized]`
- `specs/tables/field-types/advanced/formula/strings.spec.ts` `[parameterized]`
- `specs/tables/field-types/advanced/formula/trigger-computed-cross-dialect.spec.ts` `[parameterized]`
- `specs/tables/field-types/advanced/lookup.spec.ts` `[parameterized]`: a lookup filtered by an and / or group; a lookup through a relationship to its own table; a lookup of a lookup through a relationship to its own table; a many-to-many lookup joins its values alike on both engines; a lookup through a one-to-many link reads its related records; a lookup is a read of its related table; a lookup of a lookup answers to the far record; a lookup of a many-to-many lookup answers to the far records
- `specs/tables/field-types/advanced/rollup.spec.ts` `[parameterized]`: rollup over one-to-many without an explicit foreignKey; rollups one engine refuses or reads differently today; a rollup filtered by an and / or group; a rollup over a currency field; a rollup through a many-to-many or many-to-one relationship
- `specs/tables/field-types/advanced/user.spec.ts` `[parameterized]`: the user-picker candidate directory (`GET /api/users/directory`); the DDL workflow in the same file stays on PostgreSQL
- `specs/tables/field-types/ai/ai-compute-baseline-bulk-write.spec.ts` `[parameterized]`
- `specs/tables/field-types/ai/ai-compute-refinement.spec.ts` `[parameterized]`: AI-compute two-phase: baseline byte-identical with AI off + refined value lands on both engines via the shared worker
- `specs/tables/field-types/ai/ai-compute-user-override-clears-status.spec.ts` `[parameterized]`: AI-compute user-override status workflow
- `specs/tables/field-types/attachment/attachment-upload-integration.spec.ts` `[parameterized]`: purging a storeMetadata attachment; purge reference-counting across attachment fields
- `specs/tables/field-types/attachment/multiple-attachments.spec.ts` `[parameterized]`: A multiple-attachments field round-trips as an array through the API
- `specs/tables/field-types/common/indexed.spec.ts` `[parameterized]`: `indexed: true` produces a column-index; `indexed: false` does not
- `specs/tables/field-types/common/required.spec.ts` `[parameterized]`: `required: true` produces NOT NULL; `required: false` allows NULL
- `specs/tables/field-types/cross-dialect/storage-roundtrip.spec.ts` `[parameterized]`
- `specs/tables/field-types/datetime/date.spec.ts` `[parameterized]`
- `specs/tables/field-types/datetime/datetime.spec.ts` `[parameterized]`
- `specs/tables/field-types/number/currency.spec.ts` `[parameterized]`: currency NUMERIC ('real') + value roundtrip via `Number()` + CHECK + UNIQUE + DEFAULT + index
- `specs/tables/field-types/number/decimal.spec.ts` `[parameterized]`: NUMERIC ('real') + value roundtrip via `Number()` + CHECK + UNIQUE + DEFAULT + index
- `specs/tables/field-types/number/integer.spec.ts` `[parameterized]`: INTEGER + +/- storage + CHECK-range + UNIQUE + NOT-NULL + DEFAULT + index (catalog COUNTs gated PG-only)
- `specs/tables/field-types/number/numeric-precision.spec.ts` `[parameterized]`: numeric `precision` DDL guard: `precision` maps to SQL scale so `decimal`/`currency`/`percentage` values with an integer part round-trip on both engines
- `specs/tables/field-types/number/percentage.spec.ts` `[parameterized]`: percentage NUMERIC ('real') + value roundtrip via `Number()` + CHECK + UNIQUE + DEFAULT + index
- `specs/tables/field-types/selection/multi-select-bulk-write-paths.spec.ts` `[parameterized]`
- `specs/tables/field-types/selection/multi-select.spec.ts` `[parameterized]`
- `specs/tables/field-types/selection/single-select.spec.ts` `[parameterized]`: single-select VARCHAR/TEXT + option CHECK + DEFAULT + index + empty/duplicate-option negative boots
- `specs/tables/field-types/selection/status.spec.ts` `[parameterized]`: status VARCHAR/TEXT + option CHECK + DEFAULT + index + empty/duplicate/invalid-color negative boots
- `specs/tables/field-types/special/barcode.spec.ts` `[parameterized]`: barcode VARCHAR/TEXT + CHECK + UNIQUE + index parity confirmed on SQLite
- `specs/tables/field-types/special/color.spec.ts` `[parameterized]`: color VARCHAR(7)/TEXT + hex CHECK + NULL/NOT-NULL (VARCHAR(7) length gated PG-only)
- `specs/tables/field-types/special/email.spec.ts` `[parameterized]`: email VARCHAR(255)/TEXT + LOWER() + UNIQUE + NOT-NULL + index (length/constraint-COUNT gated PG-only)
- `specs/tables/field-types/special/phone-number.spec.ts` `[parameterized]`: phone VARCHAR(255)/TEXT + as-is format storage + UNIQUE + NOT-NULL + index (length gated PG-only)
- `specs/tables/field-types/special/progress.spec.ts` `[parameterized]`: progress INTEGER + 0-100 CHECK + nullability + integer roundtrip
- `specs/tables/field-types/special/rating.spec.ts` `[parameterized]`: rating INTEGER + CHECK-range + NOT-NULL + DEFAULT + index
- `specs/tables/field-types/special/url.spec.ts` `[parameterized]`: url VARCHAR(255)/TEXT + both-protocol storage + UNIQUE + NOT-NULL + index (length/constraint-COUNT gated PG-only)
- `specs/tables/field-types/text/long-text.spec.ts` `[parameterized]`: long-text TEXT + multiline/large storage + NOT-NULL + DEFAULT + index (NULL-length / `::text` cast gated PG-only)
- `specs/tables/permissions/api-field-permission-enforcement.spec.ts` `[parameterized]`: one criterion, on the upsert
- `specs/tables/permissions/organization-door-matrix.spec.ts` `[parameterized]`
- `specs/tables/permissions/organization-isolation.spec.ts` `[parameterized]`
- `specs/tables/permissions/organization-key.spec.ts` `[parameterized]`
- `specs/tables/permissions/organization-people.spec.ts` `[parameterized]`
- `specs/tables/permissions/organization-staff.spec.ts` `[parameterized]`
- `specs/tables/permissions/row-level-membership.spec.ts` `[parameterized]`: a field holding several values
- `specs/tables/permissions/row-level-permissions.spec.ts` `[parameterized]`
- `specs/tables/permissions/row-level-top-role-bypass.spec.ts` `[parameterized]`
- `specs/tables/permissions/row-rule-compared-values.spec.ts` `[parameterized]`: the whole file
- `specs/tables/permissions/table-level-access-control.spec.ts` `[parameterized]`: table-level read/write permission arrays (role-based, public, default-deny, S1 anti-enumeration)
- `specs/tables/permissions/user-access-junction.spec.ts` `[parameterized]`
- `specs/tables/relationship-view-backed-ordering.spec.ts` `[parameterized]`: view-backed parent table ordering
- `specs/tables/relationships/constraint-violation-status-and-disclosure.spec.ts` `[parameterized]`: foreign-key violation status; not-null violation status; batch-path constraint disclosure
- `specs/tables/relationships/foreign-key-constraints-and-schema-init.spec.ts` `[parameterized]`
- `specs/tables/table-definition/composite-key-record-addressing.spec.ts` `[parameterized]`
- `specs/tables/table-definition/primary-keys-and-fields.spec.ts` `[parameterized]`
- `specs/tables/unique-constraints.spec.ts` `[parameterized]`: a unique value per organisation
- `specs/tables/view-backed-rollup-source.spec.ts` `[parameterized]`: view-backed table that is a rollup source
- `specs/tables/views/materialized-view-dialect-guard.spec.ts` `[parameterized]`: A materialized view declaration is honoured on every engine
- `specs/tables/views/read-only-view-guard.spec.ts` `[parameterized]`: A config-declared view is read-only
- `specs/tables/views/view-api-access.spec.ts` `[parameterized]`: one criterion, a view over a table with lookups
- `specs/tables/views/view-filtering-conditions-and-groups.spec.ts` `[parameterized]`: filter compilation agrees on both engines; membership, not substring; no reader at boot

**`specs/templates/`**

- `specs/templates/social-media/be-reminded-the-evening-before.spec.ts` `[parameterized]`
- `specs/templates/social-media/bring-in-my-posts.spec.ts` `[parameterized]`
- `specs/templates/social-media/move-hold-or-cancel-a-post.spec.ts` `[parameterized]`
- `specs/templates/social-media/plan-the-weeks-ahead.spec.ts` `[parameterized]`
- `specs/templates/social-media/publish-what-is-due-today.spec.ts` `[parameterized]`
- `specs/templates/social-media/social-media.spec.ts` `[parameterized]`

## SQLite probes

A probe is a `@spec` that runs on SQLite only and pins one behaviour of that engine, beside its
PostgreSQL sibling. Its ID carries `-SQLITE-`. The check scans this whole page for such IDs, so never
name one that no spec carries.

| Probe ID                                            | Spec file                                                                                  |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `API-ACCOUNT-DELETE-SQLITE-001`                     | `specs/account/account-deletion.spec.ts`                                                   |
| `API-HEALTH-SQLITE-001`                             | `specs/api/health-check.spec.ts`                                                           |
| `APP-ACTIVITY-LOGGING-LIST-SQLITE-001`              | `specs/analytics/activity-logging/list-activity-logs.spec.ts`                              |
| `APP-AI-MEMORY-SQLITE-001`                          | `specs/ai/memory/conversation-history.spec.ts`                                             |
| `APP-AI-RAG-SQLITE-001`                             | `specs/ai/rag/sqlite-rag.spec.ts`                                                          |
| `APP-AI-RAG-SQLITE-002`                             | `specs/ai/rag/sqlite-rag.spec.ts`                                                          |
| `APP-AI-RAG-SQLITE-003`                             | `specs/ai/rag/sqlite-rag.spec.ts`                                                          |
| `APP-AI-RAG-SQLITE-004`                             | `specs/ai/rag/sqlite-rag.spec.ts`                                                          |
| `APP-AI-RAG-SQLITE-005`                             | `specs/ai/rag/sqlite-rag.spec.ts`                                                          |
| `APP-AI-RAG-SQLITE-006`                             | `specs/ai/rag/sqlite-rag.spec.ts`                                                          |
| `APP-AI-RAG-SQLITE-007`                             | `specs/ai/rag/sqlite-rag.spec.ts`                                                          |
| `APP-ANALYTICS-COLLECT-PAGE-VIEWS-SQLITE-001`       | `specs/analytics/collect-page-views.spec.ts`                                               |
| `APP-ANALYTICS-DEVICE-BREAKDOWN-SQLITE-001`         | `specs/analytics/query-device-breakdown.spec.ts`                                           |
| `APP-ANALYTICS-OVERVIEW-TIMESERIES-SQLITE-001`      | `specs/analytics/query-analytics-overview.spec.ts`                                         |
| `APP-ANALYTICS-QUERY-TOP-PAGES-SQLITE-001`          | `specs/analytics/query-top-pages.spec.ts`                                                  |
| `APP-ANALYTICS-TRAFFIC-SOURCES-SQLITE-001`          | `specs/analytics/query-traffic-sources.spec.ts`                                            |
| `APP-AUTH-OAUTH-RESOURCE-LINK-SQLITE-001`           | `specs/authentication/oauth-server.spec.ts`                                                |
| `APP-AUTH-OAUTH-TOKEN-EXCHANGE-SQLITE-001`          | `specs/authentication/oauth-server.spec.ts`                                                |
| `APP-AUTH-ORGANIZATION-LIST-SQLITE-001`             | `specs/authentication/groups/admin-api-for-group-management.spec.ts`                       |
| `APP-AUTOMATION-ACTION-APPROVAL-REQUEST-SQLITE-001` | `specs/automations/actions/approval.spec.ts`                                               |
| `APP-AUTOMATION-ACTION-RECORD-CREATE-SQLITE-001`    | `specs/automations/actions/record/create.spec.ts`                                          |
| `APP-AUTOMATION-ACTION-STATE-SQLITE-001`            | `specs/automations/actions/state.spec.ts`                                                  |
| `APP-AUTOMATION-TRIGGER-AUTH-SQLITE-001`            | `specs/automations/triggers/auth.spec.ts`                                                  |
| `APP-BUCKETS-LOCAL-SQLITE-001`                      | `specs/buckets/configuration/storage-provider-backends-s3-local-bytea.spec.ts`             |
| `APP-PAGES-COLLECTION-SQLITE-001`                   | `specs/pages/collection-pages.spec.ts`                                                     |
| `APP-PAGES-COLLECTION-SQLITE-002`                   | `specs/pages/collection-pages.spec.ts`                                                     |
| `APP-RECORDS-CRUD-SQLITE-001`                       | `specs/records-api/crud-operations/get-single-record.spec.ts`                              |
| `APP-RECORDS-CRUD-SQLITE-002`                       | `specs/records-api/crud-operations/update-record.spec.ts`                                  |
| `APP-RECORDS-AGGREGATE-SUM-SQLITE-001`              | `specs/records-api/filtering-sorting/views-grouping-aggregation-and-filter-safety.spec.ts` |
| `APP-RECORDS-LIST-COUNT-SQLITE-001`                 | `specs/records-api/filtering-sorting/listing-sorting-and-field-selection.spec.ts`          |
| `MIGRATION-VIEW-SQLITE-001`                         | `specs/migrations/schema-evolution/index-and-view-migrations.spec.ts`                      |

## Known limits

- A computed table's schema cannot always be swapped in place on SQLite inside one test: rows left by an
  earlier step make the rebuild fail on a foreign key. Use one server per schema.
