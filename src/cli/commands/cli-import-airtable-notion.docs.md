# Migrating From Airtable

> Fetch an Airtable base read-only, then convert it offline into typed tables, links, formulas and seed files, with a report of what is left out.

Use when the person asks: "move my Airtable base into Sovrium", "keep my linked records", "why did this formula keep old values?", "which Airtable token do I need?".

## Operation

```bash
export AIRTABLE_TOKEN=pat…
sovrium import fetch airtable:appX9kQ2vLmN7
sovrium import .sovrium-imports/airtable-… --config app.yaml --write --apply
```

`airtable:<baseId>` takes the `app…` id from the base's link. Create a personal access token in Airtable's Builder Hub with `data.records:read` and `schema.bases:read` and access to the base; add `workspacesAndBases:read` when the base has a form view. The fetch sends only `GET` requests. Notion databases: [Migrating From Notion](/en/docs/cli-import-notion).

## What maps

- Every field type keeps its declared type. Links become `relationship` fields, optional, with the cardinality Airtable declares; a two-way link is one relationship read from both sides.
- Lookups and counts read through the imported link. Formulas are translated when every function and field has a counterpart.
- Select options keep their order and colour. Percentages become `40` for `0.4`. Rich text becomes HTML.
- Created and modified times become system fields. Collaborators become `user` fields and `unclaimed` accounts, or email addresses in an app with no `auth`.
- Attachments are downloaded during the fetch, since Airtable's links expire after two hours, into `seed/import/assets/`.
- Grid views become table views of the same name, without filters, sorts or field lists.

## Constraints on formulas

- These translate, in UTC: `YEAR`, `MONTH`, `DAY`, `HOUR`, `MINUTE`, `SECOND` on a date field; `DATETIME_FORMAT` with `YYYY`, `YY`, `MMMM`, `MMM`, `MM`, `M`, `DD`, `D`, `HH`, `H`, `mm`, `ss`; `DATETIME_DIFF` and `DATEADD` in days or weeks; `WEEKDAY`; two-argument `FIND`.
- These do not, and keep their last values with a TODO quoting them: months or years, `WEEKNUM`, a difference between two date-and-time fields, `FIND` with a start position.
- Rollups keep their last values, with a TODO naming the field and its link: Airtable's API omits how they aggregate.
- `RECORD_ID()` reads `source_id`, so records created after the import have none.
- Two tables whose computed fields read each other's computed values through one link: the later table's field keeps its last values.

## Constraints

Each of these is named in the report.

- Fields with no counterpart (AI text, a synced field) become long text.
- A link declared to one record that holds several is read as several. A link to a record outside the snapshot is left out.
- A select choice with no name is dropped; a duplicate name is kept once; a select with no choices becomes text.
- A button keeps its link only when every record opens the same one; otherwise each link is text.
- A last-modified time restarts at the import, and a created-by field names the account that ran the seed.
- Kanban, calendar, gallery, form, timeline and Gantt views are not imported.
- Automations, Interfaces and scripts are not read. Rebuild automations as in [Migrating Automations](/en/docs/cli-import-automations), usually a `record` trigger and a few steps.

## Prove it live

The report lists each table with its record count and a TODO per untranslated formula; after `--apply`, linked records open from both sides.
