# `sovrium import` — data

> **Feature Area**: CLI — migrate an app out of another tool: records, links, attachments and collaborators
> **Schema**: `src/domain/models/seed/seed-jsonl.ts` (the JSON Lines spelling and the `seed/import/` layer), `src/domain/models/seed/seed-file.ts` (the seed format), `src/domain/models/import/canonical-base.ts` (records in the intermediate model), `src/domain/models/import/import-report.ts` (the `data` section)
> **E2E Specs**: `specs/cli/import/data.spec.ts`
> **Decision**: ADR-022 amendment A14, bounds 2, 4 and 8; DEC-739 (the seed format), DEC-740 (real captures), DEC-741 (attachments), DEC-742 (unclaimed accounts), DEC-743 (many-to-many upsert), DEC-744 (Zite), DEC-765 (source fidelity: creation instant, autonumber, collaborator name, a re-run that updates nothing)
> **Siblings**: [fetch](./fetch.md), [tables](./tables.md), [automations](./automations.md), [forms](./forms.md); the seed command: [Seeding Data](../seeding-data.md)
> **Status**: `[x]` Complete

---

## Overview

The importer writes **files only**. A table's records become a seed file in the format `sovrium seed` reads, and `--apply` hands those files to `sovrium seed`. The importer itself never writes a row.

```
seed/                     hand-written seed data, committed as before
seed/import/              written by sovrium import, added to .gitignore
  companies.yaml          ≤ 5,000 records: YAML
  deals.jsonl             > 5,000 records: JSON Lines
  assets/<sha256>/<name>  attachments, referenced as @asset:<sha256>/<name>
  users.yaml              collaborators, as unclaimed accounts: no password, no invitation
```

### Why `seed/import/`, and why it is gitignored

A migration carries the operator's real records, form responses and collaborator emails. They belong in their database, not in a repository that is usually pushed. So the importer writes them to `seed/import/` and adds `seed/import/` to the project's `.gitignore` (`-001`). The table **definitions** still go into the config, which is committed as usual.

### How the `seed/import/` layer is read

- **`sovrium import --apply`** seeds the `seed/import/` layer alone, in `upsert` mode: exactly `sovrium seed --dir seed/import --mode upsert`, which the report prints so it can be replayed (`-002`).
- **A plain `sovrium seed`** reads `seed/` and `seed/import/` as one set: one dependency order, `@table.key` references across both, each layer's `@asset:` resolved against its own `assets/`. A table with a seed file in both layers is refused, naming both files (`-005`).
- **`sovrium seed --dir <folder>`** reads that one folder.
- **No automation runs** while seeding, and every imported automation is disabled anyway (`-002`).

### Idempotent: a re-run changes nothing

Every imported table carries a `source_id` field, `unique`, holding the source record's id, and its seed file declares `mergeOn: [source_id]`. A record's seed `key` is its source id too, so links are written as `@<table>.<source id>` and resolve through the seed's own reference pass (`-006`). Re-running `--write --apply` on the same snapshot rewrites no file and changes no row (`-003`). A CSV whose `id` column holds a distinct value on every row is keyed by it, and that column becomes `source_id` rather than a field of its own. A CSV with no such column has nothing stable to match on: its rows are keyed by position, and the report says so (`-010`).

### Links, attachments and collaborators

- **Links** are written as `@<table>.<source id>` references, a list of them when the link holds several records. A link that holds several records on both sides is a many-to-many relationship, and `--apply` writes its link rows in `upsert` mode like any other column (`-006`).
- **Attachments** are copied byte for byte from the snapshot into `seed/import/assets/<sha256>/<source filename>` and referenced as `@asset:<sha256>/<source filename>`. The folder, named by the file's hash, only tells apart two different files that share a name; the stored file keeps the filename it had in the source tool, so the app shows `logo.png`, never a hash (`-007`). Its storage key is derived from the row and the bytes, never drawn at random, so re-applying the same snapshot leaves an attachment column exactly as it was (`-011`).
- **Collaborators** become `user` values written `@user:<email>`, and `seed/import/users.yaml` lists each one as an **unclaimed** account: no password, no invitation, nothing sent and no `SOVRIUM_SEED_PASSWORD` needed. The person claims the account later through the app's ordinary roads, a password reset to that email or an invitation an admin sends (`-008`).

### What a record keeps from its source

An imported row is the source record, not a copy stamped at import time:

- **Its creation instant.** A record's creation time in the source (Airtable's `createdTime`, Notion's `created_time`, Baserow's and Zite's `created` column) is written as the seed record's `created_at`, the one system column a seed may set. The row's `created_at` and every `created-at` field of the table then read that instant, not the moment the import ran (`-017`).
- **Its autonumber.** An autonumber field keeps the value the source gave each record, so a number people already quote ("project 2") still names the same record. A row created in Sovrium afterwards is numbered after the highest imported value (`-018`). A record the source gave no number takes the next after the highest, as in any seed (`CLI-SEED-RUNS-017`).
- **Its collaborators' names.** An account the import creates for a collaborator carries the name the source gives that person. Only when the source gives no name does it fall back to the local part of the email (`-019`).
- **Nothing on a re-run.** Re-running `--write --apply` on the same snapshot updates no row, including a row with attachments and collaborators in an app with accounts: every count is unchanged and no `updated_at` moves (`-020`).

### Zite databases

A Zite snapshot's tables and records follow the same path: one seed file per table, keyed and merged by the Zite record id, and a re-run that inserts and updates nothing (`-012`).

### JSON Lines above 5,000 records

A table above 5,000 records is written as `seed/import/<table>.jsonl`: a header line `{"format":"sovrium.seed","version":1,"mergeOn":["source_id"]}`, then one record per line, in exactly the shape of a YAML record. `sovrium seed` reads both spellings; a refused line is named by its number (`-004`).

### Inspiration

- **Rails fixtures and `sovrium seed`** reference a row by a natural key; the source record id is the natural key a migration already has.
- **Prisma's upsert by unique field** is the `mergeOn` model the re-run relies on.
- **BigQuery and Elasticsearch bulk loads** settled on newline-delimited JSON for the same reason: it streams, and an error names a line.

---

## US-CLI-IMPORT-DATA: Bring My Records Across Without Committing Them

**As a** developer migrating a live base with real customers in it,
**I want to** carry its records, links, attachments and collaborators into my Sovrium database through seed files I can replay,
**so that** the new app opens with the same data, a re-run never duplicates it, and none of it ends up in my repository.

### Configuration

```bash
sovrium import ./snapshot --config app.yaml --write             # config + seed/import/*
sovrium import ./snapshot --config app.yaml --write --apply     # … then seed it (upsert)
sovrium seed --dir seed/import --mode upsert                     # replay later, the same thing
sovrium import ./snapshot --config app.yaml --write --only data # seed files only
```

### Acceptance Criteria

| Spec ID             | Criterion                                                                                                                                                                                                                                                                                                                           | Status |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-IMPORT-DATA-001 | Writing a CSV puts its rows in a seed file under seed/import keyed by source id, and adds seed/import to .gitignore                                                                                                                                                                                                                 | ✅     |
| CLI-IMPORT-DATA-002 | Applying writes the files then seeds them, so the database holds every source row and no automation runs                                                                                                                                                                                                                            | ✅     |
| CLI-IMPORT-DATA-003 | Running write and apply again on the same input changes no file and no row                                                                                                                                                                                                                                                          | ✅     |
| CLI-IMPORT-DATA-004 | A table above the JSON Lines threshold is written as JSON Lines under seed/import and seeded in full                                                                                                                                                                                                                                | ✅     |
| CLI-IMPORT-DATA-005 | A plain seed run loads the seed/import layer beside seed, and refuses a table seeded in both                                                                                                                                                                                                                                        | ✅     |
| CLI-IMPORT-DATA-006 | Links between Airtable records are written as seed references and resolve to the linked rows                                                                                                                                                                                                                                        | ✅     |
| CLI-IMPORT-DATA-007 | Attachments are copied into seed/import/assets and referenced from the seeded rows                                                                                                                                                                                                                                                  | ✅     |
| CLI-IMPORT-DATA-008 | Collaborators become user values and unclaimed accounts with no password and no invitation                                                                                                                                                                                                                                          | ✅     |
| CLI-IMPORT-DATA-009 | Importing only data writes the seed files and leaves the config untouched                                                                                                                                                                                                                                                           | ✅     |
| CLI-IMPORT-DATA-010 | A CSV with no id column is keyed by row position and the report says so                                                                                                                                                                                                                                                             | ✅     |
| CLI-IMPORT-DATA-011 | Running write and apply again on an Airtable snapshot with attachments changes no file and no row                                                                                                                                                                                                                                   | ✅     |
| CLI-IMPORT-DATA-012 | Zite records are written to seed/import keyed by their Zite record id, and a re-run changes no row                                                                                                                                                                                                                                  | ✅     |
| CLI-IMPORT-DATA-013 | Notion people become unclaimed accounts and Notion files are copied into seed/import/assets                                                                                                                                                                                                                                         | ✅     |
| CLI-IMPORT-DATA-014 | Google Sheets rows are keyed by row position, the report says so, and they seed in full                                                                                                                                                                                                                                             | ✅     |
| CLI-IMPORT-DATA-015 | Every link of a Notion relation past 25 links and every row past the query cap reach the database                                                                                                                                                                                                                                   | ✅     |
| CLI-IMPORT-DATA-016 | A Baserow workspace export is seeded with its links, its count and rollup read through them, and a re-run changes no row                                                                                                                                                                                                            | ✅     |
| CLI-IMPORT-DATA-017 | An imported row keeps the creation instant its source record carries, in created_at and in a created-at field                                                                                                                                                                                                                       | ✅     |
| CLI-IMPORT-DATA-018 | An imported autonumber keeps the value the source gave each record, and the next row continues after the highest                                                                                                                                                                                                                    | ✅     |
| CLI-IMPORT-DATA-019 | A collaborator account keeps the name the source gives it, rather than the local part of its email                                                                                                                                                                                                                                  | ✅     |
| CLI-IMPORT-DATA-020 | Re-running write and apply on an Airtable snapshot with attachments and collaborators, in an app with accounts, updates no row                                                                                                                                                                                                      | ✅     |
| CLI-IMPORT-DATA-021 | With `--ci`, an import prints one JSON event per line on standard output (`started`, a `table` event per kind of thing as it lands with its record count, then `done` with the total, or one `error` with a `code` and a message naming the file), and its human report on standard error, so the desktop app can show its progress | ✅     |
| CLI-IMPORT-DATA-022 | Applying an import to an app serving customer organisations is refused without `--organization <id>`, before any file is written, and files every record under the one named; the same export applied for another inserts its own rows                                                                                              | ✅     |

### Regression Tests

| Spec ID                    | Workflow                                                                          | Status |
| -------------------------- | --------------------------------------------------------------------------------- | ------ |
| CLI-IMPORT-DATA-REGRESSION | A developer migrates a CSV's rows into the database and re-runs it with no change | ✅     |

### Implementation References

- **Seed format**: `SeedJsonlHeaderSchema`, `parseSeedJsonl` and `SEED_JSONL_THRESHOLD` in `src/domain/models/seed/seed-jsonl.ts`; the `seed/import/` layer is `SEED_IMPORT_LAYER`. The seed loader reads `.jsonl` files and the layer.
- **Identity**: the `source_id` field (`SOURCE_ID_FIELD`, `field-type-mappings.ts`); a source id that does not fit the seed key pattern is turned into a key deterministically, and `source_id` keeps it unchanged.
- **Apply**: in-process, the same code path as `sovrium seed --dir seed/import --mode upsert`.
- **Report**: `importReportSchema`, the `data` section and `written.applied`.
- **Seed capabilities this story relies on**, each covered on its own: a stable attachment storage key and an `@asset:` reference into a folder (`US-CLI-SEEDING-DATA`, `CLI-SEED-047` and `CLI-SEED-048`), unclaimed accounts (`US-CLI-SEEDING-INVITATIONS`, `CLI-SEED-INVITE-006`), and many-to-many links written in `upsert` mode ([Seeding Data](../seeding-data.md)).
- **Fixtures**: the Airtable criteria read the pinned capture of a sandbox base: "Mobile app" (`recBfVWoKurSLD28J`) links Acme and Globex, "Website redesign" (`recXBObf73LRULNAw`) carries `logo.png` and `brief.pdf`, and its one collaborator is `operator@example.com`, named "Fixture Operator". Its Code autonumber numbers Website redesign 1, Mobile app 2 and Data warehouse 3, while the API lists Mobile app first; its clients were created at 2026-10-19T22:23:03Z and its projects at 22:23:05Z.

---

## Coverage Summary

| User Story         | Title                                           | Spec Count        | Status   |
| ------------------ | ----------------------------------------------- | ----------------- | -------- |
| US-CLI-IMPORT-DATA | Bring My Records Across Without Committing Them | 22 + 1 regression | Complete |
