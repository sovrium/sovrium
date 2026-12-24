# Reading a Supabase Import Report

> What `sovrium import` makes of a Supabase project's tables, rows, users and storage buckets, read from the report it prints before anything is written.

Use when the person asks: "what will the Supabase import do to my users", "why did my users lose their passwords", "where did my storage files go", "what does this import report mean".

## Operation

No operation ships for this yet: run the dry run of **Migrate from Supabase to Sovrium**.

```bash
sovrium import .sovrium-imports/supabase-… --config app.yaml
```

An abridged report for two tables, a few dozen users and one bucket:

```text
Tables (2):
  + notes (5 fields, from notes)
  + projects (4 fields, from projects)
Access rules (2 tables, from row-level security):
  notes: read authenticated (own rows, owner_id), create authenticated (own rows, owner_id), update authenticated (own rows, owner_id), delete admin only
  projects: read admin only, create admin only, update admin only, delete admin only — row-level security was off: closed
Accounts (42 accounts, 3 pending invitations):
  No password was carried over: the source's password hashes cannot be verified here, so each of the 42 accounts sets a password by resetting it, and each invited person by accepting the invitation.
  left out: 5 anonymous users
Buckets (1):
  + avatars (public, from avatars): 37 files
  storage policy not translated: Avatar images are publicly accessible
```

## Access rules

Each policy becomes the table's `permissions` and `rowLevelPermissions`; `SELECT`, `INSERT`, `UPDATE` and `DELETE` become `read`, `create`, `update` and `delete`. **Migrating From Supabase** has the translation table.

- `true` for `anon` or `public` opens the operation to `all`; `true` for `authenticated` (or `auth.role() = 'authenticated'`) to `authenticated`.
- `auth.uid() = owner_id` (either order, or `(select auth.uid())`) becomes `authenticated` with a row rule `owner_id` equal to `$currentUser.id`. Several such policies on one operation, under the same role, join their row rules with `or`.
- Anything else closes the operation to `admin` and is quoted: another function, a sub-select or join, a literal comparison, a restrictive policy, an owner column that does not reference `auth.users`, a custom role, or policies under different roles on one operation.
- An operation no policy covers, and every operation of a table with row-level security off, is closed to `admin`.
- Nothing is opened by omission. To open an operation, edit its `permissions`; for owner-only access, use the recipe in **Table Permissions**.

## Tables and rows

Each `public` table becomes a Sovrium table, with its rows as seed records, keyed by source id.

- A column takes the matching type; one with no match is kept as text.
- An enum column becomes a single select with the enum's labels.
- A column that references `auth.users` becomes a `user` field, matched by email.
- Any other one-column foreign key becomes a relationship.

**Migrating From Supabase** has the full type mapping.

## Users

Each user with an email becomes a `member` account, named from their metadata or the start of their email.

- A confirmed user gets an account with no password and no invitation. Nothing is sent.
- An invited user who never accepted becomes a pending invitation. `sovrium seed` prints its link.
- Anonymous, phone-only and deleted users are left out and counted.
- **No password comes across.** Each person sets a new one by resetting it or accepting their invitation. Tell your users before the switch.

## Buckets and files

- Each bucket becomes a `buckets:` entry with its visibility, `maxFileSize` and `allowedMimeTypes`. Its name is lowered to letters, digits and hyphens.
- Files go under `seed/import/buckets/<bucket>/`, at their Supabase path.
- Storage policies are listed, not translated. Each bucket gets Sovrium's defaults for its visibility; set its access in the config (**Bucket Permissions**).

## Prove it live

After `--write --apply`, `/_admin/records` shows the rows and the accounts the report counted.
