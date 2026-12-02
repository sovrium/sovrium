# Migrating Forms From Jotform, Google Forms, Microsoft Forms and Documents

> Bring a Jotform or Google Forms form and its responses across with one read-only fetch, a Microsoft Forms form from its responses workbook, or a form you only have as a PDF, a Word file, Markdown or a picture. What each source keeps to itself is reported, never guessed.

These sources follow the path in [Migrating Forms](/en/docs/cli-import-forms): each form writes to its own `<form>_responses` table, and its past responses become seed records.

```bash
export JOTFORM_API_KEY=…
sovrium import fetch jotform:241000000000001
sovrium import .sovrium-imports/jotform-… --config app.yaml --write --apply

sovrium import ./Workshop-sign-up.xlsx --from microsoft-forms --config app.yaml --write
```

| Source URI                      | Reads                              | Token from                              |
| ------------------------------- | ---------------------------------- | --------------------------------------- |
| `jotform:[eu/\|hipaa/]<formId>` | a Jotform form and its submissions | `JOTFORM_API_KEY`                       |
| `gforms:<formId>`               | a Google form and its responses    | `GOOGLE_TOKEN` (an OAuth access token)  |
| a responses workbook (`.xlsx`)  | a Microsoft Forms form's responses | none: `--from microsoft-forms`, offline |

## Jotform

`jotform:<formId>` reads the form and its submissions through the REST API, with only `GET` requests. Files and signatures are downloaded during the fetch. An EU account is found for you; `jotform:eu/<formId>` or `jotform:hipaa/<formId>` goes there directly.

- **Questions** map through Jotform's row of the question table. A page break starts a step. A full name or address is one text.
- **A hidden field** stays hidden, filled from the link.
- **A calculated field** becomes a column of Jotform's computed values, not a form field.
- **The thank-you page** becomes `onSuccess`: its text or redirect.

:::details What Jotform keeps to itself

- **Conditions** become TODOs quoting their terms and actions. Recreate them as `visibleWhen`, a step's `goToWhen` or a `calculation`.
- **A matrix, payment or widget** keeps its answers as text and is reported. Widgets are also TODOs, since the API exposes none of their settings.
- **The daily API limit** (1,000 calls on the free plan, reset at midnight US Eastern) stops the fetch at once. Run the same command after the reset to resume.

:::

## Google Forms

`gforms:<formId>` reads the form and its responses with an OAuth token in `GOOGLE_TOKEN`, scoped to `forms.body.readonly` and `forms.responses.readonly`. Only `GET` requests are sent.

- **Sections** become steps. A text, image or video item becomes a section heading.
- **Questions** map through Google's row: a paragraph is long text, a checkbox question a multi-select, a scale an integer. Each grid row becomes its own choice question. A collected email becomes the first field.
- **"Go to section based on answer"** becomes the step's `goToWhen`, when the jump goes forward.

:::details What Google Forms keeps to itself

- **A section's "after this section, go to" setting** is not in the API. Sections follow document order, with a TODO to check.
- **An option that submits or restarts the form** is a TODO quoting it.
- **Quiz grading** is reported; each response keeps its `total_score`.
- **Uploaded files** stay in Drive: each answer keeps the file names and Drive ids as text.

:::

## Microsoft Forms

Microsoft Forms exports only responses. Open the form's responses, choose **Open results in Excel**, download the file, and import it with `--from microsoft-forms`. Its CSV works too.

- **The form is inferred from the columns.** Response id, times, email and name become table columns, not fields. Every other column is a question typed from its answers; answers ending in `;` make a multiple choice.
- **The response id keys each record**, so a newer workbook updates the same rows and adds new ones.

Question types, choices, required answers, sections and branching are not in the workbook: review the form after the import. A quiz keeps its points and feedback as columns. An anonymous response has no email.

## Documents: a PDF, a Word file, Markdown or a picture

```bash
sovrium import ./conference-intake.pdf --config app.yaml --write
sovrium import ./workshop-feedback.md --config app.yaml --write
```

A `.pdf`, `.docx`, `.odt`, `.md`, `.png`, `.jpg`, `.jpeg` or `.webp` becomes one form named after the file, with no responses (`conference-intake.pdf` writes to `conference_intake_responses`). The extension decides how it is read; `--from document` forces it.

**A PDF with fillable fields** is read without AI. Each field becomes a question, labelled by its tooltip or name: text fields, check boxes, radio groups, lists and signatures map to their Sovrium fields. Required stays required. Each page with fields becomes a step.

**A Markdown file** is read without AI, by this grammar:

```markdown
# Workshop feedback

## About the session

Your email* [email]

Which parts did you enjoy?

- [ ] The talk
- [ ] The exercises

## Next time

Would you come again?*

- ( ) Yes
- ( ) No
```

`# ` is the title, each `## ` a step. A question ends in `?` or `:`, or carries `[email]`, `[phone]`, `[number]`, `[date]`, `[url]`, `[long-text]`, `[rating]` or `[file]`. `*` makes it required. `- [ ] ` lines make a multiple choice, `- ( ) ` lines a single choice. Other paragraphs become sections.

**Every other document goes to your AI provider**, local first by default: a PDF without fields as text, a Word or OpenDocument file after the office engine converts it, a picture with `AI_VISION=1`. The result is a draft, marked inferred with a TODO: check it before publishing. The document goes only to your own provider and office engine.

| Variable                             | Default             | Purpose                                                                                                |
| ------------------------------------ | ------------------- | ------------------------------------------------------------------------------------------------------ |
| `SOVRIUM_IMPORT_DOCUMENT_MAX_BYTES`  | `20971520` (20 MiB) | A larger document is refused before it is opened                                                       |
| `SOVRIUM_IMPORT_DOCUMENT_MAX_PAGES`  | `50`                | A PDF with more pages is refused; a Word file is counted once converted                                |
| `SOVRIUM_IMPORT_DOCUMENT_TIMEOUT_MS` | `120000`            | Longest the whole read may take: reading the PDF, the conversion and the AI provider's answer included |

:::details When a document is refused, and what changes on the way

Refusals write nothing:

- **Content that does not match the extension**, such as a `.pdf` that is not a PDF.
- **No AI provider, office engine or `AI_VISION=1`** where the document needs one. The message names the setting.
- **An AI answer in another shape** than the one asked for.
- **More than 100,000 characters of text.** Never cut.
- **A Word 97 `.doc`.** Save it as `.docx`.
- **An encrypted PDF.**
- **A limit variable that is not a whole number above 0**, named when a document import starts.
- **Ctrl+C during a conversion** stops it, deletes the temporary copy, and exits 130 with `Import interrupted: nothing was written.`

On the way:

- **Read-only PDF fields and push buttons** are left out and listed; a character limit is listed, not kept.
- **Markdown** reads the first 10,000 lines; a line over 4,000 characters is skipped and listed.
- **A question type the import does not know** becomes long text, listed.
- **Words are written as text**: `$t:welcome` becomes `\$t:welcome`, and `{{` gets an invisible joiner so it never becomes an answer recall.
- **Instructions inside the document change nothing.** Links are not fetched, PDF scripts never run, and the text is never printed.

:::
