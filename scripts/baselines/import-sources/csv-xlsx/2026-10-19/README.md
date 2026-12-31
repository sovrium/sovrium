# CSV and XLSX (import source, tables)

Pins the two file formats every spreadsheet-shaped source falls back to: the CSV dialect
(RFC 4180, plus what Excel and other exporters actually emit: a UTF-8 BOM, CRLF, quoted newlines)
and the XLSX package (ECMA-376 / ISO/IEC 29500 SpreadsheetML: workbook, worksheets, shared strings,
styles and their number formats, the 1900 and 1904 date systems). The type inference shared with
Google Sheets reads these facts.

- **Kind**: tables.
- **Fetch surface**: file only. The user hands the CLI a `.csv` or `.xlsx`; nothing is fetched.
  Zapier Tables, Retool Database and Webflow CMS exports, Microsoft Forms responses and Sheets
  downloads all land here.
- **Security**: a cell beginning with `=`, `+`, `-`, `@`, tab, CR or LF is a formula-injection
  vector (OWASP). The import stores such values as text and never re-emits them unescaped in any
  CSV it writes (`facts.md` c).
- **Samples**: `samples/tricky.synthetic.csv` (BOM, CRLF, quoted comma, doubled quotes, embedded
  CRLF, injection cells, mixed date and boolean spellings, no final newline). For XLSX no binary zip
  is committed: the key XML parts are pinned as text under `samples/xlsx/xl/` (`workbook`,
  `_rels/workbook.xml.rels`, `worksheets/sheet1`, `sharedStrings`, `styles`), each named
  `*.synthetic.xml`. A test zips them (renaming away `.synthetic`) to build a workbook.
- **No fake server**: there is no vendor API, so `manifest.json` has no `fake` block.

Page contracts: None: this vendor has no page contract.
