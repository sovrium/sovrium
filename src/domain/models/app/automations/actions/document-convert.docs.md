# Convert to PDF

> Turn a Word, Excel, PowerPoint or OpenDocument file, an HTML page or a picture into a PDF, and keep it for the next step or a record.

Use when the person asks: "send the contract as a PDF, not as Word", "convert the uploaded spreadsheet to PDF", "turn the scanned photo into a PDF".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: contracts
    fields:
      [
        { id: 1, name: reference, type: single-line-text },
        { id: 2, name: draft, type: single-attachment },
        { id: 3, name: signed_pdf, type: single-attachment },
      ]
automations:
  - name: contract-to-pdf
    trigger: { type: record, table: contracts, events: [create] }
    actions:
      - name: toPdf
        type: document
        operator: convert
        props:
          input: { record: { table: contracts, id: '{{trigger.data.id}}', field: draft } } # or { step: fillContract }
          output:
            filename: 'contract-{{trigger.data.reference}}.pdf'
            attachTo: { table: contracts, record: '{{trigger.data.id}}', field: signed_pdf }
```

Where the file goes follows **Generated File Output**. Filling a Word template first: **Word & Workbooks**.

## Constraints

- Word, Excel, PowerPoint and OpenDocument go through the office engine (`OFFICE_*` variables); HTML through the browser engine; PNG, JPEG or WebP pictures with no engine. The type is `inputType` when set (`docx`, `xlsx`, `pptx`, `odt`, `ods`, `odp`, `html` or `image`), else the stored content type, else the file name's extension. HTML with no renderer fails `renderer_unavailable`.
- `office_unavailable`: no office engine; the error names the variable. `render_timeout`: past `OFFICE_TIMEOUT_MS`.
- `office_conversion_failed`: the engine refused the file, answered something that is not a PDF, or (with a local LibreOffice) a PDF over 100 MiB.
- `unsupported_input`: nothing converts the file; the error lists the accepted types. RTF is not accepted. A PNG or WebP above 50 million pixels fails with the same code, naming its size: resize it first.
- Linked files and fetching field codes are removed before the file leaves Sovrium. Nothing in the file is templated.
- In a run started by hand, an input file she may not download reads `Resource not found`.

## Prove it live

Create a contract with a Word draft: the run history shows `toPdf` with `contentType: application/pdf` and `pages`, and `signed_pdf` holds `contract-<reference>.pdf`.
