# Microsoft Forms (responses workbook), snapshot 2026-10-19

Pins what `sovrium import` can read from Microsoft Forms for a **forms** import, and why that is a
file, not an API.

- **Kind**: forms (responses only; the form definition is inferred from the column headers).
- **Fetch surface**: file only. Microsoft Graph has no Forms endpoint; the Power Automate
  "Microsoft Forms" connector reads one response at a time from a trigger and is not callable by a
  CLI (facts a1 to a6). There is no `fake` block.
- **Offline input**: the `.xlsx` from "Open results in Excel" (OneDrive workbook) or "Download a
  copy" (Responses tab).

The samples render one synthetic worksheet two ways, so no binary is committed:
`samples/responses.synthetic.csv` (a survey: leading ID / Start time / Completion time / Email /
Name columns, then one column per question, a multi-select cell, an anonymous row and a multi-line
cell), `samples/sheet1.synthetic.xml` (the same sheet as SpreadsheetML, dates as Excel serials),
and `samples/quiz-responses.synthetic.csv` (the quiz layout). Header strings, the multi-select
separator and the quiz column order are UNVERIFIED until a real workbook is captured.

Page contracts: None: this vendor has no page contract.
