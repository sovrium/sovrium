# Migrating Forms

> Bring a form across with its past responses: questions, pages, branching, hidden fields and thank-you screen become a Sovrium form, and what is left out is reported.

Use when the person asks: "import my Typeform with its answers", "move our sign-up form here", "what happened to my form's logic?".

## Operation

```bash
export TYPEFORM_TOKEN=tfp_…
sovrium import fetch typeform:abc123XY
sovrium import .sovrium-imports/typeform-… --config app.yaml --write --apply
```

Each form becomes a `forms[]` entry writing to its own `<form>_responses` table, with one column per question plus `source_id`. Past responses land in `seed/import/<form>_responses.yaml`, keyed by response id, and `--apply` seeds them. Per tool: Typeform, Tally, Fillout and Webflow on [Migrating Forms From Typeform, Tally, Fillout and Webflow](/en/docs/cli-import-form-sources); Jotform, Google Forms and Microsoft Forms on [Migrating Forms From Jotform, Google Forms and Microsoft Forms](/en/docs/cli-import-forms-more).

## What a form becomes

- Questions map to the matching field: text, email, number, phone, website, date, select, multi-select, checkbox (yes/no, consent), integer (scale), rating, attachment.
- Pages and groups become steps. A statement or heading becomes a section.
- Forward jumps become visibility: a skipped question shows only when no jump over it is taken. A rule that shows, hides or requires a question becomes `visibleWhen` or `requiredWhen`.
- Hidden fields stay hidden, with `prefill` reading `$query.<name>`.
- Scores and calculated fields keep the values the tool computed. An unconditional one also becomes a `calculation` field.
- The thank-you screen becomes `onSuccess`: its heading and text, or its redirect.

## Constraints

Each of these is named in the report.

- A ranking, matrix, payment, address or other question with no Sovrium field keeps its answers as text.
- A signature keeps its image as a file. The signer and statement are not imported.
- A choice answer outside the listed choices is added to the select's options.
- A jump back, or one on a comparison with no opposite, becomes a TODO quoting it, and none of that question's jumps is converted.
- A conditional score, such as "add 2 when the answer is Barcelona", is a TODO quoting its rules.
- A path ending on a second thank-you screen is a TODO: a Sovrium form shows one.
- An answer to a removed question is kept in its own column, reported as not a field of the form.

## Prove it live

After `--apply`, the form opens at its page with the same questions, and its responses table holds one record per past response.
