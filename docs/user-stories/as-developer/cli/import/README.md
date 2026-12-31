# `sovrium import` — User Stories

> **Feature Area**: CLI — migrate an app out of another tool (ADR-022 amendment A14)
> **Persona**: Developer

---

## Stories

- [fetch](./fetch.md) — a read-only snapshot of the tool being left
- [tables](./tables.md) — table definitions
- [data](./data.md) — the records, under `seed/import/`
- [automations](./automations.md) — workflows, every one written disabled
- [forms](./forms.md) — forms and their responses
- [n8n-webflow](./n8n-webflow.md) — n8n workflows and Webflow form webhooks, with no secret in the config
- [pages](./pages.md) — pages, as new Sovrium pages
- [supabase](./supabase.md) — a Supabase project: tables, row-level security, users and storage buckets
- [starter pages](./starter-pages.md) — with `--pages`, a page per imported table, so the data is in the app's navigation and not only in `/_admin`
- [into the app's own tables](./into-template.md) — an app with an `import.yaml` receives the records in the tables it already has

---

## What the import leaves out

Each item below is reported or kept as a TODO by the import, never guessed, and none is silently
dropped.

| Item                                                       | What happens                                                                                                                                                           | Where it is described                                                                                                                       |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Airtable form views                                        | Reported among the views; no form is written for them                                                                                                                  | [forms](./forms.md) (`CLI-IMPORT-FORMS-008`)                                                                                                |
| Airtable Interfaces                                        | Named under `neverImportable`: the import does not read Interface pages (Airtable's Web API does not return them)                                                      | [pages](./pages.md) (`CLI-IMPORT-PAGES-017`, the refusal)                                                                                   |
| Typeform, Jotform and Webflow form triggers                | A `webhook` trigger the operator points the form tool at by hand; the trigger does not name its connection's webhook-registration operation, as a lemlist trigger does | [automations](./automations.md); the five library connections already carry the webhook operations (DEC-759)                                |
| Interpolated numeric list indexes (`{{a.tags.1}}` in text) | Written as the source gave it; reading a list item by position inside interpolated text is not supported, while the `get` helper (`{{get a "tags.1"}}`) reads it       | [automations](./automations.md)                                                                                                             |
| Notion and Airtable rollups with no aggregation            | Kept as their last computed values, with a TODO: neither API says how the rollup aggregates                                                                            | [tables](./tables.md)                                                                                                                       |
| `WEEKNUM`                                                  | The formula keeps its last values: Airtable's week numbering has no portable counterpart                                                                               | [tables](./tables.md) (`CLI-IMPORT-TABLES-024`), DEC-757                                                                                    |
| `DATETIME_DIFF` between two datetimes                      | The formula keeps its last values: only a whole-day difference between dates translates (`days_between`)                                                               | [tables](./tables.md) (`CLI-IMPORT-TABLES-024`), DEC-757                                                                                    |
| Month and year date arithmetic                             | The formula keeps its last values: month-end clamping is decided (DEC-757 point 6) and not available                                                                   | [tables](./tables.md) (`CLI-IMPORT-TABLES-024`), DEC-757                                                                                    |
| Importing again into an app with no `import.yaml`          | A value changed in the app is written over by the source's, and a record deleted in the app comes back as a new one                                                    | [into the app's own tables](./into-template.md) describes what an app with the file gets instead                                            |
| A desktop import stopped by a table of the same name       | The new project's folder is deleted and the window says the tool could not be reached, or that the file is not an export; neither is the cause                         | `desktop/src-tauri/src/app_windows.rs`; an app with an `import.yaml` never meets the case ([into the app's own tables](./into-template.md)) |
