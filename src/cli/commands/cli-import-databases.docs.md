# Migrating From Baserow, Retool Database, Supabase, Webflow CMS and Zite

> Bring a Baserow workspace or database, a Retool Database, a Supabase project, a Webflow site's CMS collections or a Zite database across, typed from the source's own schema.

Each source follows the two stages of [Migrating From Another Tool](/en/docs/cli-import). Every table source is summarised on [Migrating Tables and Records](/en/docs/cli-import-tables).

## Baserow

Export the workspace (workspace menu, _Export data_) and convert the ZIP. It carries tables, views, rows, files and automations, for Baserow Cloud and self-hosted alike.

```bash
sovrium import ./workspace-export.zip --config app.yaml --write
```

- **Fields** map through Baserow's row of the mapping table: a link becomes a `relationship`, a file field `multiple-attachments`, a collaborator `user`. Lookups, rollups and counts become the same kind of Sovrium field when their link was imported.
- **Grid views** become table views with their visible fields and sorts.
- **Workflows** become disabled automations, described in [Migrating Automations](/en/docs/cli-import-automations).

To read one database through the API instead, create a **database token** in Baserow's settings. Computed values then come back filled, but views, automations and collaborator emails do not.

```bash
sovrium import fetch baserow:https://api.baserow.io#<database id>
```

:::details What Baserow keeps to itself

- **Formulas are not translated.** The export leaves computed cells empty, so each becomes a field of its result type, with a TODO quoting it.
- **Two tables computing from each other**: one keeps its values instead, and the report says which.
- **Password fields** are never read. **Other views** are reported.
- **Members, roles, webhooks, dashboards and builder pages** are in no export.
- **A self-hosted URL** must be `https` (plain `http` for a loopback host only), with no user name, password or query.

:::

## Retool Database

Put the connection URL Retool shows its admins in the environment, never on the command line:

```bash
export RETOOL_DB_URL='postgresql://…'
sovrium import fetch 'retool-db:$env.RETOOL_DB_URL'
```

The snapshot records the variable's name, never the URL. `fetch` reads inside one read-only transaction, rolled back at the end, 1,000 rows at a time.

- **Types** map through the Retool Database table (`integer`, `numeric`, `boolean`, `date`, `timestamp with time zone`, `jsonb`, arrays…); others become text.
- **A one-column primary key** becomes `source_id`. A one-column foreign key becomes a `relationship`, and a one-column `UNIQUE` stays `unique`. A table with no primary key is keyed by row position.

A URI holding a URL instead of `$env.NAME` is refused without repeating it. Retool workflows convert from their **Export to JSON** file: see [Migrating Automations](/en/docs/cli-import-automations).

## Supabase

A Supabase project brings its `public` tables and rows, row-level security policies, users and storage buckets. The variables use the names a Supabase `.env` already has, and are never written anywhere.

```bash
export SUPABASE_DB_URL='postgresql://postgres.<ref>:<password>@<pooler host>:5432/postgres'
export SUPABASE_URL=https://<ref>.supabase.co
export SUPABASE_SERVICE_ROLE_KEY=…
sovrium import fetch 'supabase:$env.SUPABASE_DB_URL'
sovrium import .sovrium-imports/supabase-… --config app.yaml --write --apply
```

- **The database** is read as a Retool Database is. Password hashes are never read, and Supabase's own schemas are never imported as tables.
- **Files** are downloaded through the Storage API with the service-role key. `--skip-attachments` skips them, and the two storage variables are then not needed.
- **Types** follow the Retool table. An enum becomes a single select, and a column referencing `auth.users` becomes a `user` field that keeps its owner.

**Row-level security** becomes `permissions` and `rowLevelPermissions`:

| Policy in Supabase                                                                            | In Sovrium                                                                           |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `true`, for `anon` or `public`                                                                | the operation open to `all`                                                          |
| `true` for `authenticated`, or `auth.role() = 'authenticated'`                                | the operation open to `authenticated`                                                |
| `auth.uid() = owner_id`, `owner_id = auth.uid()` or `(select auth.uid()) = owner_id`          | `authenticated`, with a row rule `owner_id` equal to `$currentUser.id`               |
| anything else: another function, a sub-select, a literal, a restrictive policy, a custom role | not translated: the operation is closed to `admin`, and the report quotes the policy |

`SELECT`, `INSERT`, `UPDATE` and `DELETE` become `read`, `create`, `update` and `delete`. An operation no policy covers is closed to `admin`, and so is every operation of a table with row-level security off. Open those deliberately, using the row rules in [Table Permissions](/en/docs/table-permissions).

**Users** become `member` accounts. Confirmed users are seeded with no password; invited users who never accepted become pending invitations. No password comes across, so each person resets theirs or accepts their invitation.

**Buckets** keep their visibility, size limit and accepted types. Their files go under `seed/import/buckets/<bucket>/`, and `--apply` stores them. `--only auth` and `--only buckets` import one part alone.

:::details What Supabase keeps to itself

- **Anonymous users, users with no email and deleted users** are left out and counted.
- **Storage policies** are listed in the report, not translated.
- **`SUPABASE_URL`** must be `https` (plain `http` for a loopback host only), with no user name, password, path or query.

:::

## Webflow CMS

`webflow:<siteId>` reads every CMS collection through the Data API v2. Create a site token with `cms:read` in the site's settings. The same fetch reads forms and form webhooks when the token allows: see [Migrating Forms](/en/docs/cli-import-forms) and [Migrating Automations](/en/docs/cli-import-automations).

```bash
export WEBFLOW_TOKEN=…
sovrium import fetch webflow:580e63e98c9a982ac9b8b741
sovrium import .sovrium-imports/webflow-… --config app.yaml --write
```

Each collection becomes a table with every item of the primary locale, drafts and archived items included. The fetch sends one `GET` a second at most and waits out a `429`.

- **Reference and Multi-reference** fields become `relationship` fields. **Option** fields become single selects.
- **Image, Multi-image and File** fields become attachments, downloaded during the fetch.
- **Color** fields hold `#rrggbb`.

A Webflow site export ZIP holds pages and forms, not collections: see [Migrating Pages](/en/docs/cli-import-pages).

:::details What Webflow keeps to itself

- **A reference to a collection not imported** is kept as text.
- **A colour written another way** is converted, and a transparency dropped. The report names each value changed.
- **A User field** names a site member with no account here, so it is kept as text.
- **Offline**, a collection's CSV export (with `Item ID` and `Collection ID` columns) is read without the API. Columns are typed from their values and references kept as text.

:::

## Zite

`zite:<databaseId>` reads one database with an API key from Zite's developer settings. Zite keys are full-access, but the fetch only reads tables, fields and records, 2,000 at a time.

```bash
export ZITE_TOKEN=…
sovrium import fetch zite:db_northwind_ops
```

- **Linked records** become `relationship` fields, and **lookups** read through them.
- **Attachments** are downloaded during the fetch.

:::details What Zite keeps to itself

- **Formulas** keep their last values, with a TODO quoting each expression.
- **A type with no counterpart**, such as the system **source** field, becomes long text.
- **A file Zite does not let the fetch download** is counted as skipped; the record keeps its name.
- **Workflows** are code in the app's repository, so they are not importable.

:::
