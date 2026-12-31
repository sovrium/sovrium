# CSV and XLSX facts for the table import

Retrieved 2026-10-19.

Each row: `VERIFIED` (a pinned standard or vendor page states it), `UNVERIFIED` (searched, not
established from a primary source) or `DISPROVED`. File-only source: there are no endpoints, auth,
pagination or rate limits to pin.

## a. CSV dialect (RFC 4180)

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| a1 | Each record is on its own line delimited by CRLF; the last record may or may not end with a line break | VERIFIED | https://www.rfc-editor.org/rfc/rfc4180 (section 2, rules 1 and 2) , `samples/tricky.synthetic.csv` |
| a2 | An optional header line may appear first, in the same format as records; the MIME `header` parameter (`present` or `absent`) is the only in-band signal, so the import asks or assumes "present" | VERIFIED | https://www.rfc-editor.org/rfc/rfc4180 (rule 3 and section 3) |
| a3 | Fields are separated by commas; every record should hold the same number of fields | VERIFIED | https://www.rfc-editor.org/rfc/rfc4180 (rule 4) |
| a4 | Fields containing CRLF, double quotes or commas should be enclosed in double quotes; inside a quoted field a double quote is escaped by doubling it (`""`) | VERIFIED | https://www.rfc-editor.org/rfc/rfc4180 (rules 6 and 7) , `samples/tricky.synthetic.csv` rows 2 and 3 |
| a5 | An unquoted field may not contain a double quote; the ABNF `TEXTDATA` is `%x20-21 / %x23-2B / %x2D-7E` (printable ASCII only), so non-ASCII text is outside the strict grammar and relies on the `charset` parameter | VERIFIED | https://www.rfc-editor.org/rfc/rfc4180 (rule 5 and the ABNF) |
| a6 | The media type is `text/csv` with optional parameters `charset` and `header`; common usage is US-ASCII but any IANA `text` charset may be declared | VERIFIED | https://www.rfc-editor.org/rfc/rfc4180 (section 3) |
| a7 | Real exports deviate: semicolon delimiters in comma-decimal locales, LF-only line ends, unquoted fields with stray quotes; the parser must accept LF and CRLF and either sniff or be told the delimiter | UNVERIFIED | no single primary source; RFC 4180 is informational and describes common practice only (https://www.rfc-editor.org/rfc/rfc4180 , "Status of This Memo") |

## b. Encoding and BOM

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| b1 | Excel opens a UTF-8 CSV correctly by double-click only when it carries a BOM; without one Microsoft points users to Power Query or the Text Import Wizard | VERIFIED | https://support.microsoft.com/en-us/excel/opening-csv-utf-8-files-correctly-in-excel |
| b2 | Excel's "CSV UTF-8 (Comma delimited)" save writes a UTF-8 BOM (`EF BB BF`) at the start of the file | UNVERIFIED | third-party only: https://intercom.help/ventrata-64b5056def48/en/articles/14284760-how-to-fix-special-characters-in-barcodes-uploaded-from-a-csv-file |
| b3 | Consequence for the reader: strip a leading U+FEFF before parsing, or the first header name silently gains an invisible prefix (`samples/tricky.synthetic.csv` starts with one) | VERIFIED | `samples/tricky.synthetic.csv` (bytes `EF BB BF` then `id`) |

## c. Formula injection

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| c1 | A cell starting with `=`, `+`, `-`, `@`, tab (0x09), carriage return (0x0D), line feed (0x0A), or a full-width variant of those, may be interpreted as a formula by a spreadsheet application | VERIFIED | https://owasp.org/www-community/attacks/CSV_Injection (redirects to https://community.owasp.org/attacks/CSV_Injection) |
| c2 | OWASP's mitigation: wrap each field in double quotes, prepend a single quote to fields starting with those characters, and double inner quotes; filtering only the first character is insufficient because separators and quotes can shift a dangerous character to the start | VERIFIED | https://community.owasp.org/attacks/CSV_Injection |
| c3 | The import reads such cells as literal text (never evaluates them) and any CSV Sovrium writes back escapes them per c2; `samples/tricky.synthetic.csv` row 4 and `samples/xlsx/xl/worksheets/sheet1.synthetic.xml` A4 hold injection strings | VERIFIED | `samples/tricky.synthetic.csv` , `samples/xlsx/xl/worksheets/sheet1.synthetic.xml` |
| c4 | A legitimate negative number (`-12.5`) also starts with `-`: the type inference must try numeric parsing before flagging injection, so `-12.5` stays a number and `-2+3` stays text | VERIFIED | `samples/tricky.synthetic.csv` rows 3 and 5 (design consequence of c1) |

## d. XLSX package structure (ECMA-376 SpreadsheetML)

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| d1 | An `.xlsx` is a zip package; the workbook part holds `<workbook>` with `<sheets>` of `<sheet name sheetId r:id>`; `r:id` resolves through `xl/_rels/workbook.xml.rels` to a worksheet part; the minimum workbook is one sheet, one sheet ID, one relationship ID | VERIFIED | https://learn.microsoft.com/en-us/office/open-xml/spreadsheet/structure-of-a-spreadsheetml-document , `samples/xlsx/xl/workbook.synthetic.xml` , `samples/xlsx/xl/_rels/workbook.xml.rels.synthetic.xml` |
| d2 | Namespaces: main `http://schemas.openxmlformats.org/spreadsheetml/2006/main`, relationships `http://schemas.openxmlformats.org/officeDocument/2006/relationships`, package relationships `http://schemas.openxmlformats.org/package/2006/relationships` | VERIFIED | https://learn.microsoft.com/en-us/office/open-xml/spreadsheet/structure-of-a-spreadsheetml-document |
| d3 | Part paths are NOT fixed: `xl/workbook.xml`, `xl/worksheets/sheetN.xml`, `xl/sharedStrings.xml`, `xl/styles.xml` are Excel's conventional names, but the Open XML SDK example writes `/xl/worksheets/sheet.xml`; a reader must follow `_rels/.rels` and `workbook.xml.rels`, never guess names | VERIFIED | https://learn.microsoft.com/en-us/office/open-xml/spreadsheet/structure-of-a-spreadsheetml-document (relationship Target `/xl/worksheets/sheet.xml`) |
| d4 | A worksheet's cells are `<sheetData><row r><c r s t><f/><v/></c></row></sheetData>`; the shared string table `<sst>` holds one occurrence of each unique string | VERIFIED | https://learn.microsoft.com/en-us/office/open-xml/spreadsheet/structure-of-a-spreadsheetml-document , `samples/xlsx/xl/sharedStrings.synthetic.xml` |
| d5 | Cell type attribute `t` values: `b` boolean, `n` number (the default), `e` error, `s` shared string (v is an index into `sst`), `str` formula string result, `inlineStr` inline string (`<is><t>`), `d` ISO 8601 date (Office 2010 and later) | VERIFIED | https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.spreadsheet.cellvalues , `samples/xlsx/xl/worksheets/sheet1.synthetic.xml` |
| d6 | A cell's `s` attribute indexes `styleSheet/cellXfs/xf`, whose `numFmtId` selects the number format; a date is a plain number whose xf points at a date format | VERIFIED | https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.spreadsheet.numberingformat (numFmtId used by xf records) , `samples/xlsx/xl/styles.synthetic.xml` |
| d7 | Rich-text shared strings are `<si>` with several `<r><rPr/><t/></r>` runs; the value is the concatenation of the `<t>` texts | UNVERIFIED | shape from ECMA-376 Part 1 18.4 as commonly emitted; the ECMA PDF was not re-read on 2026-10-19 (https://www.ecma-international.org/publications-and-standards/standards/ecma-376/) ; `samples/xlsx/xl/sharedStrings.synthetic.xml` last `<si>` |
| d8 | List data validation is `<dataValidations><dataValidation type="list" sqref><formula1>` in the worksheet; `formula1` may be a quoted literal list or a range or defined name | UNVERIFIED | shape from ECMA-376 Part 1 18.3.1.32 as commonly emitted; not re-read on 2026-10-19 ; `samples/xlsx/xl/worksheets/sheet1.synthetic.xml` |

## e. Built-in number formats (ECMA-376 numFmt ids)

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| e1 | Built-in ids whose `formatCode` is implied (no `<numFmt>` written): 0 General, 1 `0`, 2 `0.00`, 3 `#,##0`, 4 `#,##0.00`, 9 `0%`, 10 `0.00%`, 11 `0.00E+00`, 12 `# ?/?`, 13 `# ??/??`, 37 to 40 accounting, 48 `##0.0E+0`, 49 `@` (text) | VERIFIED | https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.spreadsheet.numberingformat (ISO/IEC 29500-1 listing) |
| e2 | Date and time built-ins: 14 `mm-dd-yy`, 15 `d-mmm-yy`, 16 `d-mmm`, 17 `mmm-yy`, 18 `h:mm AM/PM`, 19 `h:mm:ss AM/PM`, 20 `h:mm`, 21 `h:mm:ss`, 22 `m/d/yy h:mm`, 45 `mm:ss`, 46 `[h]:mm:ss`, 47 `mmss.0`; ids 27 to 36 and 50 to 58 are locale-dependent date formats (zh, ja, ko), 59 to 81 Thai | VERIFIED | https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.spreadsheet.numberingformat |
| e3 | "Some of these Ids can be interpreted differently, depending on the UI language": id 14 renders per locale, so it means "short date", not literally `mm-dd-yy` | VERIFIED | https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.spreadsheet.numberingformat |
| e4 | Custom formats are declared in `<numFmts><numFmt numFmtId formatCode>` and use ids not in the built-in list (Excel starts at 164); a custom code is a date when it contains date/time tokens (`y`, `m`, `d`, `h`, `s`) outside quotes and brackets | UNVERIFIED | id 164 is Excel convention, not a stated rule of the pinned page; token rule is Sovrium's inference heuristic ; `samples/xlsx/xl/styles.synthetic.xml` ids 164 and 165 |

## f. Date systems

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| f1 | Excel treats 1900 as a leap year (inherited from Lotus 1-2-3 for compatibility), so serial 60 is the non-existent 1900-02-29 and WEEKDAY is wrong before 1900-03-01; every other leap year is correct | VERIFIED | https://learn.microsoft.com/en-us/troubleshoot/microsoft-365-apps/excel/wrongly-assumes-1900-is-leap-year (2026-03-30) , `samples/xlsx/xl/worksheets/sheet1.synthetic.xml` B4 |
| f2 | The 1900 system starts at 1900-01-01 (serial 1); the 1904 system starts at 1904-01-01; the two differ by 1,462 days; 1900 is the default on Windows and current Mac Excel, 1904 the default in early Mac Excel | VERIFIED | https://support.microsoft.com/en-us/office/date-systems-in-excel-e7fe7167-48a9-4b96-bb53-5612a800b487 |
| f3 | The workbook flag is the boolean attribute `date1904` on `<workbookPr>`; absent or false means the 1900 system | VERIFIED | https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.spreadsheet.workbookproperties.date1904 , `samples/xlsx/xl/workbook.synthetic.xml` |
| f4 | Converting a 1900-system serial `n` to a date: for `n >= 61` use epoch 1899-12-30 (the same epoch Google Sheets uses), for `1 <= n <= 59` use 1899-12-31, and `n = 60` has no real date | VERIFIED | follows from f1 and f2 ; Google Sheets epoch: https://developers.google.com/workspace/sheets/api/reference/rest/v4/DateTimeRenderOption |
| f5 | The `t="d"` cell type stores an ISO 8601 date string instead of a serial, so a reader must handle both | VERIFIED | https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.spreadsheet.cellvalues |

## g. Plan matrix rows

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| g1 | Matrix: "CSV / XLSX: none (fetch); the file; type inference shared with Sheets": the two share one inference input, a number plus a format tag (Sheets `numberFormat.type`, XLSX `numFmtId` or `formatCode`) | VERIFIED | e1, e2 above and `../../google-sheets/v4-2026-10-19/facts.md` d7 |

## Verdict for the plan

Feasible as planned, file only. Parse CSV per RFC 4180 but accept LF line ends, strip a leading
BOM, and treat every injection-prefixed value as text. Parse XLSX by following relationships, not
file names; resolve each cell's number format through `cellXfs` to a built-in id or a custom
`formatCode`, honour `date1904`, and correct the 1900 leap-year offset for serials below 61.
Defer: delimiter sniffing for semicolon CSVs (ask the user instead), `.xls` (BIFF8, a different
binary format) and `.xlsb`, merged cells, and formulas (import the cached `<v>` value and report
the formula text).
