# Word, Workbooks & Conversion

> Fill a Word or Excel template, write a workbook from rows, or convert an office file, an HTML page or a picture to PDF.

`generateDocx` fills a `.docx` template with the same tags as every template, inside Sovrium, with no engine.

```yaml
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

`{{#each lines}}` in a row's first cell and `{{/each}}` in its last repeat the row. `{{#if}}` blocks in their own paragraphs keep or remove them. Headers and footers are filled too.

:::details When a Word template is refused or cleaned

- A block tag must open and close in the same cell, row or run of paragraphs.
- Partials and `qrcode` fail the step. A file that is not a Word document, or carries macros, fails and writes nothing.
- Only `http`, `https` and `mailto` links survive; linked files and embedded sources are removed.

:::

## Workbooks

`generateXlsx` writes a workbook from rows: `data` for one sheet (named by `sheetName`), or `sheets` for several. `columns` picks, orders and labels the fields.

```yaml
- name: exportOrders
  type: document
  operator: generateXlsx
  props:
    data: '{{steps.fetchOrders.result}}'
    sheetName: Orders
    output:
      filename: 'orders-{{trigger.data.month}}.xlsx'
      key: exports/orders.xlsx
```

A cell keeps its type (string, number, boolean or date) when read back with `file/parseXlsx`.

### Filling a workbook template

With `template`, `generateXlsx` fills a workbook designed in Excel. A cell holding one tag keeps its value's type; a `{{#each}}` row repeats, keeping its styles, and widens the formulas over it (`SUM(D5:D5)` becomes `SUM(D5:D7)`).

```yaml
- name: fillQuote
  type: document
  operator: generateXlsx
  props:
    template: { asset: templates/quote.xlsx }
    data:
      quote: '{{trigger.data}}'
      lines: '{{steps.fetchLines.result}}'
    output: { filename: 'quote-{{trigger.data.number}}.xlsx' }
```

:::details When a workbook step is refused

- Without a template: both `data` and `sheets`, or neither. An object, array or invalid date cell fails, naming the sheet and the cell.
- With a template: `sheets`, `columns`, `sheetName` or a list of rows. A template that is not a workbook fails.
- `file/generateXlsx` is refused: move `filename` and `destination` into `output: { filename, key }`.

:::

## Converting a file to PDF

`convert` turns a file into a PDF: Word, Excel, PowerPoint and OpenDocument through the office engine (`OFFICE_*`), HTML through the browser engine, and PNG, JPEG or WebP pictures with no engine.

```yaml
- name: toPdf
  type: document
  operator: convert
  props:
    input: { step: fillContract }
    output:
      filename: 'contract-{{trigger.data.reference}}.pdf'
      attachTo: { table: contracts, record: '{{trigger.data.id}}', field: signed_pdf }
```

:::details When a conversion fails

- `office_unavailable`: no office engine; the error names the variable. `render_timeout`: past `OFFICE_TIMEOUT_MS`.
- `office_conversion_failed`: the engine refused the file, answered something that is not a PDF, or (with a local LibreOffice) a PDF over 100 MiB.
- `unsupported_input`: nothing converts the file; the error lists the accepted types. RTF is not accepted.
- Linked files and fetching field codes are removed before the file leaves Sovrium. Nothing in the file is templated.

:::
