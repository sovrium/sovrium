# Migrating From Notion

> Fetch a Notion database read-only, then convert it offline into typed tables, relations, formulas and seed files, with a report of what is left out.

Use when the person asks: "import my Notion database", "bring my Notion CRM across with its relations", "why are some people missing after the import?".

## Operation

```bash
export NOTION_TOKEN=ntn_…
sovrium import fetch notion:7d1e2f3a4b5c4d6e8f90a1b2c3d4e5f6
sovrium import .sovrium-imports/notion-… --config app.yaml --write --apply
```

`notion:<databaseId>` takes the 32-character id from the database's link (`notion.so/…/<databaseId>?v=…`). Use an internal connection's secret or a personal access token, and share the database with the connection first. Emails are shared only when the connection may read user information including email. Notion pages, rather than databases: [Migrating Pages](/en/docs/cli-import-pages).

## What maps

- One table per data source, with the data sources its relations point at fetched too. Properties keep their declared types.
- Every row is read, paging past the 10,000 rows Notion's API returns per query, and relations of more than 25 links in full.
- Files Notion hosts are downloaded during the fetch, since their links expire after an hour.
- Relations become `relationship` fields; people become `user` fields and `unclaimed` accounts.
- Select, multi-select and status keep options and colours. A unique id becomes an `autonumber` without its prefix. A date keeps a range's start, and becomes a `datetime` when it holds a time.
- Formulas are translated from `prop("Name")` syntax when everything has a counterpart, including `year()`, `month()` and `date()` on a date without time. Rollups keep their aggregation when Sovrium has it.
- Rich text keeps its plain text. Created and edited times and authors become system fields.
- The fetch uses API version `2025-09-03`, sends `GET` and the read-only `POST …/query`, and waits out rate limits as `Retry-After` asks.

## Constraints

- A data source the connection cannot see is left out; links to it are kept as text.
- A person whose email Notion did not share is left out.
- A file linked from another site is not downloaded.
- Formulas and rollups that do not translate keep their last values, with a TODO quoting them.
- Bold, colour and mentions in rich text are dropped.
- A place and a verification are kept as text. A button is present but unreadable.
- Views, page content and automations are not fetched. For pages, import a Notion workspace or page export ZIP: its pages become pages in your config.

## Prove it live

The report lists one table per data source; after `--apply`, each relation opens the related record.
