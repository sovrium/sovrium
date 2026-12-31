# `sovrium import` — a Supabase project

> **Feature Area**: CLI — migrate an app out of another tool: a Supabase project's `public` tables and rows, its row-level security policies, its users and its storage buckets
> **Schema**: `src/domain/models/import/import-source.ts` (the `supabase` tool, its fetch source and the `auth` and `buckets` parts), `src/domain/models/import/canonical-base.ts` (`policies`, `buckets` and the account state of `users`), `src/domain/models/import/field-type-mappings.ts` (the Supabase field-type table), `src/domain/models/import/import-report.ts` (the `permissions`, `auth` and `buckets` sections)
> **E2E Specs**: `specs/cli/import/supabase.spec.ts`
> **Decision**: ADR-022 amendment A14; DEC-1049 (the policy translation and the secrets)
> **Siblings**: [fetch](./fetch.md), [tables](./tables.md), [data](./data.md)
> **Status**: `[x]` Complete

---

## Overview

Supabase is where most AI-built apps keep their data: a PostgreSQL database with row-level security, an auth service whose users live in `auth.users`, and an object store whose buckets live in `storage.buckets`. Moving such an app to Sovrium means moving all four, and the security has to arrive at least as closed as it left.

```bash
export SUPABASE_DB_URL='postgresql://postgres.<ref>:<password>@aws-0-eu-west-3.pooler.supabase.com:5432/postgres'
export SUPABASE_URL=https://<ref>.supabase.co
export SUPABASE_SERVICE_ROLE_KEY=eyJ…
sovrium import fetch supabase:$env.SUPABASE_DB_URL
sovrium import .sovrium-imports/supabase-… --config app.yaml --write --apply
```

### The fetch: one read-only transaction, then the Storage API

The database is read the way the Retool Database source reads it: over the connection URL, inside one `REPEATABLE READ READ ONLY` transaction, never `pg_dump`. The URL is read from `SUPABASE_DB_URL` and the manifest records `supabase:$env.SUPABASE_DB_URL`, never the URL (`-001`). Beyond the `information_schema` catalogue of the `public` schema and its rows, the fetch reads five more things, each into its own file under `raw/`:

| What                                        | Read from                                                                                                                                                 | Written to                                             |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Whether each `public` table has RLS enabled | `pg_class.relrowsecurity`                                                                                                                                 | `raw/rls.json`                                         |
| The policies of the `public` tables         | `pg_policies`: `tablename`, `policyname`, `permissive`, `roles`, `cmd`, `qual`, `with_check`                                                              | `raw/policies.json`                                    |
| The users                                   | `auth.users`: `id`, `email`, `phone`, `raw_user_meta_data`, `email_confirmed_at`, `invited_at`, `is_anonymous`, `deleted_at` — never `encrypted_password` | `raw/auth-users.json`                                  |
| The buckets and the objects they hold       | `storage.buckets` (`id`, `name`, `public`, `file_size_limit`, `allowed_mime_types`) and `storage.objects` (`bucket_id`, `name`, `metadata`)               | `raw/storage/buckets.json`, `raw/storage/objects.json` |
| The storage policies, by name only          | `pg_policies` where `schemaname = 'storage'`: they are listed in the report, never translated                                                             | `raw/storage/policies.json`                            |

The `encrypted_password` column is never selected: a password hash has no use in Sovrium, which cannot verify Supabase's hashes, and a snapshot holding one would be a credential dump sitting in a project folder.

Object **bytes** do not live in the database. They are downloaded through the Supabase Storage API, `GET {SUPABASE_URL}/storage/v1/object/{bucket}/{path}`, with the service-role key from `SUPABASE_SERVICE_ROLE_KEY` sent as both the `apikey` header and the bearer token, into `assets/<sha256>.<ext>` (`-002`). The object list comes from `storage.objects` in the same read-only transaction, so the Storage API is asked for nothing but the bytes of objects already listed: every request is a `GET`.

The two names are Supabase's own: the dashboard and every Supabase starter call them `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, so a project's `.env` already holds them. `--token-env` renames the database variable only.

### Secrets

The database URL carries the database password and the service-role key bypasses every policy, so both are treated as the tokens they are: read from the environment, sent only where they are meant to go, and written nowhere — not to the snapshot, the generated config, a seed file, the report, the terminal or an error message (`-003`).

- **Missing storage variables.** A fetch that would download objects without `SUPABASE_URL` or `SUPABASE_SERVICE_ROLE_KEY` is refused naming both variables, before anything is read. With `--skip-attachments`, or `--only` without `buckets`, it needs neither: bucket definitions are still read from the database and each object is recorded as skipped (`-004`).
- **The Storage URL is checked before the key is sent.** `SUPABASE_URL` must be `https`, except on the loopback host; a URL carrying a user name, a password, a path beyond `/` or a query is refused, and the refusal names the variable, never its value (`-005`).

### Tables, rows and relationships

The conversion reads the snapshot offline, like every other source (`-006`, `-007`):

- One Sovrium table per **`public`** table. `auth`, `storage`, `realtime`, `graphql_public`, `supabase_functions`, `extensions`, `pgsodium`, `vault` and every other non-`public` schema are Supabase's own machinery and are never imported as tables.
- Columns are typed through the Supabase field-type table, Retool Database's PostgreSQL rows plus two of Supabase's own: an **enum** column becomes a single-select with the enum's labels as its options, and a column that is a foreign key to **`auth.users(id)`** becomes a `user` field.
- Any other one-column foreign key becomes a relationship, exactly as for Retool Database.
- Rows are seeded under `seed/import/`. A `user` field's value names the imported account by its email, written `@user:<email>`, so the row stays owned by the same person even though the account id changes.

### Row-level security becomes `permissions` and `rowLevelPermissions`, failing closed

Each policy applies to one or all of `SELECT`, `INSERT`, `UPDATE` and `DELETE`, which become Sovrium's `read`, `create`, `update` and `delete`. A policy's expression is `qual` for `SELECT`, `UPDATE` and `DELETE` and `with_check` for `INSERT`; an `UPDATE` policy whose `with_check` differs from its `qual` must map on both.

| Supabase policy                                                                                                                                                                                                                  | Sovrium                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `TO anon` or `TO public`, expression `true`                                                                                                                                                                                      | the operation open to `all`                                                                               |
| `TO authenticated`, expression `true`; or any role, expression `auth.role() = 'authenticated'`                                                                                                                                   | the operation open to `authenticated`                                                                     |
| `TO authenticated` or `TO public`, expression `auth.uid() = <col>`, `<col> = auth.uid()` or `(select auth.uid()) = <col>`, where `<col>` references `auth.users(id)`                                                             | `authenticated`, and a row rule `{ field: <col>, operator: eq, value: $currentUser.id }` on the operation |
| Several permissive policies on one operation, all mapped, under the same role                                                                                                                                                    | their row rules joined with `or`; one with no row rule makes the operation unconditional                  |
| Anything else: another function, a sub-select, a join, a comparison with a literal, a `RESTRICTIVE` policy, an owner column that does not reference `auth.users`, a custom role, policies under different roles on one operation | **unmapped**: the operation is left closed to `admin`, and the report quotes the policy (`-010`)          |

An operation no policy covers is closed to `admin`, which is what Supabase does too: with RLS enabled and no policy, the table answers nobody but the service role. A table with **RLS disabled** was readable and writable by anyone holding the project's public anon key; it is imported **closed** to `admin`, and the report says so, because copying that openness would be a silent decision nobody took (`-011`).

Nothing is ever dropped silently. Every policy file keeps `roles` as a list of role names and the expressions exactly as `pg_policies` deparses them (`(( SELECT auth.uid() AS uid) = owner_id)`, `(auth.role() = 'authenticated'::text)`), and the translation recognises those deparsed forms. An unmapped policy is reported with the table, the policy name, the command, the roles and the expression as Supabase stores it, and the report's advice is the same every time: open the operation deliberately, and for a row only its owner may reach, use the owner-only recipe in the table permissions documentation.

### Users become accounts, without their passwords

Each `auth.users` row with an email becomes an account in `seed/import/users.yaml`, role `member`, named by `raw_user_meta_data.full_name`, then `name`, then the part of the email before `@` (`-012`):

- a user who confirmed their email is an **unclaimed** account: no password and no invitation, nothing sent; they set a password by resetting it;
- a user Supabase invited who never accepted (`invited_at` set, `email_confirmed_at` empty) is a **pending invitation**, whose link `sovrium seed` prints;
- an anonymous user, a user with no email (phone sign-in only) and a deleted user are skipped, and counted by reason.

Supabase stores password hashes Sovrium cannot verify, so **no password is carried over**. The report says so in one sentence and counts the accounts that will need to set one (`-013`). Social sign-ins (`auth.identities`) are not carried either: a person who signed in with GitHub signs in once with the same provider configured in Sovrium, or resets a password.

### Buckets become `buckets:`, objects the local store

Each `storage.buckets` row becomes a `buckets:` entry: its name made a Sovrium bucket name (lower case, hyphens), `public` kept, `file_size_limit` as `maxFileSize`, `allowed_mime_types` as `allowedMimeTypes`. Each object is written under `seed/import/buckets/<bucket>/<path>`, and `--apply` stores it in the instance's own bucket store under the same path (`-014`). Storage policies on `storage.objects` are not translated: a bucket arrives with Sovrium's defaults for its visibility, and the report lists the storage policies it did not translate.

### Choosing what to import

`--only` takes two more parts: `auth` (the accounts) and `buckets` (the bucket definitions and their objects). Permissions have no part of their own: a table is never written without its policies translated, because a table written without them would be a table opened by omission (`-015`). The generated config validates, and a second run on the same snapshot changes no file (`-016`).

### Inspiration

- **Supabase's own migration guides** (from Firebase, Heroku and Render) move the database with `pg_dump` and the auth users with a script, and leave storage to a separate tool; this story does all three from one snapshot.
- **Supabase's RLS performance advice** recommends `(select auth.uid())` over `auth.uid()`, which is why that spelling is recognised as the same owner rule.
- **Firebase-to-Supabase user migration** carries the password hashes because both sides speak the same scheme; Sovrium does not, and the line drawn here is to say so rather than carry an unusable hash.

---

## US-CLI-IMPORT-SUPABASE: Leave Supabase With My Data, My Users, My Files and My Security Rules

**As a** developer whose app was built on Supabase,
**I want to** import its tables, rows, row-level security policies, users and storage buckets with one fetch and one conversion, using the variables my `.env` already holds,
**so that** the app runs on Sovrium with the same data and the same people, every rule I relied on either carried over exactly or reported and closed, and no secret written anywhere.

### Configuration

```bash
sovrium import fetch supabase:$env.SUPABASE_DB_URL                      # database + objects
sovrium import fetch supabase:$env.SUPABASE_DB_URL --skip-attachments   # no object bytes, no storage variables needed
sovrium import .sovrium-imports/supabase-… --config app.yaml --write --apply
sovrium import .sovrium-imports/supabase-… --config app.yaml --only auth --write
```

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                                                                                           | Status |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-IMPORT-SUPABASE-001 | Fetching a Supabase project snapshots its public catalogue, rows, RLS flags, policies, users and buckets, recording the connection only as a variable name          | ✅     |
| CLI-IMPORT-SUPABASE-002 | Each storage object is downloaded with GET requests carrying the service-role key from the environment, into the snapshot's assets                                  | ✅     |
| CLI-IMPORT-SUPABASE-003 | Neither the database URL nor the service-role key appears in the snapshot, the written files, the report or the output                                              | ✅     |
| CLI-IMPORT-SUPABASE-004 | Downloading objects without SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is refused naming both, and skipping attachments fetches the buckets without them             | ✅     |
| CLI-IMPORT-SUPABASE-005 | A SUPABASE_URL over plain http off the loopback host, or carrying credentials or a query, is refused without its value being repeated                               | ✅     |
| CLI-IMPORT-SUPABASE-006 | The public tables become tables, an enum a single-select, a key to auth.users a user field and any other foreign key a relationship; no Supabase schema is imported | ✅     |
| CLI-IMPORT-SUPABASE-007 | The rows are seeded with each user field naming the imported account by email                                                                                       | ✅     |
| CLI-IMPORT-SUPABASE-008 | An owner policy in any of its three spellings becomes an authenticated gate and a row rule on the owner column equal to the signed-in person                        | ✅     |
| CLI-IMPORT-SUPABASE-009 | A policy that is true for anon opens the operation to everyone, and one for authenticated users opens it to signed-in users                                         | ✅     |
| CLI-IMPORT-SUPABASE-010 | A policy with any other expression is reported unmapped and quoted, and its operation is left closed to admins                                                      | ✅     |
| CLI-IMPORT-SUPABASE-011 | A table with RLS disabled, or with RLS enabled and no policy, is imported closed to admins and the report says why                                                  | ✅     |
| CLI-IMPORT-SUPABASE-012 | Users become member accounts, confirmed ones unclaimed and invited ones pending invitations, and anonymous, phone-only and deleted users are skipped and counted    | ✅     |
| CLI-IMPORT-SUPABASE-013 | The report says no password was carried over and counts the accounts that must set one                                                                              | ✅     |
| CLI-IMPORT-SUPABASE-014 | Buckets become bucket entries keeping their visibility, size limit and types, and applying stores their objects under the same paths                                | ✅     |
| CLI-IMPORT-SUPABASE-015 | Importing only auth writes the accounts and no table, and importing only tables writes the tables with their permissions and no account                             | ✅     |
| CLI-IMPORT-SUPABASE-016 | The written config validates, and a second run on the same snapshot changes no file                                                                                 | ✅     |

### Regression Tests

| Spec ID                        | Workflow                                                                                                           | Status |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-IMPORT-SUPABASE-REGRESSION | A developer fetches a Supabase project, converts it, and gets tables, permissions, accounts and buckets, no secret | ✅     |

### Implementation References

- **Tool and source**: `supabase` in `IMPORT_SOURCE_TOOLS`; fetch scheme `supabase`, `tokenEnv: SUPABASE_DB_URL`, URI `supabase:$env.SUPABASE_DB_URL`, companion variables `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`; `exportKind: postgres`, like Retool Database.
- **Fetcher**: a sibling of `src/infrastructure/egress/import/retool-database.ts`, sharing its read-only transaction, plus a Storage download with `withFetchTimeout`, refusing a non-`https` non-loopback `SUPABASE_URL`.
- **Adapter**: a sibling of `retool-database-adapter-service.ts` producing a `CanonicalBase` with `policies`, `rls` and `buckets`; the policy translation is a pure domain function with its own unit tests over every row of the table above.
- **Model**: `CanonicalBaseSchema` carries optional `policies`, `rlsDisabled` and `buckets`, and each `users` entry an optional `state` (`unclaimed` or `invited`); the report carries `permissions`, `auth` and `buckets` sections.
- **Specs** run against a scratch PostgreSQL database shaped like a Supabase project (an `auth` schema with `users`, `auth.uid()` and `auth.role()`; a `storage` schema with `buckets` and `objects`; `public` tables with RLS policies) and a loopback stand-in for the Storage API, both in `specs/cli/import/_supabase-project.ts`. Never a real Supabase project.

---

## Coverage Summary

| User Story             | Title                                                                 | Spec Count        | Status   |
| ---------------------- | --------------------------------------------------------------------- | ----------------- | -------- |
| US-CLI-IMPORT-SUPABASE | Leave Supabase With My Data, My Users, My Files and My Security Rules | 16 + 1 regression | Complete |
