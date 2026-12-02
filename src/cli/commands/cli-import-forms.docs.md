# Migrating Forms

> Bring a Typeform, Tally, Fillout or Webflow form across with its past responses: the questions, pages, branching, hidden fields and thank-you screen each tool exposes, and a report of what it keeps to itself.

Form sources follow the two stages of [Migrating From Another Tool](/en/docs/cli-import). Each form becomes a `forms[]` entry writing to its own `<form>_responses` table, and its past responses become that table's records.

```bash
export TYPEFORM_TOKEN=tfp_…
sovrium import fetch typeform:abc123XY
sovrium import .sovrium-imports/typeform-… --config app.yaml --write --apply
```

The table has one column per question plus `source_id`. The responses land in `seed/import/<form>_responses.yaml`, keyed by response id, and `--apply` seeds them.

## The sources at a glance

| Source          | How to get it                                                                                 | What maps                                                                         | What degrades                                                           | What is reported                            |
| --------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------- |
| Typeform        | `typeform:[<host>/]<formId>`, a personal access token in `TYPEFORM_TOKEN`; or the form's JSON | questions, pages, logic jumps, hidden fields, the score, thank-you screens, files | a conditional score keeps its computed values                           | ranking questions, extra thank-you screens  |
| Tally           | `tally:<formId>`, an API key in `TALLY_TOKEN`; or the form's JSON                             | blocks, pages, hidden and calculated fields, conditional logic                    | a conditional calculation keeps its computed values                     | questions with no Sovrium field             |
| Fillout         | `fillout:[eu/]<formId>`, an API key in `FILLOUT_TOKEN`; or the form's JSON                    | questions, choices, URL parameters, the calculations' results                     | one page, no rules: the API gives no pages, logic or required answers   | that the form was imported flat             |
| Webflow forms   | `webflow:<siteId>`, a site token holding `forms:read`                                         | text, email, phone and number fields, submissions, the redirect                   | one page of fields: the API gives no required flag, options or logic    | password fields, answers to removed fields  |
| Jotform         | `jotform:[eu/\|hipaa/]<formId>`, an API key in `JOTFORM_API_KEY`                              | questions, page breaks, hidden fields, the thank-you page, files                  | calculated fields keep their computed values                            | every condition, as a TODO; widgets         |
| Google Forms    | `gforms:<formId>`, an OAuth access token in `GOOGLE_TOKEN`                                    | sections, questions, grids, go-to-section by answer                               | uploaded files are kept as names and Drive ids                          | section-level jumps, quiz grading           |
| Microsoft Forms | the responses workbook, with `--from microsoft-forms`                                         | one column per question, typed from its answers                                   | question types, choices, sections and branching are not in the workbook | that the form was inferred from its columns |

Jotform, Google Forms and Microsoft Forms are in [Migrating Forms From Jotform, Google Forms and Microsoft Forms](/en/docs/cli-import-forms-more).

## What a form becomes

- **Questions** map to the matching field: text, email, number, phone, website, date, select, multi-select, checkbox (yes/no, consent), integer (scale), rating, attachment.
- **Pages and groups** become steps. A statement or heading becomes a section.
- **Forward jumps** become visibility: a skipped question shows only when no jump over it is taken. A rule that shows, hides or requires a question becomes `visibleWhen` or `requiredWhen`.
- **Hidden fields** stay hidden, with `prefill` reading `$query.<name>`.
- **Scores and calculated fields** keep the values the tool computed. An unconditional one also becomes a `calculation` field.
- **The thank-you screen** becomes `onSuccess`: its heading and text, or its redirect.

:::details What the import cannot convert

Each of these is named in the report.

- **A ranking, matrix, payment, address** or other question with no Sovrium field keeps its answers as text.
- **A signature** keeps its image as a file. The signer and statement are in no export.
- **A choice answer outside the listed choices** is added to the select's options.
- **A jump back, or one on a comparison with no opposite**, becomes a TODO quoting it, and none of that question's jumps is converted.
- **A conditional score**, such as "add 2 when the answer is Barcelona", is a TODO quoting its rules.
- **A path ending on a second thank-you screen** is a TODO: a Sovrium form shows one.
- **An answer to a removed question** is kept in its own column, reported as not a field of the form.

:::

## Typeform

`typeform:<formId>` takes the id from the form's link. Create a personal access token in your Typeform account settings with the `forms:read` and `responses:read` scopes. An EU account names its data centre: `typeform:api.eu.typeform.com/<formId>`. Uploaded files are downloaded with your token, sent only to Typeform's own host.

## Tally

```bash
export TALLY_TOKEN=tly-…
sovrium import fetch tally:wMb1aB
```

`tally:<formId>` takes the id from the form's link. Create the key under **Settings › API keys**; the API is open on the free plan. A Tally key has no scopes, but the fetch only ever reads.

## Fillout

```bash
export FILLOUT_TOKEN=…
sovrium import fetch fillout:abc123
```

`fillout:eu/<formId>` reads an account on Fillout's EU servers. The key comes from the **Developer** settings. Fillout's API gives no pages, logic, required answers or formulas, so the form arrives as one page with no rules. Set the rest by hand.

## Webflow forms

The `webflow:<siteId>` fetch reads a site's forms and submissions when its token has `forms:read`. Without that scope, the rest still imports and the report names the scope to add.

- **Fields** keep their type: text, email, phone, number. The API gives no required flag, options or logic, so the form is one page.
- **A password field** and its answers are never imported.
- **The redirect** after submission becomes `onSuccess`.

A site's form webhooks become automations: see [Migrating Automations](/en/docs/cli-import-automations).
