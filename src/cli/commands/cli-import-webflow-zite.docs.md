# Migrating From Webflow CMS and Zite

> Bring a Webflow site's CMS collections or a Zite database across as typed tables, references and seed files.

Use when the person asks: "import my Webflow CMS collections", "move our blog posts from Webflow", "bring the Zite database across".

## Operation

```bash
export WEBFLOW_TOKEN=…
sovrium import fetch webflow:580e63e98c9a982ac9b8b741
sovrium import .sovrium-imports/webflow-… --config app.yaml --write
export ZITE_TOKEN=…
sovrium import fetch zite:db_northwind_ops
```

## Webflow CMS

`webflow:<siteId>` reads every CMS collection through the Data API v2. Create a site token with `cms:read` in the site's settings. The same fetch reads forms and form webhooks when the token allows: see [Migrating Forms](/en/docs/cli-import-forms) and [Migrating Automations](/en/docs/cli-import-automations).

- Each collection becomes a table with every item of the primary locale, drafts and archived items included. The fetch sends one `GET` a second at most and waits out a `429`.
- Reference and Multi-reference fields become `relationship` fields. Option fields become single selects.
- Image, Multi-image and File fields become attachments, downloaded during the fetch.
- Color fields hold `#rrggbb`.
- A site export ZIP holds pages and forms, not collections: see [Migrating Pages](/en/docs/cli-import-pages).

## Constraints on Webflow

- A reference to a collection not imported is kept as text.
- A colour written another way is converted, and a transparency dropped. The report names each value changed.
- A User field names a site member with no account here, so it is kept as text.
- Offline, a collection's CSV export (with `Item ID` and `Collection ID` columns) is read without the API. Columns are typed from their values and references kept as text.

## Zite

`zite:<databaseId>` reads one database with an API key from Zite's developer settings. Zite keys are full-access, but the fetch only reads tables, fields and records, 2,000 at a time.

- Every field type keeps its type. Linked records become `relationship` fields, and lookups read through them.
- Attachments are downloaded during the fetch.
- Formulas keep their last values, with a TODO quoting each expression.
- A type with no counterpart, such as the system **source** field, becomes long text.
- A file Zite does not let the fetch download is counted as skipped; the record keeps its name.
- Workflows are code in the app's repository, so they are not importable.

## Prove it live

The report lists one table per collection or Zite table; after `--apply`, a reference opens the related item.
