# Migrating Forms From Jotform, Google Forms and Microsoft Forms

> Fetch a Jotform or Google Forms form and its responses read-only, or convert a Microsoft Forms form from its responses workbook.

Use when the person asks: "import my Jotform with its submissions", "move our Google Form here", "bring the Microsoft Forms survey across".

## Operation

```bash
export JOTFORM_API_KEY=…
sovrium import fetch jotform:241000000000001
sovrium import .sovrium-imports/jotform-… --config app.yaml --write --apply
sovrium import ./Workshop-sign-up.xlsx --from microsoft-forms --config app.yaml --write
```

Google Forms: `sovrium import fetch gforms:<formId>` with an OAuth access token in `GOOGLE_TOKEN`. What every form becomes is on [Migrating Forms](/en/docs/cli-import-forms).

## Jotform

`jotform:<formId>` reads the form and its submissions through the REST API, with only `GET` requests. Files and signatures are downloaded during the fetch. An EU account is found for you; `jotform:eu/<formId>` or `jotform:hipaa/<formId>` goes there directly.

- Questions map through Jotform's row of the question table. A page break starts a step. A full name or address is one text.
- A hidden field stays hidden, filled from the link. The thank-you page becomes `onSuccess`: its text or redirect.
- A calculated field becomes a column of Jotform's computed values, not a form field.
- Conditions become TODOs quoting their terms and actions. Recreate them as `visibleWhen`, a step's `goToWhen` or a `calculation`.
- A matrix, payment or widget keeps its answers as text and is reported. Widgets are also TODOs, since the import does not read their settings.
- Jotform's daily API call limit, set per account and reset at midnight US Eastern, stops the fetch at once. Run the same command after the reset to resume.

## Google Forms

`gforms:<formId>` needs a token scoped to `forms.body.readonly` and `forms.responses.readonly`. Only `GET` requests are sent.

- Sections become steps. A text, image or video item becomes a section heading.
- Questions map through Google's row: a paragraph is long text, a checkbox question a multi-select, a scale an integer. Each grid row becomes its own choice question. A collected email becomes the first field.
- "Go to section based on answer" becomes the step's `goToWhen`, when the jump goes forward.
- A section's "after this section, go to" setting is not in the Google Forms API: sections follow document order, with a TODO to check.
- An option that submits or restarts the form is a TODO quoting it. Quiz grading is reported; each response keeps its `total_score`.
- Uploaded files stay in Drive: each answer keeps the file names and Drive ids as text.

## Microsoft Forms

Open the form's responses, choose **Open results in Excel**, download the file, and import it with `--from microsoft-forms`. Its CSV works too.

- The form is inferred from the columns. Response id, times, email and name become table columns, not fields. Every other column is a question typed from its answers; answers ending in `;` make a multiple choice.
- The response id keys each record, so a newer workbook updates the same rows and adds new ones.
- Question types, choices, required answers, sections and branching are not in the workbook: review the form after the import. A quiz keeps its points and feedback as columns. An anonymous response has no email.

## Prove it live

The report lists each form with its response count and its TODOs; a newer Microsoft Forms workbook imported again adds only the new responses.
