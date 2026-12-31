# Migrating From Baserow and Retool Database

> Bring a Baserow workspace export or database, or a Retool Database, across as typed tables, links and seed files.

Use when the person asks: "import my Baserow workspace", "move our Retool Database tables", "why are my Baserow formulas empty?".

## Operation

```bash
sovrium import ./workspace-export.zip --config app.yaml --write      # a Baserow workspace export
sovrium import fetch baserow:https://api.baserow.io#<database id>    # one Baserow database, via the API
export RETOOL_DB_URL='postgresql://…'
sovrium import fetch 'retool-db:$env.RETOOL_DB_URL'
```

## Baserow

Export the workspace (workspace menu, _Export data_) and convert the ZIP. It carries tables, views, rows, files and automations, for Baserow Cloud and self-hosted alike. To read one database through the API instead, create a **database token** in Baserow's settings and put it in `BASEROW_TOKEN`: computed values then come back filled, but views, automations and collaborators' emails do not.

- Fields map through Baserow's row of the mapping table: a link becomes a `relationship`, a file field `multiple-attachments`, a collaborator `user`. Lookups, rollups and counts become the same kind of Sovrium field when their link was imported.
- Grid views become table views with their visible fields and sorts. Other views are reported.
- Workflows become disabled automations: see [Migrating Automations](/en/docs/cli-import-automations).

## Constraints on Baserow

- Formulas are not translated. The export leaves computed cells empty, so each becomes a field of its result type, with a TODO quoting it.
- Two tables computing from each other: one keeps its values instead, and the report says which.
- Password fields are never read.
- Members, roles, webhooks, dashboards and builder pages are not imported.
- A self-hosted URL must be `https` (plain `http` for a loopback host only), with no user name, password or query.

## Retool Database

Put the connection URL Retool shows its admins in the environment, never on the command line. The snapshot records the variable's name, never the URL. `fetch` reads inside one read-only transaction, rolled back at the end, 1,000 rows at a time.

- Types map through the Retool Database table (`integer`, `numeric`, `boolean`, `date`, `timestamp with time zone`, `jsonb`, arrays…); others become text.
- A one-column primary key becomes `source_id`. A one-column foreign key becomes a `relationship`, and a one-column `UNIQUE` stays `unique`. A table with no primary key is keyed by row position.
- Refused: a URI holding a URL instead of `$env.NAME`, without repeating it.
- Retool workflows convert from their **Export to JSON** file: see [Migrating Automations](/en/docs/cli-import-automations).

## Prove it live

The report lists each table and its links; a Baserow formula field appears under TODO with its expression.
