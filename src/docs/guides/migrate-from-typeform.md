# Migrate from Typeform to Sovrium

> Move a Typeform form and its responses to a self-hosted Sovrium form with `sovrium import`: fetch it read-only, preview the conversion, read the report, then write and seed the form, its logic and its past responses.

`sovrium import` turns a Typeform form into a Sovrium form with its questions, pages, logic and score. Past responses become records of the table the form writes to.

## Before you start

You need an app to import into. An empty one is enough:

```yaml
name: surveys
version: 1.0.0
```

In Typeform's account settings, create a personal access token with the `forms:read` and `responses:read` scopes. Copy the form's id from its link. On Typeform's EU data centre, write the source as `typeform:api.eu.typeform.com/<formId>`.

## 1. Fetch a snapshot

```bash
export TYPEFORM_TOKEN=tfp_…
sovrium import fetch typeform:abc123XY --out .sovrium-imports/survey
```

The fetch reads the form, every response and every uploaded file. Your token goes only to Typeform's host.

## 2. Preview and read the report

```bash
sovrium import .sovrium-imports/survey --config app.yaml
```

The dry run writes nothing. The report shows the form, its responses table and what did not translate:

```text
Tables (1):
  + where_do_you_live_responses (23 fields, from Where do you live?)
    as text where_do_you_live_responses.rank_these_cities: ranking -> long-text — No Sovrium form field answers a typeform "ranking" question; each answer is kept as text.

Records (1 seed file):
  seed/import/where_do_you_live_responses.yaml: 4 records, keyed by source id

Forms (1):
  + where-do-you-live (from "Where do you live?", writes to where_do_you_live_responses): 18 fields, 3 steps, 4 responses

TODO (2):
  forms.where-do-you-live.fields.do_you_plan_to_stay: The form ends here as in the source, but the source showed another thank-you screen on this path; a Sovrium form shows one success message.
  forms.where-do-you-live.fields.score: The typeform calculation of "score" depends on conditions or on another variable, which a Sovrium calculation cannot express; the values the source computed are kept in its column.
```

| Typeform                                                    | Sovrium                                               |
| ----------------------------------------------------------- | ----------------------------------------------------- |
| Pages                                                       | Steps of a multi-step form                            |
| Forward logic jumps                                         | Rules that show a question only when no jump skips it |
| Hidden fields                                               | Fields filled from the form's link                    |
| An unconditional score                                      | A calculation                                         |
| A ranking question                                          | Each answer kept as text                              |
| A jump back, a conditional score, a second thank-you screen | A TODO, quoted as Typeform wrote it                   |

The full mapping is in [Migrating Forms](/en/docs/cli-import-forms).

## 3. Write and seed

```bash
sovrium import .sovrium-imports/survey --config app.yaml --write --apply
sovrium start app.yaml
```

`--write` adds the form and its table to `app.yaml`, and the responses to the gitignored `seed/import/`. `--apply` seeds them. The form is served at `/forms/where-do-you-live`. New submissions join the past responses in `where_do_you_live_responses`.

## 4. Switch over

Work through the TODO list and try the form. Replace the Typeform link or embed on your site with the Sovrium form's address. Keep the Typeform form open until the new one receives real responses.

## What does not come across

- **Design**: themes, images and layouts; the form takes your app's design.
- **A second thank-you screen**: a Sovrium form shows one success message.
- **Ranking, matrix and payment questions** keep their answers as text and are not fields of the new form.
- **Integrations and webhooks** Typeform sent responses to: rebuild them as automations on the form.
