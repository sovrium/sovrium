# A Seed Record Names Its Author

> **Feature Area**: CLI - `sovrium seed` writing a record's own author (`created_by: '@user:<email>'`)
> **Parent story**: [US-CLI-SEEDING-DATA](../seeding-data.md)
> **Source**: `src/cli/commands/seed/write.ts`, `src/application/use-cases/seed/seed-checks.ts`, `src/domain/models/seed/references.ts`
> **E2E Specs**: `specs/cli/seeding-data/record-authors.spec.ts`
> **Decision**: DEC-1370

---

## Overview

A seed writes every row as one actor, the system or the account `--as` names, unless the record names its own author with `created_by: '@user:camille@example.test'`. A data set whose pages or row rules key on the author (an "Apps I own" list filtered on `created_by`, a row rule letting a member edit her own rows) needs it. The seed is an operator road (the command line, the operator's own files, the database the server will open) that can name any account as the writer of a whole run with `--as`; naming the author per row grants nothing more, and nothing reaches it over HTTP. The API and automation write roads take their author from the session that writes.

---

## US-CLI-SEEDING-DATA-RECORD-AUTHORS: A Seed Record Names Its Author

**As a** template author seeding data owned by several accounts,
**I want to** say who created each record in the seed file,
**so that** pages and row rules that key on the author show each account its own rows from the first run.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                             | Status |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-SEED-AUTHORS-001        | `created_by: '@user:<email>'` writes that account as the row's `created-by` and `updated-by` on insert, and a row naming no author keeps the system, on SQLite and PostgreSQL                         | ✅     |
| CLI-SEED-AUTHORS-002        | A record that names its author keeps it under `--as`, while the rows naming none take the `--as` account                                                                                              | ✅     |
| CLI-SEED-AUTHORS-003        | An author naming no account exits 1, naming the file, the record, the field and the email, and writes nothing                                                                                         | ✅     |
| CLI-SEED-AUTHORS-004        | Any other author value (a plain value in a `created-by` field, any value in an `updated-by` or `deleted-by` field) is skipped with a warning naming the file, the record and the field; the exit is 0 | ✅     |
| CLI-SEED-AUTHORS-005        | An upsert replay that matches an existing row leaves its author unchanged and warns about nothing, as a `created_at` is never rewritten                                                               | ✅     |
| CLI-SEED-AUTHORS-REGRESSION | A studio seeds apps owned by two members, under `--as`, and replays them unchanged                                                                                                                    | ✅     |

### What is honoured, and what is skipped

- **Honoured, on insert**: a `@user:<email>` value in a field of type `created-by`, whatever the field is called. It is resolved as a `user` field's is (case-insensitively, against the accounts that exist or that `seed/users.yaml` creates). The table's `updated-by` fields take the same account, since a row's first writer is its creator.
- **Never rewritten**: when `--mode upsert` matches an existing row, the author in the file is not written, exactly like `created_at`. A replay prints no warning for it.
- **Refused**: an `@user:` email naming no account stops the run before any row is written (`-003`), as for every `@user:` value.
- **Skipped, with a warning**: any other author value. The row is written with its engine author and the run says, per field, what it skipped and where (`-004`).

### Implementation References

- **Write path**: `src/cli/commands/seed/write.ts` (`createOne`, `upsertAll`)
- **Account references**: `src/application/use-cases/seed/seed-checks.ts` (`collectAccountReferences`, `checkAccountReferences`), `src/domain/models/seed/references.ts`
- **Authorship fields**: `src/domain/models/app/tables/authorship-fields.ts`
- **Parent story**: [`seeding-data.md`](../seeding-data.md) (`CLI-SEED-037`, `--as` for a whole run)
