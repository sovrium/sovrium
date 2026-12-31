# Action Type: Document Convert

> **Feature Area**: Automations - Document Actions
> **Schema**: `src/domain/models/app/automations/actions/document/convert.ts`
> **Decisions**: DEC-356 (this operator), DEC-353 (the conversion hardening rules), DEC-331 (the `OFFICE_*` and `RENDERER_*` families), DEC-328 (shared contracts); engines in ADR-040 (D3, D8 rule 7, Appendix A)
> **Family**: [document.md](../document.md) — the generation operators and the output rules this one shares

## US-AUTOMATIONS-ACTIONS-DOCUMENT-CONVERT: Document convert

**As a** developer,
**I want to** configure a document convert action that turns a Word, Excel, PowerPoint, OpenDocument, HTML or image file into a PDF,
**so that** the contract a business team filled in Word, the quote a sales person built in Excel or a scanned receipt reaches the client as a PDF, the way the "export as PDF" step of a Google Drive script did.

### Overview

`document/convert` takes one file — any [file reference](../document.md#shared-behaviour): a `{ step }` of a previous step, a key, `{ key, bucket }`, `{ asset }` or `{ record }` — and writes a PDF through the family's `output` rules. Nothing is templated: the file is converted as it is. To fill a Word template first, chain `document/generateDocx` and convert its `{ step }`.

| The input is                                | Converted by                                                                  | Needs                                                        |
| ------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `docx`, `xlsx`, `pptx`, `odt`, `ods`, `odp` | the office engine                                                             | `OFFICE_PROVIDER` (`gotenberg` + `OFFICE_URL`, or `soffice`) |
| `html`                                      | the browser engine, in the render sandbox                                     | `RENDERER_*`                                                 |
| a PNG, JPEG or WebP image                   | the binary, one page per picture laid out as `pdf/fromImages` does by default | nothing                                                      |

The type comes from `inputType` when set, else from the stored content type, else from the file name's extension.

**The office engine is never asked to fetch anything.** A Word, Excel or PowerPoint file can carry linked images, `INCLUDETEXT` / `INCLUDEPICTURE` field codes or OLE objects that make LibreOffice open a URL. Before the file leaves the engine, those external relationships and fetching field codes are removed — the same cleaning `document/generateDocx` applies — and web and mail hyperlinks are kept, since a PDF reader only shows them. The recommended sidecar also runs on a network with no outbound route (ADR-040 Appendix A), so a file that slipped through still reaches nothing.

**Hardening rules (DEC-353).** These hold whatever the input and whoever supplied it:

- **The engine works on a fixed internal file name.** The file reaches the office engine — and, with `soffice`, the local disk — under a name Sovrium chooses, never the name it was stored or generated under. The extension is the only part of the type that travels.
- **Every OOXML and OpenDocument input is cleaned**, not only Word: external relationships of a `.docx`, `.xlsx` or `.pptx`, and `xlink:href` targets of an `.odt`, `.ods` or `.odp` that point outside the package, are removed; web and mail links stay.
- **RTF is not accepted.** It cannot be cleaned the way a package can, so an `.rtf` file fails with `unsupported_input` and never reaches the engine.
- **`OFFICE_PROVIDER=soffice` has no outbound network barrier.** It runs LibreOffice on the Sovrium host, with the host's network. The manual says so and recommends it for files the operator trusts only; the Gotenberg sidecar on an isolated network is the road for files from anyone else.
- **At most `OFFICE_CONCURRENCY` conversions run at once** per process; the others wait their turn, so a burst of conversions cannot exhaust the host.

**An HTML file is rendered, not templated**: `{{ }}` in it prints as written, its scripts never run, and it loads sub-resources from `assets` and inline `data:` URLs only.

### Configuration

```yaml
automations:
  - name: send-signed-contract
    trigger:
      type: record
      table: contracts
      events: [update]
    actions:
      - name: toPdf
        type: document
        operator: convert
        props:
          input:
            record: { table: contracts, id: '{{trigger.data.id}}', field: draft }
          output:
            filename: 'contract-{{trigger.data.reference}}.pdf'
            attachTo: { table: contracts, record: '{{trigger.data.id}}', field: signed_pdf }
```

### Engines and errors

| When                                                                     | The step fails with                                                                                                                               |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| An office file and no `OFFICE_PROVIDER`                                  | `office_unavailable: converting Office files needs an office engine; set OFFICE_PROVIDER (gotenberg with OFFICE_URL, or soffice)`                 |
| `OFFICE_PROVIDER=soffice` and no LibreOffice found                       | `office_unavailable: OFFICE_PROVIDER=soffice found no LibreOffice; set OFFICE_SOFFICE_PATH to its soffice binary`                                 |
| The engine takes longer than `OFFICE_TIMEOUT_MS` (120 000)               | `render_timeout: the conversion took longer than OFFICE_TIMEOUT_MS (<n> ms)`                                                                      |
| The engine refuses the file, or answers with something that is not a PDF | `office_conversion_failed: the office engine could not convert "<filename>"`                                                                      |
| A type nothing converts (a ZIP, an MP3)                                  | `unsupported_input: document/convert cannot convert <type> ("<filename>"); it converts docx, xlsx, pptx, odt, ods, odp, html, png, jpeg and webp` |
| A PNG or a WebP above 50 million pixels                                  | `unsupported_input: "<filename>" is <width> x <height> pixels, above the limit of 50 million pixels`                                              |
| An HTML file and no renderer                                             | `renderer_unavailable`, naming `RENDERER_PROVIDER`, as every HTML render                                                                          |

No file is written when the step fails.

### Acceptance Criteria

| Spec ID                                           | Criterion                                                                                                                                 | Status |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-001        | A Word document stored in a bucket is converted by the office engine into a PDF, and the result reports its content type and page count   | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-002        | A spreadsheet and a presentation reach the office engine under their own extension, so each is converted as what it is                    | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-003        | `inputType` names the type of a file whose name carries no extension                                                                      | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-004        | External relationships and fetching field codes are removed before the office engine receives a Word document, while its web links remain | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-005        | A document generated by a previous step is converted through its step reference                                                           | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-006        | An HTML file is converted by the browser engine, its tags printed as written, and the office engine is never called                       | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-007        | A script in a converted HTML file never runs, and a remote image it names is never requested                                              | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-008        | A PNG image becomes a one-page PDF holding the picture, with no engine configured                                                         | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-009        | With no office engine configured the step fails with `office_unavailable` naming `OFFICE_PROVIDER`, and no file is written                | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-010        | With `soffice` selected and no LibreOffice found the step fails with `office_unavailable` naming `OFFICE_SOFFICE_PATH`                    | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-011        | A conversion slower than `OFFICE_TIMEOUT_MS` fails the step with `render_timeout` naming the limit                                        | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-012        | A file the office engine refuses, or an answer that is not a PDF, fails the step with `office_conversion_failed` and no file is written   | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-013        | A file of a type nothing converts fails the step with `unsupported_input`, naming the type and the types it converts                      | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-014        | An office file always reaches the engine under a fixed internal file name, never the name it was stored or generated under                | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-015        | An OOXML or OpenDocument input always reaches the engine with its external links removed, while its web and mail links remain             | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-016        | An RTF file is never accepted: the step fails with `unsupported_input`, the office engine is never called and no file is written          | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-017        | No more than `OFFICE_CONCURRENCY` conversions run at once in one process; the others wait and then complete                               | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-REGRESSION | A developer converts a client contract, a quote and a scanned receipt into PDFs, and the office engine is never asked to fetch anything   | ✅     |

### How the specs reach an office engine

The end-to-end environment runs no Gotenberg. The specs start a **fake office engine** (`specs/fixtures/office.ts`): an HTTP server answering `POST /forms/libreoffice/convert` the way Gotenberg does, that records every file it receives and answers with a real PDF. That lets a spec assert both halves — what the engine was sent (the file name, the cleaned package) and what the step stored. The `soffice` road is specified only for its refusal (010), since no LibreOffice is installed where the suite runs; its conversion is covered by the adapter's own tests.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/document/convert.ts`
- **Office package cleaning**: `src/application/use-cases/automations/ooxml/ooxml-sanitize.ts`
- **Image road**: the `pdf/fromImages` layout (`pdf/image-page-layout-service.ts`)
- **Wire**: Gotenberg `POST /forms/libreoffice/convert`, multipart field `files`
