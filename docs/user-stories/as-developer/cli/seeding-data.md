# Seeding Data

> **Feature Area**: CLI - Seeding
> **Schema**: `src/domain/models/seed/`
> **E2E Specs**: `specs/cli/seeding-data.spec.ts`
> **Command Surface**: [`sovrium seed`](./commands/seed.md) (`US-CLI-COMMANDS-SEED`)

---

## Overview

`sovrium seed` reads a folder of `seed/<table>.yaml` files and writes their rows into an app's tables through the same application use-cases the records API uses. It resolves cross-table links by natural key, orders tables by dependency, and expands relative-date tokens so a regenerated data set never goes stale.

The three hard problems in any seeding tool are **relational references**, **idempotency**, and **ordering**. Every comparable product solves them, and their choices explain this design:

| Product                 | Reference mechanism                                            | What we took / rejected                                                                                                                  |
| ----------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Rails fixtures**      | Reference by **label**; id derived by hashing the label        | **Took** the label idea, **rejected** the derived id — Sovrium ids are autoincrement and shared with user rows, so a hash would collide. |
| **Prisma `db seed`**    | `connect` by unique field; `upsert` for idempotency            | **Took** the upsert-by-unique-field model, which is exactly `fieldsToMergeOn`.                                                           |
| **Supabase `seed.sql`** | Raw SQL, author orders inserts by hand                         | **Rejected** author-ordered inserts. Deriving order from the config is what lets a template author reorder freely.                       |
| **Strapi import**       | Documents that "relying on the ID of an entry is not reliable" | **Took** that conclusion verbatim — it is the whole case for natural keys.                                                               |
| **Snaplet Seed**        | Auto-creates relational entities; deterministic generation     | **Rejected** generated fake data. Demo data must be _plausible for the domain_, and generated names read as noise on a public page.      |
| **Directus snapshots**  | Snapshot/apply of a whole database                             | **Rejected** — a snapshot is a binary blob nobody reviews in a PR, and dates in it freeze.                                               |

The one thing none of them do is **rolling dates**, and it is the feature that makes nightly regeneration worth more than a snapshot: a CRM whose deals all closed last July looks abandoned by November, and every dashboard, chart and calendar view in the app renders an empty window.

### Seed file layout

`seed/` mirrors `config/tables/` one-for-one, so an author never learns a second layout.

```
src/templates/crm/
  config/tables/{activities,companies,contacts,deals,enquiries,tags,tasks}.yaml
  seed/{activities,companies,contacts,deals,enquiries,tags,tasks,users}.yaml
  seed/assets/              # optional: the files the records attach
```

```yaml
# seed/deals.yaml
mergeOn: [name] # optional; see "key vs mergeOn"
records:
  - key: acme-renewal # file-local natural key
    fields:
      name: Acme renewal
      company: '@companies.acme' # link, resolved to an id
      stage: Negotiation
      value: 48000
      close_date: '{{today+21d}}'
```

### Quote select options that start with a digit

YAML parses `size: 201-1000` as the **number** `201`. Silently. Every option in an ordinary company-size list collapses the same way:

| Written unquoted | Parsed as |
| ---------------- | --------- |
| `1-10`           | `1`       |
| `11-50`          | `11`      |
| `51-200`         | `51`      |
| `201-1000`       | `201`     |
| `1000+`          | `1000`    |
| `2.0`            | `2`       |
| `07`             | `7`       |

The rule is that a scalar **beginning with a digit** is a number until the parser proves otherwise, and a trailing range, suffix, or zero-pad is not proof. Word-shaped options (`Active`, `Doing`, `High`) need no quotes; range-shaped, suffixed, version-like, and zero-padded ones do. The `crm` template's `seed/companies.yaml` quotes its `size` values for exactly this reason.

```yaml
fields:
  size: '201-1000' # the string the option declares
  # size: 201-1000    # the number 201 — refused, and the file does not look wrong
```

The refusal that follows is correct; that is what makes this expensive. The seed file _reads_ as though it names the declared option, so the operator sees a value they never knowingly wrote being rejected. `CLI-SEED-027` pins the mitigation: the message prints the submitted value beside the declared list, and `201` sitting next to `'1-10', '11-50', '51-200', '201-1000', '1000+'` makes the coercion self-evident at the point of failure.

Note the trap is narrower than the YAML 1.1 folklore suggests — `yes`, `no`, `on`, and `off` parse as **strings** here, not booleans. Over-quoting defensively against the wrong hazard is how the real one gets missed.

### `key` vs `mergeOn` — two different identities

`key` is **file-local**. It exists so one row can name another before either has a database id, and it is **never written to the database**. `mergeOn` is a **database** identity: real, uniquely-constrained columns used as `fieldsToMergeOn` when `--mode upsert` replays over existing rows.

The two are never conflated: `key` is not a column, so there is nothing to match on, and inventing a hidden column to store it would put seeding metadata into every user's schema forever.

When `mergeOn` is omitted, `upsert` falls back to the table's single `unique: true` field. Zero such fields, or more than one, is **refused rather than guessed** — an upsert merging on the wrong column silently overwrites unrelated rows, and that is not a failure anyone notices in time.

### Modes

| Mode       | Behavior                                     | Existing rows                                 |
| ---------- | -------------------------------------------- | --------------------------------------------- |
| `if-empty` | Seed only tables with no rows. **Default.**  | Untouched; the table is skipped and reported. |
| `upsert`   | Replay by `mergeOn`. Idempotent across runs. | Matched rows updated; unmatched rows created. |
| `replace`  | Hard-delete every row, then insert.          | Destroyed, including soft-deleted ones.       |

Three decisions inside those rows:

- **`if-empty` counts soft-deleted rows as present.** A table whose only rows are soft-deleted is _not_ empty. Treating it as empty would re-seed alongside them, and the duplicates appear the moment anyone restores.
- **`if-empty` is per-table, not per-run.** A table added to a template later gets seeded on the next nightly run without disturbing the ones already populated.
- **`replace` deletes children first**, in reverse dependency order, inside one transaction. If a table outside the seed set holds a foreign key into a replaced table, the delete fails, the transaction rolls back, and the error names the referring table. Cascading instead would delete user data nobody asked to touch.

### System columns a seed file may set

A seed file writes declared fields. Of the columns the engine adds to every
table, exactly one may also be set from a seed file: **`created_at`**.

```yaml
# seed/campagnes.yaml
mergeOn: [code]
records:
  - key: printemps
    fields:
      code: recj4t7RWB2FN5Kd3
      statut: active
      created_at: '2023-03-14T12:00:00Z' # the date the source system recorded
```

It exists for one job: importing rows from another system without stamping them
all with the import date. Its rules follow from what the column means — the
moment the row came into being, which happens once:

- **It is written on insert, in every mode that inserts** (`if-empty`,
  `replace`, and the create half of `upsert`).
- **It is never updated.** When `upsert` matches an existing row, a
  `created_at` in the file is ignored, even if it differs: the row was created
  when it was first written. The same rule holds for every other writer (on PostgreSQL a trigger restores the old value on any `UPDATE`).
- **Everything else stays engine-owned.** `updated_at` and `deleted_at` are
  refused in a seed file as undeclared fields. A seeded row's author is the
  system: a table with a `created-by` field records `system` for every seeded
  row, in `upsert` as in the other modes.

There is no `preserve:` header to opt in. `created_at` is write-once by the engine's own rule, so a seed file that sets it cannot rewrite history, and a
header would only be a second switch for a behaviour that has one correct
setting. Over the HTTP API, a request body cannot set `created_at` or an author column.

### Table ordering

Order is derived from the config's relationship fields, not from the author.

| `relationType` | Foreign key lives on | Edge? |
| -------------- | -------------------- | ----- |
| `many-to-one`  | this table           | yes   |
| `one-to-one`   | this table           | yes   |
| `many-to-many` | junction (both ends) | yes   |
| `one-to-many`  | **the child table**  | no    |

Excluding `one-to-many` is load-bearing. `companies.contacts: one-to-many` plus `contacts.company: many-to-one` is **one** relationship declared from both ends; counting both directions would report the most ordinary schema in the catalog as a cycle.

A genuine cycle has no correct order, so there is no safe default. The run stops and names the cycle and the field that closes it — picking an arbitrary order would insert rows with dangling links and **report success**.

A relationship whose `relatedTable` is its own table is **not** an edge. It cannot order anything — the table is both parent and child — so it is resolved inside the table instead, in two passes: every row is inserted with its self-links empty, then each self-link is written once the row it names has an id. That makes the order of rows inside the file irrelevant too; `ahmed` may name `ines` as manager before `ines` appears. Under `--mode upsert` the second pass writes the same id again, so a replay is still one row per `mergeOn` value.

```yaml
# seed/employees.yaml
records:
  - key: ahmed
    fields:
      name: Ahmed Benali
      manager: '@employees.ines' # same table, named before it is defined
  - key: ines
    fields:
      name: Inès Moreau
```

### Relative-date tokens

`{{today}}`, `{{now}}`, and offsets: `{{today+7d}}`, `{{today-30d}}`, `{{now-6h}}`. Units are `d`, `w`, `h`, `m`.

- Rendered in **UTC**. A local-time `today` would render a different date on two hosts in different time zones, and the data would stop being a pure function of its input.
- Every row in one run shares **one anchor instant**, so two tables seeded either side of midnight cannot disagree about "today".
- **The anchor can be pinned.** `--today <YYYY-MM-DD>` (or `SOVRIUM_SEED_TODAY`) sets the day every `{{today…}}` token resolves against, so a seed reproduces a fixture's exact dates on any day. The flag wins over the variable. A value that is not a real calendar date is refused before anything is written, rather than falling back to the wall clock.
- The token must be the **entire field value**. An embedded token cannot know whether the column wants a date or a sentence.
- An unrecognised `{{…}}` is **refused, never passed through**. Storing `{{today +7}}` verbatim surfaces as literal braces rendered on a live demo page, with nothing in the run reporting a problem. Literals escape as `\{{`.

### Seeding as a user (`--as`)

By default every seeded row is written by the system actor, so a `created-by` column reads `system`. A seed run writes no activity-log entry, in any mode and under `--as` too: seeding is an operator loading data, not a sequence of business events, and the activity log stays the history of what people did in the app. `--as <email>` writes the whole run with that account's session instead: `created-by` and `updated-by` columns carry the account's id, exactly as if that person had created the rows through the app. It is how a demo shows "created by Inès" instead of a sea of `system`.

The account must already exist — in the database, or in `seed/users.yaml` of the same run, since accounts are written before any table. An email with no account is refused before anything is written; falling back to `system` would produce the very attribution the flag was passed to avoid.

### Seeded accounts and `user` fields

`seed/users.yaml` creates sign-in accounts. It is told apart from a seed file for a table named `users` by its top-level key: `users:` lists accounts, `records:` lists rows.

```yaml
# seed/users.yaml
users:
  - email: ines@northwind.example
    name: Inès Moreau
    role: admin
    password: 'Correct-Horse-Battery-42' # optional
  - email: ahmed@northwind.example
    name: Ahmed Benali
    role: member # password from SOVRIUM_SEED_PASSWORD
```

- Accounts are written **through the authentication layer**, before any table, so they can sign in with the password given — a row inserted straight into the user table would have no credential and could never log in.
- `password` is optional; without it the account takes `SOVRIUM_SEED_PASSWORD`. With neither, the run is refused by email: an account nobody can sign in to is not a demo account — unless the entry says so with `invited: true` (a pending invitation, see [Seeding Pending Invitations](./seeding-invitations.md)) or `unclaimed: true` (an account its owner claims later, `CLI-SEED-INVITE-006`).
- `role` must be one the app accepts, exactly as for `sovrium admin create`.
- An email that already has an account is left as it is, so replaying a seed never resets a password someone changed.

A `user` field takes `'@user:<email>'`, resolved to that account's id. It follows the `@asset:` form — a `:` after a reserved word — so it can never be mistaken for a `@<table>.<key>` link. An email with no account is refused with the file, the row key, the field and the email.

### Refusal catalogue

Every one of these exits `1` and names the file, the row key, and what was expected. Each entry below is a place where the lenient alternative produces a data set that looks right and is wrong.

| Refusal                                                    | What the lenient alternative would do                                 |
| ---------------------------------------------------------- | --------------------------------------------------------------------- |
| Seed file for a table the config lacks                     | Silently seed nothing and exit 0                                      |
| Field the table does not declare                           | Fail at the driver, naming a column instead of the seed file          |
| Unresolvable `@table.key`                                  | Store the literal text in an integer foreign key                      |
| Duplicate `key` in one file                                | Make every reference to it a coin flip                                |
| Dependency cycle                                           | Insert rows with dangling links and report success                    |
| Malformed `{{…}}` token                                    | Render literal braces on a live page                                  |
| Malformed `@…` reference                                   | Store `@compnaies.acme` as text                                       |
| `upsert` with no resolvable `mergeOn`                      | Degrade to create and duplicate the whole data set on the second run  |
| `@user:<email>` naming no account                          | Leave the field empty and report success                              |
| `--as <email>` naming no account                           | Attribute every row to `system`, not to the author the flag names     |
| An account with no password and no `SOVRIUM_SEED_PASSWORD` | Create an account nobody can sign in to                               |
| `--today` that is not a real calendar date                 | Fall back to the wall clock, so dates drift from the fixture silently |

---

## US-CLI-SEEDING-DATA: Load Relational Sample Data From Files

**As a** template author or demo fleet operator,
**I want to** write seed files that reference each other by name and carry dates relative to today,
**so that** one data set replays correctly against any database, in any order, on any night, forever.

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                                                                                                                                                        | Status |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-SEED-001          | A single table with no links seeds its rows with the declared values                                                                                                                                                                                             | ✅     |
| CLI-SEED-002          | A `@table.key` reference resolves to the linked row's real id                                                                                                                                                                                                    | ✅     |
| CLI-SEED-003          | Tables are written parent-first regardless of file order                                                                                                                                                                                                         | ✅     |
| CLI-SEED-004          | A `many-to-many` reference list writes junction rows                                                                                                                                                                                                             | ✅     |
| CLI-SEED-005          | `{{today+Nd}}` renders a real date relative to the run                                                                                                                                                                                                           | ✅     |
| CLI-SEED-006          | Every row in one run shares one anchor instant                                                                                                                                                                                                                   | ✅     |
| CLI-SEED-007          | `if-empty` skips a table that already has rows, leaving them untouched                                                                                                                                                                                           | ✅     |
| CLI-SEED-008          | `if-empty` treats a table holding only soft-deleted rows as non-empty                                                                                                                                                                                            | ✅     |
| CLI-SEED-009          | `upsert` run twice produces the same row count, with no duplicates                                                                                                                                                                                               | ✅     |
| CLI-SEED-010          | `upsert` updates a changed field on an existing row rather than inserting                                                                                                                                                                                        | ✅     |
| CLI-SEED-011          | `replace` removes pre-existing rows before inserting                                                                                                                                                                                                             | ✅     |
| CLI-SEED-012          | `replace` removes soft-deleted rows too                                                                                                                                                                                                                          | ✅     |
| CLI-SEED-013          | An unresolvable `@table.key` exits 1, naming the file, row and available keys                                                                                                                                                                                    | ✅     |
| CLI-SEED-014          | A field the table does not declare exits 1 and lists the table's fields                                                                                                                                                                                          | ✅     |
| CLI-SEED-015          | A seed file for a table the config lacks exits 1 and lists the config's tables                                                                                                                                                                                   | ✅     |
| CLI-SEED-016          | A dependency cycle exits 1 and names the cycle                                                                                                                                                                                                                   | ✅     |
| CLI-SEED-017          | A duplicate `key` within one file exits 1 and names the key                                                                                                                                                                                                      | ✅     |
| CLI-SEED-018          | An unparseable seed file exits 1 and names the file                                                                                                                                                                                                              | ✅     |
| CLI-SEED-019          | `upsert` with no `mergeOn` and no single unique field exits 1                                                                                                                                                                                                    | ✅     |
| CLI-SEED-020          | A malformed `{{…}}` token exits 1 rather than storing braces                                                                                                                                                                                                     | ✅     |
| CLI-SEED-021          | `--dry-run` reports counts and leaves every table empty                                                                                                                                                                                                          | ✅     |
| CLI-SEED-022          | Seeding works identically on PostgreSQL and SQLite                                                                                                                                                                                                               | ✅     |
| CLI-SEED-023          | `@asset:<file>` uploads from `seed/assets/` and stores the storage key                                                                                                                                                                                           | ✅     |
| CLI-SEED-024          | An attachment field declaring a bucket is seeded into that bucket, and a public bucket serves the file to a reader with no session                                                                                                                               | ✅     |
| CLI-SEED-025          | `upsert` on a table with many-to-many seed data writes each row's links, replacing the links it had                                                                                                                                                              | ✅     |
| CLI-SEED-026          | A value the database rejects names the field, the value and the limit                                                                                                                                                                                            | ✅     |
| CLI-SEED-027          | A value outside a select's options names the value and lists the options                                                                                                                                                                                         | ✅     |
| CLI-SEED-028          | A seed run writes no audit entry in any mode: no activity-log entry for a row it creates, updates or deletes, and no audit-trail entry                                                                                                                           | ✅     |
| CLI-SEED-029          | On PostgreSQL, a seed run writes no activity-log entry for the rows it creates or updates, and no audit-trail entry                                                                                                                                              | ✅     |
| CLI-SEED-030          | Upsert writes a row's `created_at` from the seed file when it inserts the row, on both engines                                                                                                                                                                   | ✅     |
| CLI-SEED-031          | A second upsert after a source edit updates the edited field and leaves `created_at` untouched                                                                                                                                                                   | ✅     |
| CLI-SEED-032          | Upsert into a table with a `created-by` field succeeds and records the system as author                                                                                                                                                                          | ✅     |
| CLI-SEED-033          | `if-empty` also writes `created_at` from the seed file when it inserts                                                                                                                                                                                           | ✅     |
| CLI-SEED-034          | `--dry-run` in upsert mode does not claim it would create rows that already exist                                                                                                                                                                                | ✅     |
| CLI-SEED-035          | A row may link to another row of the same table, even one defined later in the file                                                                                                                                                                              | ✅     |
| CLI-SEED-036          | `upsert` replayed on a self-linked table keeps one row per key and the same link                                                                                                                                                                                 | ✅     |
| CLI-SEED-037          | `--as <email>` stamps `created-by` and `updated-by` with that account; without it they stay `system`                                                                                                                                                             | ✅     |
| CLI-SEED-038          | `seed/users.yaml` creates accounts that can sign in, with a file password or `SOVRIUM_SEED_PASSWORD`                                                                                                                                                             | ✅     |
| CLI-SEED-039          | `@user:<email>` fills a `user` field with that account's id                                                                                                                                                                                                      | ✅     |
| CLI-SEED-040          | `@user:<email>` naming no account exits 1, naming the file, row, field and email                                                                                                                                                                                 | ✅     |
| CLI-SEED-041          | `--today` or `SOVRIUM_SEED_TODAY` pins every relative date to that day                                                                                                                                                                                           | ✅     |
| CLI-SEED-REGRESSION   | Full seeding workflow across modes, links, dates and refusals                                                                                                                                                                                                    | ✅     |
| CLI-SEED-REGRESSION-2 | Re-importing a source export keeps creation dates and authorship across upserts                                                                                                                                                                                  | [ ]    |
| CLI-SEED-042          | A YAML list of `@asset:<file>` tokens seeds a `multiple-attachments` field with one uploaded file per token, in order                                                                                                                                            | ✅     |
| CLI-SEED-043          | A relative date may end with a time of day (`{{today+6d 14:00}}`) and is written as that time on the resolved day, whatever the clock reads                                                                                                                      | ✅     |
| CLI-SEED-REGRESSION-4 | A template seeds an event with its photo wall and a start time that reads the same on every run                                                                                                                                                                  | [ ]    |
| CLI-SEED-REGRESSION-5 | A publication seeds its covers into their own public bucket and a reader loads them                                                                                                                                                                              | [ ]    |
| CLI-SEED-044          | An empty string seeded into a date or a datetime stores no value (null), on both engines                                                                                                                                                                         | ✅     |
| CLI-SEED-045          | With `SOVRIUM_DEV_CLOCK` set, a row the seed file gives no `created_at` is created on the pinned day, as the pinned host's runs and conversations are; a `created_at` the file writes wins, and a seed with no pinned clock stamps the real day, on both engines | ✅     |
| CLI-SEED-046          | With `SOVRIUM_DEV_CLOCK` set, every table the seed writes is created on the pinned day (a table that counts its links or holds attachments as much as the tables that link to it), on both engines                                                               | ✅     |
| CLI-SEED-047          | Re-seeding a row in upsert mode with the same attachment file stores the same key, so the row is unchanged                                                                                                                                                       | ✅     |
| CLI-SEED-048          | An `@asset` reference into a folder of `seed/assets` stores the file under its own filename, the folder only telling same-named files apart                                                                                                                      | ✅     |
| CLI-SEED-049          | A `json` column seeded with a YAML list or map stores that structure, not a string holding its JSON                                                                                                                                                              | ✅     |
| CLI-SEED-REGRESSION-6 | An HR team imports a leave register with dates not known yet into PostgreSQL                                                                                                                                                                                     | [ ]    |

`CLI-SEED-026` and `CLI-SEED-027` pin the **message**, not the refusal. The CHECK constraints generated from `options` and `max` refuse the row; the reason lives on the driver error's `cause`, and reporting only the outer wrapper (`Failed to create record in companies`) would name the file and the row but not the field, the value or the limit. That is the whole diagnosis the operator needs, so the assertion that holds these two specs is the negative one: the wrapper must **not** be the whole message.

`CLI-SEED-027` deliberately submits an unquoted `size: 201-1000` rather than an obviously wrong string. That is the [digit-leading option trap](#quote-select-options-that-start-with-a-digit), where the seed file looks correct and only the message can tell the author otherwise.

Attribution is deliberately **not** a second validation pass. The driver names the constraint, Sovrium generated that constraint's name from a field name, and the run holds the value it submitted for that field: three facts joined rather than recomputed. Checking `options` / `min` / `max` in the seed path would be a second decoder of the same rules, free to drift from the DDL it is meant to explain, and able to refuse rows the database would have accepted.

`CLI-SEED-022` runs the write path on both engines because it goes through raw column encoding, where the two dialects differ on array-valued columns.

### Several files, and a time of day (`-042`, `-043`)

A YAML list of `@asset:` tokens uploads one file per token into a `multiple-attachments` field, in order (DEC-195). A `today` token may end with a 24-hour time (`{{today+6d 17:00}}`), written as that time on the resolved day in UTC, the same clock every relative date is rendered in, so a replay on a host in another time zone writes the same instant; `--today` pins the day. `{{now+6d}}` keeps the clock's own time. Pointers: `resolveSeedValue` in `src/cli/commands/seed/resolve.ts` and the token grammar in `src/domain/models/seed/relative-date.ts`.

### Attachments: a stable key, and folders under `seed/assets/` (`-047`, `-048`)

An `@asset:` upload is stored under a key whose `<uuid>-` prefix is **derived**, not drawn at random: from the seeded row (its table and key), the field, the file's position in it, and the SHA-256 of the bytes. Re-seeding the same row with the same file therefore writes the same key, and an `upsert` replay reports the row `unchanged` instead of `updated`; a changed file gets a new key; two rows, or two slots of one row, holding the same bytes still get two stored files, so deleting one never removes the other. The prefix keeps the UUID shape, so a reader that strips it shows the filename.

An `@asset:` reference may name one folder under `seed/assets/`: `@asset:<folder>/<file>`. The folder only tells apart two different files that share a name; the stored file keeps its own filename (`photo.png`, not `wall/photo.png`). `sovrium import` relies on it to keep each attachment's source filename (`@asset:<sha256>/logo.png`). A path climbing out of `seed/assets/`, or more than one folder deep, is refused.

### Links and buckets on an upsert or a public file (`-025`, `-024`)

- **`upsert` writes many-to-many links** (`CLI-SEED-025`, DEC-743): it writes each seeded row's links and replaces the links that row had, so the seed file is the whole truth about that row's links and a replay changes none.
- **An attachment goes to the bucket its field declares** (`CLI-SEED-024`): `@asset:` uploads the file into that bucket, and a bucket declared `public: true` serves it without a session.

> **Webhooks and record automations (DEC-396).** `sovrium seed` is the one road that fires neither: a seed loads sample data, and starting the operator's notifications or downstream sync for it would be wrong. Every other road that writes a record fires both — see [table-webhooks.md — US-TABLES-TABLE-WEBHOOKS-007](../tables/table-webhooks.md).

### Sub-stories

Seeding one table at a time and replaying (translatable merge keys, references into a table an earlier run wrote, a many-to-many beside a many-to-one, files outside `--table`, the `\` escape) continues in [Scoped And Repeated Seed Runs](seeding-data/scoped-and-repeated-runs.md).

A record naming its own author (`created_by: '@user:<email>'`, honoured on insert; any other author value skipped with a warning) continues in [A Seed Record Names Its Author](seeding-data/record-authors.md).

The comment threads of seeded records (`seed/comments.yaml`: each comment's text, author, date and replies, written once per record) continue in [A Seed Folder Carries Comment Threads](seeding-data/record-comments.md).

Taking the sample records out again (`--remove`: what counts as one, what stays, the question it asks) continues in [The Sample Records of an App Are Removed in One Command](seeding-data/remove-sample-records.md).

### Implementation References

- Seed file format, tokens, references, ordering: `src/domain/models/seed/`
- Write path: `src/application/use-cases/tables/write-record-programs.ts` (`createRecordProgram`), `src/application/use-cases/tables/batch-operations.ts` (`upsertProgram`)
- Composition root: `src/infrastructure/database/table-live-layers.ts` (`TableLive`), `src/infrastructure/layers/table-layer.ts` (`runTableProgram`)
- Actor: `src/application/use-cases/automations/build-guest-session.ts` (`buildSystemSession`)
- Self-link second pass: `src/cli/commands/seed/write.ts`
- Accounts, `--as`, `@user:`: `src/application/use-cases/seed/seed-values.ts`, `src/domain/models/seed/references.ts`, the account writer `sovrium admin create` uses
- `--today`: `src/domain/models/seed/relative-date.ts`
- Command handler: `src/cli/commands/seed.ts`
- E2E spec: `specs/cli/seeding-data.spec.ts`
