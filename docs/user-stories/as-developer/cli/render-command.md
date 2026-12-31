# `sovrium render`

> **Feature Area**: CLI — preview a template asset offline, with no server
> **Schema**: `src/domain/models/app/assets/asset.ts` (`sampleData`)
> **Decisions**: DEC-360 rule 2 (the verb), DEC-358 rule 5 (sample data); ADR-022 (no config mutation, no HTTP surface)
> **E2E Specs**: `specs/cli/render-command.spec.ts`

---

## Overview

`sovrium render` renders one template asset the way an automation would — the same engine, escaping, helpers, partials, translations and sandbox — and prints the result or writes it to a file. It is how a developer, or an AI editing the config, checks an invoice layout without triggering the automation that sends it.

```bash
sovrium render templates/invoice.html                       # with the asset's sampleData, to stdout
sovrium render templates/invoice.html --data order.json     # with these values (JSON or YAML)
sovrium render templates/invoice.html --out invoice.pdf     # through the browser engine, to a PDF
sovrium render templates/contract.docx --out contract.docx  # a Word template always renders to a file
sovrium render templates/invoice-email.html --email         # the HTML as email/send delivers it
sovrium render templates/invoice.html --locale fr           # in another declared language
```

- **The config** is the one `sovrium start` would read from the current directory, or `--config <file>`.
- **The values** are `--data <file>` (JSON or YAML), else the asset's `sampleData`, else nothing — and then a notice on stderr says so.
- **The output** follows `--out`'s extension: `.html`, `.svg`, `.txt` print the markup; `.pdf` renders an HTML asset through the browser engine; `.png`, `.jpeg`, `.webp` render an SVG asset (no engine) or an HTML one (browser engine); `.docx` and `.xlsx` fill a Word or Excel template. Without `--out`, a text template prints to stdout; a Word or Excel template is refused.
- **`--email`** prints the HTML `email/send` would deliver for that template: `<style>` rules inlined, cleaned by the email profile of the sanitizer.
- **Nothing runs but the render.** It opens no port, starts no server, touches no database and runs no automation. It never writes beside the config unless `--out` points there.

| When                                      | It exits 1 and prints                                                                                               |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| The path is not a declared template asset | `templates/invoce.html is not a declared template asset; declared: templates/invoice.html, templates/contract.docx` |
| A Word or Excel template and no `--out`   | `templates/contract.docx renders to a file; pass --out <file>.docx`                                                 |
| `--out x.pdf` and no browser engine       | `renderer_unavailable`, naming `RENDERER_PROVIDER`, as every HTML render                                            |
| `--data` is not valid JSON or YAML        | the file name and the parser's line                                                                                 |

## US-CLI-RENDER-COMMAND: Preview a template asset offline

**As a** developer,
**I want to** run `sovrium render <asset>` with sample values and see exactly what my automation would produce,
**so that** I can iterate on an invoice, a label sheet or an email from my editor — or let an AI do it — without sending anything or starting the app.

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                     | Status |
| --------------------- | ------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-RENDER-001        | render prints a template asset filled from a JSON data file and exits 0 without starting a server             | ✅     |
| CLI-RENDER-002        | Without a data file, render uses the sampleData of the asset                                                  | ✅     |
| CLI-RENDER-003        | A YAML data file is read like a JSON one                                                                      | ✅     |
| CLI-RENDER-004        | out writes the rendered template to the file and prints nothing on stdout                                     | ✅     |
| CLI-RENDER-005        | out with a pdf extension renders an HTML asset through the browser engine into a PDF                          | ✅     |
| CLI-RENDER-006        | out with a pdf extension and no browser engine exits 1 with renderer_unavailable naming the variable          | ✅     |
| CLI-RENDER-007        | A Word template is filled into the out file, and without out it is refused naming the flag                    | ✅     |
| CLI-RENDER-008        | email prints the HTML as email/send would deliver it, its style rules inlined and its style block gone        | ✅     |
| CLI-RENDER-009        | A value from the data file that contains markup is printed escaped, as in a run                               | ✅     |
| CLI-RENDER-010        | A path no template asset declares exits 1 naming the path and the declared templates                          | ✅     |
| CLI-RENDER-011        | Partials and translations render as in a run, in the language locale names                                    | ✅     |
| CLI-RENDER-012        | render succeeds with an unreachable database, since it reads none                                             | ✅     |
| CLI-RENDER-REGRESSION | A developer previews an invoice from its sample data, then as a PDF and as an email, without starting the app | ✅     |

### Implementation References

- **Verb**: `src/cli/commands/render.ts`
- **Render road**: the same template renderer the `document/*` and `email/send` handlers call — never a second copy
- **Manual**: `src/cli/commands/render.docs.md`
