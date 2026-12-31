# Action Types: Document Actions

> **Feature Area**: Automations - Document Actions
> **Schema**: `src/domain/models/app/automations/actions/document/index.ts`
> **Decisions**: DEC-325 (the family), DEC-326 (what it replaces), DEC-327 (`assets`), DEC-328 (shared contracts), DEC-329 (templating), DEC-331 (engines), DEC-355 (outputs, file references, the Gotenberg sandbox), DEC-353 (`<noscript>`, SVG size limit); engine architecture in ADR-040.

## Overview

The `document` family generates a document from a **template** and **data**: a PDF from HTML, an image from SVG or HTML, a Word document from a `.docx` template, and a spreadsheet from rows. It does the job of a "copy a Google Doc, replace its text, export it to PDF, store the file id on a record" script, written as configuration, with the template versioned beside the config and the output written into the app's own storage.

`document/*` generates; `pdf/*` manipulates an existing PDF ([pdf.md](pdf.md)); `file/*` stores, moves and converts ([file.md](file.md)). A config naming `file/generatePdf` or `file/generateXlsx` is refused, and the refusal names the `document` operator to use.

### Shared behaviour

Every operator in the family takes the same three props, described once here and specified once in [Document Output](#us-automations-actions-document-output-document-output):

| Prop       | Shape                                                               | Meaning                                                                                                                                                                                                                       |
| ---------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `template` | `{ asset: <path> }` \| `{ key, bucket? }` \| `{ inline: <string> }` | Where the template is read from: a private file declared in `assets` (shipped with the config), a file in a bucket (uploaded at run time), or text written in the config. Binary templates (`.docx`) take the first two only. |
| `data`     | an object                                                           | The template's whole context. Its values are resolved like any prop (`'{{steps.fetchOrder.result}}'` stays an object or array), then the template reads them by name: `{{customer.name}}`.                                    |
| `output`   | `{ filename, bucket?, key?, ifExists?, attachTo? }`                 | Where the file is written — see the output rules below.                                                                                                                                                                       |

**A template sees `data` and nothing else.** It is rendered by the action, with escaping on, after the run's own template pass has resolved `data`; the run's pass never touches the template text. So `{{trigger.data.name}}` written inside a template renders empty — pass it through `data` instead. That separation is what lets a value from a webhook or a form land in a rendered page as text and never as markup.

**Escaping follows the output**, never the author: HTML and SVG templates escape HTML, `.docx` parts escape XML, plain text escapes nothing. Raw HTML from data goes through `{{{safeHtml value}}}` only, which sanitizes it.

**Output rules** (the result is `{ key, bucket?, filename, contentType, size, pages? }`, usable downstream as a `{ step: <name> }` input):

- **Neither `bucket` nor `attachTo`** → the file is temporary: it is written under `tmp/automations/`, belongs to no bucket, is reachable by no HTTP route, and the temporary-file sweep removes it after `STORAGE_TEMP_CLEANUP_AFTER`. A `key` is placed under that prefix too: `key: exports/latest.xlsx` writes `tmp/automations/exports/latest.xlsx`, so a temporary file can never land where the sweep and the erasure road do not look.
- **`attachTo: { table, record, field, mode? }`** → the file is written into the attachment field of that record, in **the field's bucket** (the built-in `system` bucket when the column names none). `mode` is `replace` (default for `single-attachment`) or `append` (default for `multiple-attachments`). A replaced file is deleted unless another record still names it — in any table, in a single-attachment cell or in a multiple-attachments list. An attached file is erased with its record.
- **`bucket`** names the bucket of the `attachTo` field and nothing else: one that differs from the field's is refused by `validate`, and **a `bucket` without `attachTo` is refused by `validate`** too. A file in a bucket that belongs to no record has nobody it can be exported to or erased for, so a generated file is either attached to a record or temporary.
- **`ifExists`** (when a file already sits at the key): `overwrite` (default) | `suffix` (`name-1.ext`, `name-2.ext`, … up to `name-1000.ext`; past that the step fails naming the limit) | `skip` (keep the existing file and return it — and, with `attachTo`, attach it when the run acts for a person who may download it; a run acting for nobody attaches only files it wrote itself, so its `skip` fails the step with the attachment refusal, `-014`) | `fail`. `overwrite` replaces only a file **this automation** generated: an existing file a person uploaded, or another automation generated, fails the step and is kept. An automation is known by its name: renamed, it no longer owns the files it generated under its old name, so the first run after a rename that meets one of them fails the step and keeps the file — delete the old file, or write under a new key.

### Engines

What runs inside the binary needs no configuration: SVG → image, `.docx` fill, `.xlsx` writing. HTML rendering needs a browser: `RENDERER_PROVIDER` (`webview`, the default when a Chrome, Chromium or Edge is found; `gotenberg`; `off`), with `RENDERER_CHROME_PATH` (a local executable) or `RENDERER_CDP_URL` (a running headless browser). On the desktop app that is the user's installed Chrome or Edge; with none, HTML rendering is off. An action that needs an engine that is off **fails its step with `renderer_unavailable`, naming the variable to set** — it never falls back to a degraded output.

Limits, each a typed failure naming the limit: `RENDERER_TIMEOUT_MS` (default 30 000), `RENDERER_MAX_PAGES` (200), `RENDERER_MAX_OUTPUT_BYTES` (50 MB), `RENDERER_CONCURRENCY` (2 renders in flight per process; the rest queue).

**A browser that dies while starting is retried once (DEC-418).** With `RENDERER_PROVIDER=webview`, each HTML render launches a fresh view on Chrome, and Chrome can die as it starts ("Chrome process closed the pipe"), under load or right after a previous render session closed. The render makes at most two attempts: a transient launch failure is retried after a short pause, inside the same `RENDERER_TIMEOUT_MS` budget (the retry gets only what is left of it, and none starts when too little is left) and under the same `RENDERER_CONCURRENCY` permit. A failure that names the browser sandbox is never retried — a sandbox that cannot start fails the same way every time, and the operator needs the `RENDERER_NO_SANDBOX` hint at once — and neither is `render_timeout`, `render_limit_exceeded` or any other failure. Pinned by the unit tests in `src/infrastructure/export/renderer-launch-retry.test.ts` (an injected launcher that fails once then starts, one that names the sandbox, one that keeps dying, one that spends the budget); no E2E spec can make Chrome die on cue.

### The render sandbox

A template is the author's; the data in it is not. Every HTML render: runs with scripts disabled; resolves sub-resources from `assets` or inline `data:` only; refuses `file://` always; refuses every other URL unless the action sets `allowRemoteAssets: true`, in which case the engine — never the browser — fetches it through the same guarded egress as every outbound call (private-network targets refused unless the operator allows them); renders header and footer as escaped template output. An SVG render never fetches anything.

With `RENDERER_PROVIDER=gotenberg` the engine cannot watch the browser's requests, so the document itself is made inert before it is sent: every `<meta http-equiv>` other than the policy Sovrium adds, every `<link>` that loads something, every CSS `@import` and every CSS `url()` that is not a `data:` URI are removed, and the Content-Security-Policy is placed before the first byte of the template's own content. A template read from a bucket — which anyone allowed to write to that bucket could have replaced — therefore cannot make the renderer reach the network, whether by redirecting the page, importing a stylesheet or loading a background image. Inline `data:` images and inline styles still render.

Whatever the provider, every `<noscript>` element is removed from the HTML before it reaches the engine (DEC-353). Scripts never run, so a browser would otherwise render a `<noscript>` element's content as ordinary markup — including a `<meta http-equiv>` or a `<link>` placed inside one. The removals above are therefore complete: no element survives that could redirect the page or make it load something.

An SVG is rasterised only within the image limits (DEC-353): an SVG whose declared or computed size exceeds 16,384 pixels on a side, or 40 megapixels in all, is refused before anything is drawn, with `render_limit_exceeded` naming the limit.

---

## US-AUTOMATIONS-ACTIONS-DOCUMENT-GENERATE-PDF: Generate PDF Action

**As a** developer,
**I want to** configure a document generatePdf action that renders an HTML template filled with my data into a real PDF,
**so that** automations issue invoices, contracts and label sheets with the page size, margins, headers, footers and page numbers a printed document needs.

### Configuration

```yaml
automations:
  - name: issue-invoice
    trigger:
      type: record
      table: invoices
      events: [create]
    actions:
      - name: fetchLines
        type: record
        operator: list
        props:
          table: invoice_lines
      - name: renderInvoice
        type: document
        operator: generatePdf
        props:
          template: { asset: templates/invoice.html }
          data:
            invoice: '{{trigger.data}}'
            lineItems: '{{steps.fetchLines.result}}'
          pageSize: A4
          orientation: portrait
          margins: { top: 20mm, right: 15mm, bottom: 20mm, left: 15mm }
          header: { inline: '<div style="font-size:9px">{{invoice.customer}}</div>' }
          footer:
            { inline: '<div style="font-size:9px">Page {{pageNumber}} of {{totalPages}}</div>' }
          output:
            filename: 'invoice-{{trigger.data.number}}.pdf'
            attachTo: { table: invoices, record: '{{trigger.data.id}}', field: pdf }
```

`pageSize` is `A3`, `A4` (default), `A5`, `Letter` or `Legal`; `orientation` is `portrait` (default) or `landscape`; each margin is a CSS length (`mm`, `cm`, `in`, `px`). `header` and `footer` are templates rendered with the same `data`, plus `{{pageNumber}}` and `{{totalPages}}`, which the engine fills on every page.

### Acceptance Criteria

| Spec ID                                               | Criterion                                                                                                                                                                                                                                                       | Status |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-001        | An inline HTML template filled from `data` becomes a PDF whose text carries the values, and the result reports its content type and page count                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-002        | `pageSize` and `orientation` set the size of every page                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-003        | `margins` move the content away from the page edges by the declared lengths                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-004        | Content longer than one page flows onto further pages, and `pages` in the result equals the page count of the stored file                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-005        | `header` and `footer` appear on every page, and `pageNumber` and `totalPages` print the right numbers on each one                                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-006        | A value from `data` that contains markup is printed as text, and an image it names is never requested                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-007        | A script in the template never runs, while the template's own content still renders                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-008        | A remote stylesheet or image in the template is never requested unless `allowRemoteAssets` is set                                                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-009        | With `allowRemoteAssets`, a remote image is fetched through the guarded egress, which refuses a private-network address unless the operator allows it                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-010        | A template stored in a bucket and named by `key` renders like an inline one                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-011        | With no renderer configured the step fails with `renderer_unavailable` naming the variable to set, and no file is written                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-012        | A document longer than `RENDERER_MAX_PAGES` fails the step with `render_limit_exceeded` naming the limit, and no file is written                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-013        | A render slower than `RENDERER_TIMEOUT_MS` fails the step with `render_timeout` naming the limit                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-014        | A config still using `file/generatePdf` is refused by `validate`, which names `document/generatePdf` and its `output` prop instead of an unknown-value error                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-015        | With `RENDERER_PROVIDER=gotenberg`, a template read from a bucket that redirects the page, imports a stylesheet before a late `<head>` or loads a CSS background reaches no address on the network, while its own text and an inline `data:` image still render | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-016        | HTML sent to a rendering engine never contains a `<noscript>` element, whatever the provider, so nothing inside one can redirect the page or load a resource                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-017        | With `allowRemoteAssets` a remote image whose host name resolves to a private address is refused like a private address                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-REGRESSION | A developer issues a paginated invoice from an HTML template, with data that cannot inject markup or reach the network                                                                                                                                          | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/document/generate-pdf.ts`
- **Shared contracts**: `src/domain/models/app/automations/actions/document/shared.ts`

---

## US-AUTOMATIONS-ACTIONS-DOCUMENT-GENERATE-IMAGE: Generate Image Action

**As a** developer,
**I want to** configure a document generateImage action that renders an SVG or HTML template filled with my data into a PNG, JPEG or WebP image,
**so that** automations produce badges, certificates, social cards and chart images without an external design tool.

### Configuration

```yaml
automations:
  - name: render-badges
    trigger:
      type: webhook
      method: POST
    actions:
      - name: renderBadge
        type: document
        operator: generateImage
        props:
          template: { asset: templates/badge.svg }
          data:
            attendee: '{{trigger.data}}'
          format: png
          width: 1200
          output:
            filename: 'badge-{{trigger.data.id}}.png'
            attachTo: { table: attendees, record: '{{trigger.data.id}}', field: badge }
```

An **SVG** template is rendered inside the binary and needs no engine; an **HTML** template is rendered by the browser engine (`RENDERER_*`) at a `width` × `height` viewport. Which one a template is comes from `templateType` (`svg` | `html`) when set, else from the asset's kind or the key's extension, else — for an inline template — from its first element (`<svg` means SVG). `format` is `png` (default), `jpeg` or `webp`; `quality` (1–100) applies to the last two. For an SVG, `width` or `height` alone scales the image and keeps its proportions; neither keeps the SVG's own size.

### Acceptance Criteria

| Spec ID                                                 | Criterion                                                                                                                                                          | Status |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-001        | An SVG template filled from `data` renders to a PNG at the SVG's own size, with no renderer configured                                                             | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-002        | `format: jpeg` and `format: webp` store an image encoded in that format, under its content type                                                                    | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-003        | A `width` alone scales an SVG render and keeps its proportions, and the result reports the final width and height                                                  | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-004        | A value containing `&`, `<` or `>` renders in an SVG template instead of breaking it                                                                               | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-005        | An image an SVG template links to on the network is never requested                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-006        | An HTML template renders through the browser engine at the declared `width` × `height`                                                                             | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-007        | An HTML template with no renderer configured fails with `renderer_unavailable`, while an SVG template in the same app still renders                                | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-008        | An SVG larger than 16,384 pixels on a side or 40 megapixels in all is refused with `render_limit_exceeded` before it is rasterised, and no file is written         | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-009        | A render a code step calls without an `output` fails the step naming `output`, and nothing is written under a default name; the same call with an `output` renders | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-REGRESSION | A developer produces event badges from an SVG template and a social card from an HTML template                                                                     | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/document/generate-image.ts`

---

## US-AUTOMATIONS-ACTIONS-DOCUMENT-GENERATE-DOCX: Generate DOCX Action

**As a** developer,
**I want to** configure a document generateDocx action that fills a Word template with my data,
**so that** a contract, a letter or a label sheet designed in Word by the business team is produced from a record, with its loops and conditions, without a Google Docs script.

### Configuration

```yaml
automations:
  - name: fill-contract
    trigger:
      type: webhook
      method: POST
    actions:
      - name: fillContract
        type: document
        operator: generateDocx
        props:
          template: { asset: templates/contract.docx }
          data:
            client: '{{trigger.data}}'
            lineItems: '{{steps.fetchLines.result}}'
          output:
            filename: 'contract-{{trigger.data.reference}}.docx'
            attachTo: { table: contracts, record: '{{trigger.data.id}}', field: document }
```

A `.docx` template uses the same tags as every template: `{{client.name}}`, `{{#each lineItems}}…{{/each}}` around a table row or a paragraph (the row or paragraph repeats per item), and `{{#if client.vip}}…{{/if}}` around paragraphs to keep or drop them. A tag Word split across several formatting runs is still recognised. Every XML part that carries text is filled — the body, headers and footers. Values are XML-escaped, so `Dupont & Fils` never corrupts the file. The fill runs inside the binary; no engine is needed. To get a PDF, convert the result with [`document/convert`](document/convert.md).

### Acceptance Criteria

| Spec ID                                                | Criterion                                                                                                | Status |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEDOCX-001        | A `.docx` template stored in a bucket is filled from `data` into a Word document that carries the values | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEDOCX-002        | A tag Word split across several formatting runs is still filled                                          | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEDOCX-003        | `{{#each}}` around a table row repeats the row once per item, in order                                   | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEDOCX-004        | `{{#if}}` around a paragraph keeps it when the value is true and removes it when false                   | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEDOCX-005        | A value containing `&`, `<` or `>` is escaped, so the output stays a well-formed Word document           | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEDOCX-006        | Tags in the page header and footer are filled as well as tags in the body                                | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEDOCX-007        | A template that is not a Word document fails the step naming the template, and no file is written        | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEDOCX-REGRESSION | A developer produces a client contract with its line items from a Word template                          | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/document/generate-docx.ts`
- **Container code reused**: the stored-ZIP reader and writer behind `file/compress` and `file/parseXlsx`

---

## US-AUTOMATIONS-ACTIONS-DOCUMENT-GENERATE-XLSX: Generate XLSX Action

**As a** developer,
**I want to** configure a document generateXlsx action,
**so that** automations can hand a spreadsheet user a real `.xlsx` workbook — typed cells, named tabs and chosen columns — instead of a CSV they have to re-import.

The step writes a minimal OOXML package (content types, relationships, one worksheet part per sheet, a shared-string table, a styles part only when a date cell forces one), and `data` (one sheet) and `sheets` (many) are mutually exclusive. The workbook follows the family's output rules. Filling an existing `.xlsx` template is a mode of the same operator: [document/xlsx-template.md](document/xlsx-template.md).

### Configuration

```yaml
automations:
  - name: export-workbook
    trigger:
      type: webhook
      method: POST
    actions:
      - name: exportWorkbook
        type: document
        operator: generateXlsx
        props:
          sheets:
            - name: Customers
              data: '{{steps.fetchCustomers.result}}'
              columns:
                - { field: name, header: Customer }
                - { field: country, header: Country }
            - name: Invoices
              data: '{{steps.fetchInvoices.result}}'
          output:
            filename: 'quarterly-{{currentDateTime}}.xlsx'
            key: exports/quarterly/latest.xlsx
```

### Acceptance Criteria

| Spec ID                                                | Criterion                                                                                                                    | Status |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEXLSX-001        | Writes a real OOXML package at `output.key`: a ZIP container carrying the parts an `.xlsx` consumer requires                 | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEXLSX-002        | Values survive a `generateXlsx` → `parseXlsx` round-trip with their types intact, not flattened to strings                   | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEXLSX-003        | Honours an explicit `columns` selection and its `header` labels, and an undeclared key never becomes a cell                  | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEXLSX-004        | The `sheets[]` form emits every declared worksheet, under its declared `name`, in declaration order                          | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEXLSX-005        | A config still using `file/generateXlsx` is refused by `validate`, which names `document/generateXlsx` and its `output` prop | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-GENERATEXLSX-REGRESSION | A developer exports a typed, multi-sheet workbook and reads it back                                                          | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/document/generate-xlsx.ts`
- **Sibling**: `US-AUTOMATIONS-ACTIONS-FILE-PARSEXLSX` (the reader this writer round-trips against)

---

## US-AUTOMATIONS-ACTIONS-DOCUMENT-OUTPUT: Document Output

**As a** developer,
**I want to** say in one `output` prop where a generated document goes — a temporary file, a bucket, or a record's attachment field —
**so that** every generated file is governed by the same permissions, lifecycle and erasure as the files people upload, and never overwrites one of them.

The rules are in [Shared behaviour](#shared-behaviour) above. They are specified once, through `document/generateImage` with an SVG template (it needs no engine), and hold for every operator of the `document` and `pdf` families, which write through the same writer.

### Acceptance Criteria

| Spec ID                                            | Criterion                                                                                                                                                                                                                                                                                                                                                            | Status |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-001          | With neither `bucket` nor `attachTo`, the file is temporary: it sits under `tmp/automations/`, belongs to no bucket and no route serves it                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-002          | An `output.bucket` without `attachTo` is refused by `validate`, which names the step and says to attach the file to a record or drop the bucket                                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-003          | `output.key` with `attachTo` writes the file at exactly that key, in the field's bucket                                                                                                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-004          | A second run writing the same key replaces the file by default, and `ifExists: fail` fails the step and keeps the first file                                                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-005          | `ifExists: suffix` keeps both files under numbered names, and `ifExists: skip` keeps the first file and returns it                                                                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-006          | `attachTo` puts the file in a record's attachment field, in the bucket that field is bound to                                                                                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-007          | On a multiple-attachments field `append` adds the file beside the existing ones, while `replace` swaps them and the replaced file is deleted                                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-008          | `attachTo` together with a `bucket` other than the field's is refused by `validate`, which names both buckets                                                                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-009          | A generated file attached to a record is deleted when the record is purged                                                                                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-010          | A generated file never overwrites a file a person uploaded: the step fails and the upload is unchanged                                                                                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-011          | A temporary output's `key` is written under `tmp/automations/`, and nothing is written at the bare key                                                                                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-012          | `ifExists: overwrite` never replaces a file another automation generated: the step fails naming the key and the other automation's file is kept                                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-013          | `replace` keeps a replaced file that another record still names, in another table or in a multiple-attachments list, and deletes one nobody names                                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-014          | `ifExists: skip` with `attachTo` keeps the file already at the key without writing it again, and a run acting for nobody does not attach a file an earlier run generated: the step fails with the attachment refusal and the record is unchanged                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-015          | `ifExists: suffix` fails the step naming the limit once every numbered name up to 1000 is taken, and no file is written or attached                                                                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-016          | Purging a record keeps a generated file another record still names, in another table or in a multiple-attachments list, and deletes one nobody names                                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-REGRESSION   | A developer routes generated badges to records and to temporary storage, and none of them overwrites a person's upload or a file another record still names                                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-REGRESSION-2 | A webhook run attaches only the badge it wrote itself                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-017          | A run someone started by hand attaches a generated file only to a record she may change: a record she may not read, one she may not change, and one that does not exist fail the step alike with `Resource not found`, and nothing is written, attached or deleted                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-REGRESSION-3 | A member reprints badges by hand, and only into the records she may change                                                                                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-018          | A run someone started by hand whose output `key` a file already holds fails with `Resource not found`, whichever bucket holds that file and whoever wrote it, and nothing is written or attached; an admin who started it reads why                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-REGRESSION-4 | A member reprints a badge by hand at a key, and a taken key tells her nothing about the file there                                                                                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-019          | A run someone started by hand replaces or reuses (`ifExists: overwrite` or `skip`) a generated file only when that very run wrote it: a file an earlier run of the same automation wrote, the starter's own earlier run included, fails with `Resource not found`, and nothing is written or attached; an admin who started it, and a run nobody started, replace it | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-REGRESSION-5 | A member reprints a badge by hand, and never over a badge an earlier run printed                                                                                                                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-020          | A run someone started by hand writes no output at a `key` that holds a stored object the catalog does not record, whatever `ifExists` says (`fail` included), and answers `Resource not found`; the object is unchanged and nothing is attached, and an admin who started it writes as a run nobody started does                                                     | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-021          | `ifExists: suffix` skips a numbered name the store already holds (an object the catalog does not record, or another spelling of a stored key, included) and writes at the next name nothing holds; the object at the skipped name is unchanged, in every run                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-022          | A generated image that replaces another is never served from a resized or converted version of the image it replaced: a file deleted by `attachTo` replace answers `404` in every size, and a file written over at the same `key` is served in every size from the new image                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-REGRESSION-6 | A numbered badge never lands on an object the store already holds                                                                                                                                                                                                                                                                                                    | ✅     |

### `attachTo` in a run started by hand (`-017`)

`attachTo` writes the record it names by id, for every `document/*` operator and every `pdf/*` operator with an `output`. For a run started by hand, the record write `attachTo` makes is checked as a `record/update` of that one field is, before the file is written: a record she may not read, may not change, or that does not exist fails the step with the generic refusal, and nothing is written, attached or deleted. A run nobody started writes as the app.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/document/shared.ts` (`DocumentOutputSchema`)
- **Write path**: `uploadArtifactTo` (`action-handlers/file/support.ts`), `resolveFieldBucket` (`buckets/field-bucket.ts`), the record attachment purge
- **Stories of the family in their own files**: [document/convert.md](document/convert.md) (`document/convert`), [document/xlsx-template.md](document/xlsx-template.md) (the template-fill mode of `document/generateXlsx`), [document/social-card.md](document/social-card.md) (`preset: og` on `document/generateImage`), and the templating helpers, partials and translations every operator renders with ([../templating/](../templating/helpers.md))
