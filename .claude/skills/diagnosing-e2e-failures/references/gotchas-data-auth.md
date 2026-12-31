# Gotchas: data, i18n, auth and permissions

Traps in record reads and writes, SQL dialects, languages, Better Auth and role checks. Each entry
gives the symptom, the cause and what to do. Search for the words in your failure (an error string,
a status, a fixture name), then check the file an entry names before acting: the code moves on.

**Contents:** Writes and what follows them · Lists, paging and search · PostgreSQL and SQLite
differ · Permissions and refusals · Better Auth · The console under `/_admin` · AI, storage and
outbound requests

## Writes and what follows them

- **A spec reads an automation's effect right after a record write and finds nothing.** The write answers before its automations run. Poll the effect, or use `waitForSettledRuns`.
- **Two quick saves to one row answer a false 409, only under load.** Both read the row's version before either answer arrives. Queue writes per row (`use-row-save-queue.ts`) and read the version inside the queued callback.
- **A new write rule holds for the API but not for imports, seeds or automations.** Each has its own path. Enforce the rule with a database trigger, and add its refusal as a constraint class in `driver-failure.ts`, the only file that may read driver codes.
- **`Change Feed Write Coverage` reports an unreviewed variable write target.** It cannot read `DELETE FROM ${table}`. Write `${dialect.sql.systemTableRef('name')}` inline.
- **PostgreSQL answers `syntax error at or near ")"` on an insert.** Drizzle's `sql` template writes nothing for `undefined`, not even a placeholder. Drop undefined entries before building the statement.
- **Rewriting a request body in Hono middleware crashes on `.then`.** `c.req.bodyCache` holds promises. Set `{ text: Promise.resolve(json) }`.

## Lists, paging and search

- **Page 1 is right, later pages are empty.** SQL already applied `OFFSET` and `applyPagination` slices again. Use `buildPaginationMeta` for rows paged in SQL. Never page in SQL when `groupBy` is present: grouping needs the whole set.
- **A console search answers rows, yet the grid shows no match.** The grid filters again in the browser unless the response echoes `appliedQuery`. Add it to the wire response with the server-side search.
- **`.record.created_by` is empty in a template.** The records API shape lifts `created_by` and `updated_by` out of `fields`, to `createdBy` and `updatedBy` (`record-transformer-service.ts`). Before giving a surface that shape, search the templates for `.record.created_by`.

## PostgreSQL and SQLite differ

- **A page treats an empty multi-select or JSON cell as filled, only on SQLite.** Raw rows hold such cells as text (`'[]'`). Judge emptiness with `isEmptyCell`, and run the page spec with `databaseEngine: 'sqlite'`: page specs default to PostgreSQL.
- **A JSON column holds a quoted string instead of an object.** Bun.SQL encodes a string bound to `$n::jsonb`. Bind `$n::text::jsonb`.
- **Filter, sort or search over a translatable field fails on PostgreSQL only.** The column is `jsonb`. Read it as text through `translatable-value-sql.ts`, in predicates, ORDER BY, search, the command palette and CSV export.
- **A unique refusal on a translatable field names no field.** Drivers report an expression index by its name, not by column. Look the name up with `findViolatedIndexName`; catalogue queries need a LEFT JOIN on columns.
- **Lookups and rollups come back blank on create, on PostgreSQL only.** The row came from the view's trigger, not from the view. Select it again by id, and run `lookup.spec.ts` and `rollup.spec.ts` after any trigger change.
- **A storage listing check on increasing keys fails on PostgreSQL only.** The database provider sorts by its collation, not by bytes. Detect a repeated key or page token instead of requiring increasing order. A new reader of the file catalogue adds `notClaimed()`.
- **SQLite refuses `DROP COLUMN`** when an index, a unique rule, a CHECK, a foreign key or a trigger names the column. `planSqliteDrops` rebuilds the table instead: add the case there.
- **A request times out after 10 s on SQLite only.** A transaction body used the shared `db` and waits for itself. Use `tx`, or log after the commit. A raw `db.run` that is not awaited never executes.
- **A raw database write works on PostgreSQL and not on SQLite.** `getDb().execute` exists on PostgreSQL only. Use `executeRaw(getDb(), sql)`.
- **After a SQLite table rename, triggers or foreign keys still name the old table.** The rename leaves trigger bodies and other tables' `REFERENCES` as they were, on every platform. Rebuild the tables that reference it (`link-table-renames.ts`).

## Permissions and refusals

- **`Permission Evaluator Drift` fails on a new direct read of `permissions.fields`**, even a presence test. Call `declaresFieldRules` or use a read plan. Only a report of declared rules belongs in `FIELD_BLOCK_READERS`; its test pins the count.
- **A new route that writes `user.role` misses the role rules.** Better Auth hooks run only on Better Auth's endpoints. Call `role-write-validation.ts` and the shared refusals of `last-admin-rail.ts`; repeat no rule in the route.
- **A new `/records/<word>` route answers 404.** The word is read as a record id until it is in `RECORDS_PATH_WORDS` (`src/presentation/api/middleware/table.ts`).
- **A boot refusal for an operator's mistake offers a bug-report link.** Its error `_tag` is missing from `ENV_TAG_FIXES` (`operator-fixable-error.ts`). A new environment check goes in `validateOperatorEnv`, which every server boot runs.

## Better Auth

- **An option set for the change-email message is silently ignored.** Better Auth has no `sendChangeEmailVerification`. The new address goes through `sendVerificationEmail` (the token's `requestType` tells them apart), the current one through `sendChangeEmailConfirmation`.
- **A Better Auth hook's 404 reaches the client with an empty body.** `APIError('NOT_FOUND')` carries none. Throw `notFoundError()` from `auth-not-found.ts`.
- **A Better Auth `after` hook treats a refusal as success.** `ctx.context.returned` is then an `APIError`, not `undefined`. Test it with `isAPIError`. To pass data from `before` to `after`, use a `WeakMap` keyed on `ctx.context`.
- **A fact stamped on auth forms misses a form inside a template or a slot.** The gating pass returns references untouched. Stamp it at document assembly (`stampAuthFormFacts`), on the page and on `app.components`.

## The console under `/_admin`

- **A form, button or `$user.*` condition is missing under `/_admin` only.** A mounted console page renders without a session, and its preset app has no `auth`. Gate on `callerCapabilities` and `viewerIdentity`, and read the operator's app from `hostApp`.

## AI, storage and outbound requests

- **An AI search spec finds nothing about one run in three.** The record's chunks were inserted one by one and the spec waited for the first. Write a record's embedding rows in one INSERT.
- **Uploaded files are not in the data folder.** On PostgreSQL with no `STORAGE_PROVIDER`, files live in the database. Set the provider in the fixture when the spec reads the disk.
- **A deleted bucket file still downloads.** The bucket route answers from a memory cache. After `storage.delete` outside that route, call `evictTransformCacheForKey(key)`.
- **A unit test stubbing `fetch` gets `private-host`.** `guardedFetch` resolves names first. Pass `resolveHost: null` with a `// resolve-host: off -- <reason>` comment. In E2E, set `SOVRIUM_TEST_RESOLVE_HOST=name=ip`.
