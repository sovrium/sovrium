# Word & Workbooks

> Fill a Word or Excel template with your data, or write an Excel workbook from rows, inside Sovrium with no office engine.

Use when the person asks: "fill our contract template in Word for each new client", "export this month's orders to Excel", "fill the quote spreadsheet with the quote lines".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
assets: [{ path: templates/contract.docx }]
automations:
  - name: client-paperwork
    trigger: { type: manual, requiredRole: admin }
    actions:
      - name: fillContract
        type: document
        operator: generateDocx # a Word template
        props:
          template: { asset: templates/contract.docx } # a file shipped with the config
          data: { client: '{{trigger.data}}' }
          output: { filename: contract.docx }
      - name: exportOrders
        type: document
        operator: generateXlsx # rows to a workbook
        props:
          data: '{{trigger.data.orders}}' # a list of rows
          sheetName: Orders
          output: { filename: orders.xlsx, key: exports/orders.xlsx }
```

Templates, data and where the file goes follow **Document Actions** and **Generated File Output**. To turn the file into a PDF: **Convert to PDF**.

## Constraints on Word

- `generateDocx` fills a `.docx` template with the same tags as every template. `{{#each lines}}` in a row's first cell and `{{/each}}` in its last repeat the row. `{{#if}}` blocks in their own paragraphs keep or remove them. Headers and footers are filled too.
- The `.docx` template is `{ asset: <path> }` or `{ key, bucket? }`; an `inline` template is refused.
- A block tag must open and close in the same cell, row or run of paragraphs.
- Partials and `qrcode` fail the step. A file that is not a Word document, or carries macros, fails and writes nothing.
- Only `http`, `https` and `mailto` links survive; linked files and embedded sources are removed.

## Constraints on workbooks

- Without `template`, `generateXlsx` writes `data` (one sheet, named by `sheetName`) or `sheets` (several); `columns` picks, orders and labels the fields. Both `data` and `sheets`, or neither, is refused. An object, array or invalid date cell fails, naming the sheet and the cell.
- A cell keeps its type (string, number, boolean or date) when read back with `file/parseXlsx`.
- With `template: { asset: templates/quote.xlsx }`, it fills a workbook designed in Excel: a cell holding one tag keeps its value's type; a `{{#each}}` row repeats, keeping its styles, and widens the formulas over it (`SUM(D5:D5)` becomes `SUM(D5:D7)`). `sheets`, `columns`, `sheetName` or a list of rows beside a template is refused. A template that is not a workbook fails.
- `file/generateXlsx` is refused: move `filename` and `destination` into `output: { filename, key }`.

## Prove it live

Run it: the run history shows `exportOrders` with `{ key: exports/orders.xlsx, size }`, and `file/parseXlsx` on that key reads `total` back as a number.
