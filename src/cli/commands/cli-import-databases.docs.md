# Migrating From Supabase

> Bring a Supabase project across: its `public` tables and rows, row-level security as permissions, its users and its storage buckets.

Use when the person asks: "move my Supabase app to Sovrium", "keep my row-level security rules", "bring my Supabase users and files across".

## Operation

```bash
export SUPABASE_DB_URL='postgresql://postgres.<ref>:<password>@<pooler host>:5432/postgres'
export SUPABASE_URL=https://<ref>.supabase.co
export SUPABASE_SERVICE_ROLE_KEY=…
sovrium import fetch 'supabase:$env.SUPABASE_DB_URL'
sovrium import .sovrium-imports/supabase-… --config app.yaml --write --apply
```

The variables use the names a Supabase `.env` already has, and are never written anywhere. `--only auth` and `--only buckets` import one part alone.

- The database is read as a Retool Database is (see [Migrating From Baserow and Retool Database](/en/docs/cli-import-baserow-retool)). Password hashes are never read, and Supabase's own schemas are never imported as tables.
- Files are downloaded through the Storage API with the service-role key. `--skip-attachments` skips them, and the two storage variables are then not needed.
- Types follow the Retool table. An enum becomes a single select, and a column referencing `auth.users` becomes a `user` field that keeps its owner.

## Row-level security

Policies become `permissions` and `rowLevelPermissions`. `SELECT`, `INSERT`, `UPDATE` and `DELETE` become `read`, `create`, `update` and `delete`.

| Policy in Supabase                                                                            | In Sovrium                                                                           |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `true`, for `anon` or `public`                                                                | the operation open to `all`                                                          |
| `true` for `authenticated`, or `auth.role() = 'authenticated'`                                | the operation open to `authenticated`                                                |
| `auth.uid() = owner_id`, `owner_id = auth.uid()` or `(select auth.uid()) = owner_id`          | `authenticated`, with a row rule `owner_id` equal to `$currentUser.id`               |
| anything else: another function, a sub-select, a literal, a restrictive policy, a custom role | not translated: the operation is closed to `admin`, and the report quotes the policy |

An operation no policy covers is closed to `admin`, and so is every operation of a table with row-level security off. Open those deliberately, with the row rules of [Table Permissions](/en/docs/table-permissions).

## Users and buckets

- Users become `member` accounts. Confirmed users are seeded with no password; invited users who never accepted become pending invitations. No password comes across, so each person resets theirs or accepts their invitation.
- Buckets keep their visibility, size limit and accepted types. Their files go under `seed/import/buckets/<bucket>/`, and `--apply` stores them.

## Constraints

- Anonymous users, users with no email and deleted users are left out and counted.
- Storage policies are listed in the report, not translated.
- `SUPABASE_URL` must be `https` (plain `http` for a loopback host only), with no user name, password, path or query.

## Prove it live

The report quotes each untranslated policy; after `--apply`, a member signed in sees only the rows their `owner_id` rule allows.
