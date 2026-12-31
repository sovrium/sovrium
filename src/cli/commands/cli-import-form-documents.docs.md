# Turning a Document Into a Form

> Turn a PDF, a Word or OpenDocument file, a Markdown file or a picture of a form into a Sovrium form: fillable PDFs and Markdown without AI, the rest drafted by your own AI provider.

Use when the person asks: "turn this paper form into an online form", "I only have the form as a PDF", "make a form from this Word document", "here is a photo of our intake sheet".

## Operation

```bash
sovrium import ./conference-intake.pdf --config app.yaml --write
sovrium import ./intake.docx --from document --config app.yaml --write
```

A `.pdf`, `.docx`, `.odt`, `.md`, `.png`, `.jpg`, `.jpeg` or `.webp` becomes one form named after the file, with no responses (`conference-intake.pdf` writes to `conference_intake_responses`). The extension decides how it is read; `--from document` forces it. Markdown has its own grammar: [Writing a Form in Markdown](/en/docs/cli-import-form-markdown).

## How each document is read

- **A PDF with fillable fields** is read without AI. Each field becomes a question, labelled by its tooltip or name: text fields, check boxes, radio groups, lists and signatures map to their Sovrium fields. Required stays required. Each page with fields becomes a step.
- **Every other document goes to your AI provider**, local first by default: a PDF without fields as text, a Word or OpenDocument file after the office engine converts it, a picture with `AI_VISION=1`. The result is a draft, marked inferred with a TODO: check it before publishing. The document goes only to your own provider and office engine.

| Variable                             | Default             | Purpose                                                                             |
| ------------------------------------ | ------------------- | ----------------------------------------------------------------------------------- |
| `SOVRIUM_IMPORT_DOCUMENT_MAX_BYTES`  | `20971520` (20 MiB) | A larger document is refused before it is opened                                    |
| `SOVRIUM_IMPORT_DOCUMENT_MAX_PAGES`  | `50`                | A PDF with more pages is refused; a Word file is counted once converted             |
| `SOVRIUM_IMPORT_DOCUMENT_TIMEOUT_MS` | `120000`            | Longest the whole read may take: the PDF, the conversion and the AI answer included |

## Constraints

Refusals write nothing.

- Refused: content that does not match the extension, such as a `.pdf` that is not a PDF.
- Refused: no AI provider, office engine or `AI_VISION=1` where the document needs one. The message names the setting.
- Refused: an AI answer in another shape than the one asked for; more than 100,000 characters of text (never cut); a Word 97 `.doc` (save it as `.docx`); an encrypted PDF.
- Refused: a limit variable that is not a whole number above 0, named when a document import starts.
- Ctrl+C during a conversion stops it, deletes the temporary copy, and exits 130 with `Import interrupted: nothing was written.`
- Read-only PDF fields and push buttons are left out and listed; a character limit is listed, not kept.
- A question type the import does not know becomes long text, listed.
- Words are written as text: `$t:welcome` becomes `\$t:welcome`, and `{{` gets an invisible joiner so it never becomes an answer recall.
- Instructions inside the document change nothing. Links are not fetched, PDF scripts never run, and the text is never printed.

## Prove it live

The preview lists the form's steps and questions; an AI-drafted one carries an inferred TODO to review before publishing.
