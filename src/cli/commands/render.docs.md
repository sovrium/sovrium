# Previewing a Template

> `sovrium render` renders one template asset the way an automation would, with its sample data or yours, and prints it or writes it to a file, offline, with no server and no database.

Use when the person asks: "show me what the invoice looks like", "preview the email before it goes out", "make a PDF of the quote with this data", "how does the letter look in French?".

## Operation

No operation ships for this: the person's AI runs, in the project folder, with the path of a template declared in `assets`:

```bash
sovrium render templates/invoice.html                       # with the asset's sampleData
sovrium render templates/invoice.html --data order.json     # with these values (JSON or YAML)
sovrium render templates/invoice.html --out invoice.pdf     # through the browser engine
sovrium render templates/contract.docx --out contract.docx  # a Word template renders to a file
sovrium render templates/invoice-email.html --email         # as email/send delivers it
sovrium render templates/letter.html --locale fr            # in another declared language
```

`Usage: sovrium render <asset> [--data <file>] [--out <file>] [--email] [--locale <code>] [--config <file>]`. It fills the template with the same engine an automation step uses, with the same escaping, helpers, partials and translations.

## Values and output

- `--data` names a JSON or YAML file holding an object, shaped like the `data` of the step that renders the template. Without it, the asset's `sampleData` is used. With neither, it renders with empty values and a notice on stderr. Markup in a value is escaped exactly as in a run.
- The config is `app.yaml`, `app.yml`, `app.ts` or `app.json` in the current directory, or `--config <file>`.
- Without `--out`, an HTML, SVG or text template prints to stdout. With `--out`, the file's extension picks the format:

| Template | Writes to                                                           |
| -------- | ------------------------------------------------------------------- |
| HTML     | `.html`; `.pdf` or `.png` through the browser engine (`RENDERER_*`) |
| SVG      | `.svg`; `.png`, `.jpeg` or `.webp`, drawn inside Sovrium            |
| Text     | `.txt`                                                              |
| Word     | `.docx`; `.pdf` through the office engine (`OFFICE_*`)              |
| Excel    | `.xlsx`                                                             |

- `--email` prints an HTML template as `email/send` delivers it: `<style>` rules inlined onto their elements and cleaned by the email sanitizer.
- `--locale` renders in another declared language, with its translations and its date, number and amount formats.
- It starts no server and reads no database, so it works with the app stopped.

## Constraints

- A Word or Excel template without `--out`: refused. These always write a file.
- An extension the template cannot render to: refused. The error names the formats it supports.
- A PDF or picture of an HTML template with no browser engine: exit 1 with `renderer_unavailable`, naming the variable to set.
- A path that names no template asset: exit 1, listing the templates the config declares.
- A picture a value names from a bucket is not read. Preview with declared image assets instead.

## Prove it live

`sovrium render templates/invoice.html --out invoice.html` writes a file whose text holds the `sampleData` values.
