# Migrate from Supabase to Sovrium

> Move a Supabase project to a self-hosted Sovrium app with `sovrium import`: its tables and rows, its row-level security, its users and its storage buckets, then point your own front-end at the new app with a generated typed client.

Use when the person asks: "move my Supabase project here", "import my Supabase tables and users", "self-host my backend instead of Supabase".

## Operation

No operation ships for this yet: run `sovrium import` as below. It reads a Supabase project once, read-only: its `public` tables and rows, each table's row-level security and policies, the users (never their password hashes), and the buckets with their objects.

## Before you start

You need an app to import into. Add email and password sign-in, so your users can become accounts:

```yaml
name: notes
auth:
  strategies:
    - type: emailAndPassword
```

From the Supabase dashboard, copy three values. A Supabase project's `.env` often holds the last two:

- `SUPABASE_DB_URL`: the connection string from the project's **Connect** panel, password included.
- `SUPABASE_URL`: the project URL, `https://<ref>.supabase.co`.
- `SUPABASE_SERVICE_ROLE_KEY`: from the project's API settings. Used only to download files.

None of them is ever written to the snapshot, the config, the report or the terminal.

## 1. Fetch, then preview

```bash
export SUPABASE_DB_URL='postgresql://postgres.<ref>:<password>@<pooler host>:5432/postgres'
export SUPABASE_URL=https://<ref>.supabase.co
export SUPABASE_SERVICE_ROLE_KEY=…
sovrium import fetch 'supabase:$env.SUPABASE_DB_URL'
sovrium import .sovrium-imports/supabase-… --config app.yaml
```

Keep the single quotes: the source names the variable, never the URL. The fetch runs in one read-only transaction and downloads files with `GET` requests; the snapshot lands in a `.sovrium-imports/supabase-…` folder. The second line is a dry run: it prints the report and writes nothing. **Reading a Supabase Import Report** explains each part.

## 2. Write and seed

```bash
sovrium import .sovrium-imports/supabase-… --config app.yaml --write --apply
sovrium import .sovrium-imports/supabase-… --config app.yaml --only auth --write
```

`--write` adds each table, with its access rules, in a file under `config/tables/`, each bucket in one under `config/buckets/`, and the rows, accounts and files to the gitignored `seed/import/`. `--apply` seeds them. Running it again changes nothing. `--only auth` or `--only buckets` imports one part on its own; access rules always come with their tables.

## 3. Switch over

1. Point your front-end at the app: **Point a Supabase Front-End at Sovrium**.
2. Tell your users they will set a new password, and when.
3. Stop writes to the Supabase project.
4. Fetch a fresh snapshot and import it with `--write --apply`. Rows merge on their source id.
5. Deploy the app with `SOVRIUM_CORS_ORIGINS` if needed, then the front-end with its new client.

## Constraints

- A source holding the URL itself is refused. Name the variable, as above.
- `SUPABASE_URL` must be `https`, except for a local project on the loopback host. A URL with a user name, password, path or query is refused.
- `--skip-attachments` reads the buckets without their files. The two storage variables are then not needed.
- Password hashes do not come across: each person sets a new password. Social sign-ins: configure the same provider in Sovrium, or have the person reset a password.
- Database functions, triggers and views: rebuild them as formula fields, rollups or automations. Edge functions: rebuild each as an automation, often with a webhook trigger.
- Realtime channels and Supabase's other schemas (`auth`, `storage`, `realtime`) are not imported as tables.

## Prove it live

Run `sovrium start app.yaml`, check `/_admin/records`, then sign in as a test account.
