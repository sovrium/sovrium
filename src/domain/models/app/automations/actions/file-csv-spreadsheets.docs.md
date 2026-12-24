# CSV & Spreadsheet Files

> Write a CSV from records, and read rows out of a CSV file or an Excel worksheet in a workflow, under a closed spreadsheet subset.

Use when the person asks: "export the orders as a CSV every night", "import the rows of the Excel file they uploaded", "read the Orders sheet", "load the supplier's CSV".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: import-sheet
    trigger: { type: manual, requiredRole: admin }
    actions:
      - name: importSheet
        type: file
        operator: parseXlsx # or parseCsv
        props: { source: '{{trigger.data.key}}', sheet: Orders, header: true, range: 'A1:F500' }
      - name: ordersCsv
        type: file
        operator: generateCsv
        props: { data: '{{importSheet.data}}', filename: 'orders.csv', delimiter: ';' }
```

## Constraints on CSV

- `generateCsv` (`data`, `filename`, optional `columns`, `delimiter`, `includeHeaders`, `destination`) writes a CSV from an array.
- It quotes values holding the delimiter, a quote or a line break, and prefixes a text cell starting with `=`, `+`, `-` or `@` with `'`, so a spreadsheet reads it as text.
- `parseCsv` (`source`, its alias `key`, or inline `content`; optional `columns`, `skipRows`, `delimiter`) parses CSV into rows.
- `skipRows` drops leading lines; the next line is the header. Without `delimiter`, it is detected from the first line, outside quotes.

## Constraints on workbooks

- `parseXlsx` (`source` or `key`; optional `sheet`, `header`, `range`, `skipRows`) parses a worksheet into rows.
- It reads strings, numbers, booleans, dates (as ISO 8601) and formulas as their cached value, never evaluated. Styling is ignored.
- The output is `data` (the rows), `columns`, `rowCount`, `sheetName` and `sheetNames`: a first call discovers the sheets and a second picks one.
- A chart, a drawing, an embedded image, a pivot table or a macro is refused by name: convert the file.
- More than 2,000 entries, over 100 MiB expanded, or a part claiming over 200 times its compressed size fails the step.
- The storage rules and limits are those of **File Actions**.

## Prove it live

Upload a workbook, then run `import-sheet` by hand with its key: the run lists the sheet names and the Orders rows, and `ordersCsv` writes the file.
