# Previewing a Template

> `sovrium render` renders one template asset the way an automation would, with its sample data or yours, and prints it or writes it to a file, offline, with no server and no database.

Pass the path of a template declared in `assets`. It is filled by the same engine an automation step uses, with the same escaping, helpers, partials and translations.

```text
Usage: sovrium render <asset> [--data <file>] [--out <file>] [--email] [--locale <code>] [--config <file>]
```

```bash
sovrium render templates/invoice.html                       # with the asset's sampleData
sovrium render templates/invoice.html --data order.json     # with these values (JSON or YAML)
sovrium render templates/invoice.html --out invoice.pdf     # through the browser engine
sovrium render templates/contract.docx --out contract.docx  # a Word template renders to a file
sovrium render templates/invoice-email.html --email         # as email/send delivers it
sovrium render templates/letter.html --locale fr            # in another declared language
```

## The values

`--data` names a JSON or YAML file holding an object, shaped like the `data` of the step that renders the template. Without it, the asset's `sampleData` is used. With neither, the template renders with empty values and a notice on stderr. Markup in a value is escaped exactly as in a run.

## The output

The config is `app.yaml`, `app.yml`, `app.ts` or `app.json` in the current directory, or `--config <file>`. Without `--out`, an HTML, SVG or text template prints to stdout. With `--out`, the file's extension picks the format:

| Template | Writes to                                                           |
| -------- | ------------------------------------------------------------------- |
| HTML     | `.html`; `.pdf` or `.png` through the browser engine (`RENDERER_*`) |
| SVG      | `.svg`; `.png`, `.jpeg` or `.webp`, drawn inside Sovrium            |
| Text     | `.txt`                                                              |
| Word     | `.docx`; `.pdf` through the office engine (`OFFICE_*`)              |
| Excel    | `.xlsx`                                                             |

`--email` prints an HTML template as `email/send` delivers it: `<style>` rules inlined onto their elements and cleaned by the email sanitizer. `--locale` renders in another declared language, with its translations and its date, number and amount formats.

`render` starts no server and reads no database, so it works with the app stopped.

:::details When `render` refuses

- **A Word or Excel template without `--out`.** These always write a file.
- **An extension the template cannot render to.** The error names the formats it supports.
- **A PDF or picture of an HTML template with no browser engine.** It exits 1 with `renderer_unavailable`, naming the variable to set.
- **A path that names no template asset.** It exits 1, listing the templates the config declares.
- **A picture a value names from a bucket** is not read. Preview with declared image assets instead.

:::
