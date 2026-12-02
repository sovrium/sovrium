# Migrate from Supabase to Sovrium

> Move a Supabase project to a self-hosted Sovrium app with `sovrium import`: its tables and rows, its row-level security, its users and its storage buckets, then point your own front-end at the new app with a generated typed client.

`sovrium import` reads a Supabase project once, read-only: its `public` tables, row-level security, users and storage buckets. `sovrium client` then writes the typed file your front-end calls the new app with.

## Before you start

You need an app to import into. Add email and password sign-in, so your users can become accounts:

```yaml
name: notes
version: 1.0.0
auth:
  strategies:
    - type: emailAndPassword
```

From the Supabase dashboard, copy three values. A Supabase project's `.env` often holds the last two:

- `SUPABASE_DB_URL`: the connection string from the project's **Connect** panel, password included.
- `SUPABASE_URL`: the project URL, `https://<ref>.supabase.co`.
- `SUPABASE_SERVICE_ROLE_KEY`: from the project's API settings. Used only to download files.

None of them is ever written to the snapshot, the config, the report or the terminal.

## 1. Fetch a snapshot

```bash
export SUPABASE_DB_URL='postgresql://postgres.<ref>:<password>@<pooler host>:5432/postgres'
export SUPABASE_URL=https://<ref>.supabase.co
export SUPABASE_SERVICE_ROLE_KEY=…
sovrium import fetch 'supabase:$env.SUPABASE_DB_URL'
```

Keep the single quotes: the source names the variable, never the URL. The fetch runs in one read-only transaction and downloads files with `GET` requests. The snapshot lands in a `.sovrium-imports/supabase-…` folder.

It reads the `public` tables and rows, each table's row-level security and policies, the users (never their password hashes), and the buckets with their objects.

:::details When the fetch refuses, or to skip the files

- **A source holding the URL itself** is refused. Name the variable, as above.
- **`SUPABASE_URL` must be `https`**, except for a local project on the loopback host. A URL with a user name, password, path or query is refused.
- **`--skip-attachments`** reads the buckets without their files. The two storage variables are then not needed.

:::

## 2. Preview the migration

```bash
sovrium import .sovrium-imports/supabase-… --config app.yaml
```

A dry run is the default: it prints the report and writes nothing.

## 3. Read the report

An abridged report for two tables, a few dozen users and one bucket:

```text
Tables (2):
  + notes (5 fields, from notes)
  + projects (4 fields, from projects)

Records (2 seed files):
  seed/import/notes.yaml: 120 records, keyed by source id
  seed/import/projects.yaml: 8 records, keyed by source id

Access rules (2 tables, from row-level security):
  notes: read authenticated (own rows, owner_id), create authenticated (own rows, owner_id), update authenticated (own rows, owner_id), delete admin only
    not translated: "Team leads can delete" (DELETE) — The expression is outside the translation table, so what it governs is closed to admin. …
  projects: read admin only, create admin only, update admin only, delete admin only — row-level security was off: closed

Accounts (42 accounts, 3 pending invitations):
  No password was carried over: the source's password hashes cannot be verified here, so each of the 42 accounts sets a password by resetting it, and each invited person by accepting the invitation.
  left out: 5 anonymous users

Buckets (1):
  + avatars (public, from avatars): 37 files
  storage policy not translated: Avatar images are publicly accessible
```

### Tables and rows

Each `public` table becomes a Sovrium table, with its rows as seed records.

- A column takes the matching type; one with no match is kept as text.
- An enum column becomes a single select with the enum's labels.
- A column that references `auth.users` becomes a `user` field, matched by email.
- Any other one-column foreign key becomes a relationship.

The full type mapping is in [Migrating From Baserow, Retool Database, Supabase, Webflow CMS and Zite](/en/docs/cli-import-databases).

### Row-level security

Each policy becomes the table's `permissions` and `rowLevelPermissions`. `SELECT`, `INSERT`, `UPDATE` and `DELETE` become `read`, `create`, `update` and `delete`.

| Policy in Supabase                                                                   | In Sovrium                                                             |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| `true`, for `anon` or `public`                                                       | the operation open to `all`                                            |
| `true` for `authenticated`, or `auth.role() = 'authenticated'`                       | the operation open to `authenticated`                                  |
| `auth.uid() = owner_id`, `owner_id = auth.uid()` or `(select auth.uid()) = owner_id` | `authenticated`, with a row rule `owner_id` equal to `$currentUser.id` |
| several such policies on one operation, under the same role                          | their row rules joined with `or`                                       |
| anything else                                                                        | not translated: the operation is closed to `admin`                     |

Nothing is opened by omission. To open an operation, edit its `permissions`. For owner-only access, use the recipe in [Table Permissions](/en/docs/table-permissions).

:::details What closes an operation to `admin`

- **"Anything else"**: another function, a sub-select or join, a literal comparison, a restrictive policy, an owner column that does not reference `auth.users`, a custom role, or policies under different roles on one operation. Each is quoted in the report.
- **An operation no policy covers.**
- **A table with row-level security off**: every operation.

:::

### Users

Each user with an email becomes a `member` account, named from their metadata or the start of their email.

- A confirmed user gets an account with no password and no invitation. Nothing is sent.
- An invited user who never accepted becomes a pending invitation. `sovrium seed` prints its link.
- Anonymous, phone-only and deleted users are left out and counted.

**No password comes across.** Each person sets a new one by resetting it or accepting their invitation. Tell your users before the switch.

### Buckets and files

Each bucket becomes a `buckets:` entry with its visibility, `maxFileSize` and `allowedMimeTypes`. Its name is lowered to letters, digits and hyphens. Files go under `seed/import/buckets/<bucket>/`, at their Supabase path.

Storage policies are listed, not translated. Each bucket gets Sovrium's defaults for its visibility; see [Bucket Permissions](/en/docs/buckets-permissions).

## 4. Write and seed

```bash
sovrium import .sovrium-imports/supabase-… --config app.yaml --write --apply
sovrium start app.yaml
```

`--write` adds the tables, access rules and buckets to `app.yaml`, and the rows, accounts and files to the gitignored `seed/import/`. `--apply` seeds them. Running it again changes nothing. Check `/_admin/records`, then sign in as a test account.

To import one part on its own, use `--only`. Access rules always come with their tables.

```bash
sovrium import .sovrium-imports/supabase-… --config app.yaml --only auth --write
sovrium import .sovrium-imports/supabase-… --config app.yaml --only buckets --write
```

## 5. Point your front-end at the app

Generate a typed client in your front-end project:

```bash
sovrium client app.yaml --output src/lib/sovrium-client.ts
```

It needs no package. Replace your Supabase calls with it:

```ts
import { createClient } from './lib/sovrium-client'

const sovrium = createClient({ url: 'https://notes.example.com' })

await sovrium.auth.signIn({ email, password })

const { data, error } = await sovrium.from('notes').list({ sort: 'created_at:desc', limit: 20 })
```

Every call answers `{ data, error }` and never throws on a refused request. Run `sovrium client --check` in CI to catch a client behind the config. See [Call the API from Your Own Front-End](/en/docs/cli-client).

:::details What the client refuses, and what a refusal looks like

- **An API key in the browser.** `createClient` refuses one wherever `window` exists; the browser signs in with a session cookie. Keep API keys for scripts and server code.
- **A record the person may not read** answers `404`, like one that does not exist.

:::

## 6. Allow your front-end's origin

When the front-end runs on another origin, name it on the Sovrium server:

```bash
SOVRIUM_CORS_ORIGINS=https://notes.example.com,http://localhost:5173
```

The variable is read at start. See [Environment Variables: Hosting Under a Supervisor](/en/docs/env-vars-hosting) and [Security Hardening](/en/docs/security-hardening).

:::details When the start stops on `SOVRIUM_CORS_ORIGINS`

Origins are exact. A wildcard, `*` or a path stops the start, naming the entry.

:::

## 7. Switch over

1. Tell your users they will set a new password, and when.
2. Stop writes to the Supabase project.
3. Fetch a fresh snapshot and import it with `--write --apply`. Rows merge on their source id.
4. Deploy the app with `SOVRIUM_CORS_ORIGINS` if needed, then the front-end with its new client.

[Security Model](/en/docs/security-model) states who can reach what, and why a refused read answers `404`.

## What does not come across

- **Storage policies**: set each bucket's access in the config.
- **Policies outside the translation table**: rewrite each as `permissions` and a row rule.
- **Password hashes**: each person sets a new password.
- **Social sign-ins**: configure the same provider in Sovrium, or have the person reset a password.
- **Anonymous, phone-only and deleted users**: left out and counted.
- **Database functions, triggers and views**: rebuild them as formula fields, rollups or automations.
- **Edge functions**: rebuild each as an automation, often with a webhook trigger.
- **Realtime channels and Supabase's other schemas** (`auth`, `storage`, `realtime`): not imported as tables.
