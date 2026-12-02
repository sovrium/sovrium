# Migrating From Airtable and Notion

> Fetch an Airtable base or a Notion database read-only, then convert it offline into typed tables, links, formulas and seed files, with what each tool keeps to itself.

Both tools carry a real schema, so fields keep their declared types. Each follows the two stages of [Migrating From Another Tool](/en/docs/cli-import); other table sources are on [Migrating Tables and Records](/en/docs/cli-import-tables).

## Airtable

```bash
export AIRTABLE_TOKEN=pat…
sovrium import fetch airtable:appX9kQ2vLmN7
sovrium import .sovrium-imports/airtable-… --config app.yaml
```

`airtable:<baseId>` takes the `app…` id from the base's link. Create a personal access token in Airtable's Builder Hub with `data.records:read` and `schema.bases:read` and access to the base. Add `workspacesAndBases:read` when the base has a form view. The fetch sends only `GET` requests.

- **Links** become `relationship` fields, optional, with the cardinality Airtable declares. A two-way link is one relationship read from both sides.
- **Lookups and counts** read through the imported link.
- **Formulas** are translated when every function and field has a counterpart.
- **Select options** keep their order and colour. **Percentages** become `40` for `0.4`. **Rich text** becomes HTML.
- **Created and modified times** become system fields. **Collaborators** become `user` fields and `unclaimed` accounts, or email addresses in an app with no `auth`.
- **Attachments** are downloaded during the fetch, since Airtable's links expire after two hours, into `seed/import/assets/`.
- **Grid views** become table views of the same name, without filters, sorts or field lists, which the API does not give.

:::details What Airtable keeps to itself

Each of these is named in the report.

- **Fields with no counterpart** (AI text, a synced field) become long text.
- **Rollups** keep their last values, with a TODO naming the field and its link: the API does not say how they aggregate.
- **Formulas that do not translate** keep their last values, with a TODO quoting them. These translate, in UTC: `YEAR`, `MONTH`, `DAY`, `HOUR`, `MINUTE`, `SECOND` on a date field; `DATETIME_FORMAT` with `YYYY`, `YY`, `MMMM`, `MMM`, `MM`, `M`, `DD`, `D`, `HH`, `H`, `mm`, `ss`; `DATETIME_DIFF` and `DATEADD` in days or weeks; `WEEKDAY`; two-argument `FIND`. These do not: months or years, `WEEKNUM`, a difference between two date-and-time fields, `FIND` with a start position.
- **`RECORD_ID()`** reads `source_id`, so records created after the import have none.
- **Two tables whose computed fields read each other's computed values** through one link: the later table's field keeps its last values.
- **A link declared to one record that holds several** is read as several. A link to a record outside the snapshot is left out.
- **A select choice with no name** is dropped; a duplicate name is kept once; a select with no choices becomes text.
- **A button** keeps its link only when every record opens the same one; otherwise each link is text.
- **A last-modified time** restarts at the import, and a created-by field names the account that ran the seed.
- **Kanban, calendar, gallery, form, timeline and Gantt views.**
- **Automations, Interfaces and scripts** are not in the Web API. Rebuild automations as described in [Migrating Automations](/en/docs/cli-import-automations), usually a `record` trigger and a few steps.

:::

## Notion

```bash
export NOTION_TOKEN=ntn_…
sovrium import fetch notion:7d1e2f3a4b5c4d6e8f90a1b2c3d4e5f6
sovrium import .sovrium-imports/notion-… --config app.yaml --write
```

`notion:<databaseId>` takes the 32-character id from the database's link (`notion.so/…/<databaseId>?v=…`). Use an internal connection's secret or a personal access token, and share the database with the connection first. Emails are shared only when the connection may read user information including email.

- **One table per data source**, with the data sources its relations point at fetched too.
- **Every row is read**, past Notion's 10,000-row query cap, and relations of more than 25 links in full.
- **Files** Notion hosts are downloaded during the fetch, since their links expire after an hour.
- **Relations** become `relationship` fields; **people** become `user` fields and `unclaimed` accounts.
- **Select, multi-select and status** keep options and colours. A **unique id** becomes an `autonumber` without its prefix. A **date** keeps a range's start, and becomes a `datetime` when it holds a time.
- **Formulas** are translated from `prop("Name")` syntax when everything has a counterpart, including `year()`, `month()` and `date()` on a date without time. **Rollups** keep their aggregation when Sovrium has it.
- **Rich text** keeps its plain text. Created and edited times and authors become system fields.

The fetch uses API version `2025-09-03`, sends `GET` and the read-only `POST …/query`, and waits out rate limits as `Retry-After` asks.

:::details What Notion keeps to itself

- **A data source the connection cannot see** is left out; links to it are kept as text.
- **A person whose email Notion did not share** is left out.
- **A file linked from another site** is not downloaded.
- **Formulas and rollups that do not translate** keep their last values, with a TODO quoting them.
- **Bold, colour and mentions** in rich text are dropped.
- **A place and a verification** are kept as text. **A button** is present but unreadable.
- **Views, page content and automations** are not in the API. For pages, import a Notion workspace or page export ZIP: its pages become pages in your config.

:::
