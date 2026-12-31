# Action Type: Document Generate XLSX — Template Fill

> **Feature Area**: Automations - Document Actions
> **Schema**: `src/domain/models/app/automations/actions/document/generate-xlsx.ts`
> **Decisions**: DEC-357 (the template-fill mode), DEC-325 and DEC-326 (one operator, moved from `file/*`), DEC-329 (templating)
> **Family**: [document.md](../document.md) — `US-AUTOMATIONS-ACTIONS-DOCUMENT-GENERATE-XLSX`, the from-data mode of the same operator

## US-AUTOMATIONS-ACTIONS-DOCUMENT-XLSX-TEMPLATE: XLSX template fill

**As a** developer,
**I want to** configure a document generateXlsx action that fills a spreadsheet my finance team designed in Excel, with `{{ }}` cells and repeating rows,
**so that** a quote, a price list or a monthly report keeps its layout, formats and totals while its numbers come from the app's records.

### Overview

`document/generateXlsx` has **two modes, told apart by `template`**:

| `template` | Mode          | `data` is                                                                    | Also takes                        |
| ---------- | ------------- | ---------------------------------------------------------------------------- | --------------------------------- |
| absent     | from data     | ONE template naming the rows of a single sheet (`'{{steps.fetch.result}}'`)  | `sheets`, `columns`, `sheetName`  |
| set        | template fill | the template's values, an object of names, as in every `document/*` operator | nothing else (`locale`, `output`) |

With `template`, `sheets`, `columns` and `sheetName` are refused by `validate` — the workbook already says what its sheets and columns are — and so is a `data` written as one template string.

**What a template fill does**, on every worksheet of the workbook:

- A cell holding tags (`Quote {{quote.number}}`) is filled. A cell holding **only one tag** (`{{line.unitPrice}}`) takes the value's type: a number stays a number, an ISO 8601 date (`2026-10-08`) becomes an Excel date shown in the cell's own number format, a boolean a boolean — so a total computed by a formula still adds it.
- A row whose **first cell opens `{{#each lines}}` and whose last cell closes `{{/each}}`** repeats once per item, in order; inside it `{{this.label}}` reads the item. The rows below move down, and a formula below the loop whose range covered the template row (`=SUM(D5:D5)`) is widened to cover every repeated row (`=SUM(D5:D7)`).
- Everything else is kept as the template has it: each cell's style (font, fill, border, number format), formulas, merged cells, column widths, the sheet names. Excel recalculates every formula when the file opens.
- Values are XML-escaped (`Dupont & Fils` never corrupts the file). The fill runs inside the binary; no engine is needed. To get a PDF, convert the result (`document/convert`).

### Configuration

```yaml
automations:
  - name: issue-quote
    trigger:
      type: record
      table: quotes
      events: [create]
    actions:
      - name: fetchLines
        type: record
        operator: list
        props:
          table: quote_lines
      - name: fillQuote
        type: document
        operator: generateXlsx
        props:
          template: { asset: templates/quote.xlsx }
          data:
            quote: '{{trigger.data}}'
            lines: '{{steps.fetchLines.result}}'
          output:
            filename: 'quote-{{trigger.data.number}}.xlsx'
            attachTo: { table: quotes, record: '{{trigger.data.id}}', field: workbook }
```

### Errors

The refusal of 009 reads, depending on the prop: `with \`template\`, generateXlsx fills that workbook: \`sheets\`, \`columns\` and \`sheetName\` belong to writing a workbook from rows; remove them`, or `with \`template\`, \`data\` is the template's values — an object of names such as { invoice: '{{trigger.data}}' } — not a list of rows`. The failure of 010 contains `is not an .xlsx workbook` and the template's key.

### Acceptance Criteria

| Spec ID                                                 | Criterion                                                                                                                     | Status |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-001        | An XLSX template stored in a bucket is filled from data, and the cells without tags are left as they were                     | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-002        | A cell holding a single tag takes the type of its value, so a number stays a number and a date a date                         | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-003        | A row opening each in its first cell and closing it in its last repeats once per item, in order, and the rows below move down | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-004        | A formula below a repeated row is widened to cover every repeated row, and the workbook recalculates when it opens            | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-005        | Filled and repeated cells keep the style of their template cell, and the workbook styles are unchanged                        | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-006        | Merged cells, column widths and the formulas of the template are kept as they were                                            | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-007        | Tags on every worksheet are filled, and each sheet keeps its name and order                                                   | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-008        | A value containing ampersands or angle brackets is escaped, so the workbook stays well-formed                                 | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-009        | A template together with sheets, columns or a row list as data is refused by validate, naming the props to remove             | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-010        | A template that is not a workbook fails the step naming the template, and no file is written                                  | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-011        | A tag reads the fields a value itself holds, and leaves its cell empty for a name the value does not hold                     | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-REGRESSION | A developer fills a quote workbook with its line items and keeps its layout and its total formula                             | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/document/generate-xlsx.ts` (the `template` prop and the three mode filters)
- **Container and tree code**: `ooxml/ooxml-package.ts`, `ooxml/ooxml-tree.ts` (the engine `document/generateDocx` fills with), the stored-ZIP writer
- **Reader the specs round-trip against**: `file/parseXlsx`
