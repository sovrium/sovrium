# Document Actions

> Generate a PDF from an HTML template filled with your data, with page size, margins, header and footer, for the next step, an email or a record.

Use when the person asks: "make a PDF invoice when an order is paid", "attach the quote as a PDF to the client record", "add page numbers to the footer of the report".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: invoices
    fields:
      [
        { id: 1, name: number, type: single-line-text },
        { id: 2, name: pdf, type: single-attachment },
      ]
automations:
  - name: invoice-pdf
    trigger: { type: record, table: invoices, events: [create] }
    actions:
      - name: renderInvoice
        type: document
        operator: generatePdf
        props:
          template: { inline: '<h1>Invoice {{invoice.number}}</h1>' } # or { asset: templates/invoice.html }
          data: { invoice: '{{trigger.data}}' } # the template's whole context
          pageSize: A4
          margins: { top: 20mm, right: 15mm, bottom: 20mm, left: 15mm }
          footer:
            { inline: '<div style="font-size:9px">Page {{pageNumber}} of {{totalPages}}</div>' }
          output:
            filename: 'invoice-{{trigger.data.number}}.pdf'
            attachTo: { table: invoices, record: '{{trigger.data.id}}', field: pdf }
```

<!-- sovrium:options DocumentActionSchema -->

The `document` family also has `generateImage` (**Generated Images**), `generateDocx` and `generateXlsx` (**Word & Workbooks**) and `convert` (**Convert to PDF**). Where the file goes: **Generated File Output**.

## Constraints on the PDF

- `pageSize` is `A4` (default), `A3`, `A5`, `Letter` or `Legal`; `orientation` is portrait or landscape; `margins` take `mm`, `cm`, `in`, `pt` or `px`.
- `header` and `footer` are templates printed on every page, with `{{pageNumber}}` and `{{totalPages}}`.
- Other props: `locale`, `allowRemoteAssets` (**Generated Images** says what an HTML render may reach).

## Constraints on templates and data

- `template` is `{ asset: <path> }` (shipped with the config), `{ key, bucket }` (replaceable at run time, 10 MB at most) or `{ inline: '…' }`. An asset is declared in `assets` (`{ path: templates/invoice.html }`) and its file must exist with the content its kind says, or `sovrium validate` refuses it.
- `data` is the template's whole context: `{{trigger.data.name}}` inside a template renders empty, so pass it through `data`.
- Values are escaped for the output, so never add `escapeHtml`. Use `{{{safeHtml value}}}` for rich text. **Template Helpers** and **Document Template Helpers** list the helpers.
- A template that does not compile fails the step. A bucket template cannot call `regex`, `matchAll` or `log`.
- A picture comes from an asset, a stored file the config names, or a file this run produced; never a URL, and never a key from the request. It is read up to 100 MiB.
- In a run started by hand, a template or input file she may not download reads `Resource not found`.

## Prove it live

Create an invoice: the run history shows `renderInvoice` with `{ key, filename, contentType, size, pages }`, and the record's `pdf` field holds `invoice-<number>.pdf`.
