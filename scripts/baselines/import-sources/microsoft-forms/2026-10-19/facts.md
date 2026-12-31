# Microsoft Forms as a forms import source, snapshot 2026-10-19

Retrieved 2026-10-19. **File only**: there is no public API to call, so the import reads the
`.xlsx` of responses the owner gets from "Open results in Excel" or "Download a copy". Primary
sources: Microsoft Support (forms results and quiz results articles), the Microsoft Forms connector
reference on Microsoft Learn, and Microsoft Q&A answers. The samples are synthetic renderings of
one worksheet (CSV, plus its SpreadsheetML `sheet1.xml`); no binary is committed.

## a. Is there an API (the matrix ⚠ row "no public API")

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| a1 | Microsoft Graph has no endpoint for Microsoft Forms definitions or responses ("the Graph API currently does not provide an API for connecting to MS forms", 2024-10-24) | VERIFIED | https://learn.microsoft.com/en-us/answers/questions/2109837/how-to-get-data-from-microsoft-forms-by-api |
| a2 | No `Forms.Read.All` Graph permission exists in Entra; only `OrgSettings-Forms.Read.All` (tenant settings, not forms) | UNVERIFIED | search summary of Microsoft Q&A threads (https://learn.microsoft.com/en-us/answers/questions/2139869/creating-microsoft-forms-via-graph-api-in-power-au); thread not fetched |
| a3 | The Power Automate / Logic Apps "Microsoft Forms" connector is the only Microsoft-documented programmatic surface: trigger "When a new response is submitted" (`CreateFormWebhook`) and actions "Get form details" (`GetFormDetailsById`) and "Get response details" (`GetFormResponseById`) | VERIFIED | https://learn.microsoft.com/en-us/connectors/microsoftforms/ |
| a4 | "Get form details" returns only `title`, `modifiedDate`, `createdDate`, `status`, `createdBy`: no questions, no branching | VERIFIED | https://learn.microsoft.com/en-us/connectors/microsoftforms/ (GetFormDetailsByIdResult) |
| a5 | The connector cannot list past responses: responses are reached one id at a time from a trigger, works only with organizational accounts, 300 calls per 60 s per connection | VERIFIED | https://learn.microsoft.com/en-us/connectors/microsoftforms/ |
| a6 | The connector is a Power Platform surface, not an HTTP API a CLI can call with a token | VERIFIED | https://learn.microsoft.com/en-us/connectors/microsoftforms/ (available in Copilot Studio, Logic Apps, Power Automate; Power Apps not available) |
| a7 | An undocumented internal endpoint `forms.office.com/formapi` is used by some developers; unsupported and reported broken at times | UNVERIFIED | third-party only (community posts summarised at https://learn.microsoft.com/en-us/answers/a/12657652); never used by Sovrium |

## b. The responses workbook

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| b1 | "Open results in Excel" stores a workbook in OneDrive for work or school (SharePoint for group forms) with a live data connection: new responses appear in it | VERIFIED | https://support.microsoft.com/en-us/office/check-and-share-your-form-results-02859424-341d-406f-b32a-9a0fbaf357af |
| b2 | "Download a copy" gives a workbook with no connection to the form | VERIFIED | https://support.microsoft.com/en-us/office/check-and-share-your-form-results-02859424-341d-406f-b32a-9a0fbaf357af |
| b3 | One row per response, one column per question; "The first five columns display respondent ID, start and completion times for each response", and the respondent's name and email | VERIFIED | https://support.microsoft.com/en-us/office/check-and-share-your-form-results-02859424-341d-406f-b32a-9a0fbaf357af |
| b4 | The exact header strings and their order `ID`, `Start time`, `Completion time`, `Email`, `Name` | UNVERIFIED | the article describes the columns but does not print the headers; samples/responses.synthetic.csv uses this order. The parser keys on header TEXT, never on position |
| b5 | An extra `Last modified time` column appears in some exports | UNVERIFIED | third-party only (https://www.wps.com/office-quick-solution/others/why-last-modified-time-appears-in-microsoft-forms-excel-results/); the parser treats it as a known metadata column when present |
| b6 | Anonymous forms leave Name and Email empty | VERIFIED | https://support.microsoft.com/en-us/office/check-and-share-your-form-results-02859424-341d-406f-b32a-9a0fbaf357af ("Names and email addresses won't be displayed if you allow your form to accept anonymous responses") |
| b7 | Quiz workbooks add, after the five leading columns, total points, quiz feedback, grade posted time, then the questions, the points per question and the feedback per question | VERIFIED | https://support.microsoft.com/en-us/forms/check-and-share-your-quiz-results |
| b8 | Quiz header strings (`Total points`, `Quiz feedback`, `Grade posted time`, `Points - <question>`, `Feedback - <question>`) and whether points and feedback sit beside each question or after all questions | UNVERIFIED | the article names the columns, not their text or interleaving; samples/quiz-responses.synthetic.csv is a guess |
| b9 | Multiple-choice (multi-select) answers are one cell of option texts joined by `;` with a trailing `;` | UNVERIFIED | no Microsoft source found; samples/responses.synthetic.csv |
| b10 | Start and completion times are Excel date-time serials with a date format (not text) | UNVERIFIED | no Microsoft source; samples/sheet1.synthetic.xml stores serials with style 1 |
| b11 | Strings are stored in `sharedStrings.xml` (the sample uses `inlineStr` to stay one file) | UNVERIFIED | no Microsoft source; samples/sheet1.synthetic.xml. The reader goes through an xlsx library that handles both |
| b12 | File-upload answers are links to files in the form owner's OneDrive or SharePoint, not the files | UNVERIFIED | https://support.microsoft.com/en-us/office/check-and-share-your-form-results-02859424-341d-406f-b32a-9a0fbaf357af does not cover upload answers; the import keeps the link as text and the report says files were not copied |
| b13 | Branching, sections, question types, choice lists and required flags are NOT in the workbook | VERIFIED | https://support.microsoft.com/en-us/office/check-and-share-your-form-results-02859424-341d-406f-b32a-9a0fbaf357af (the workbook holds question columns and response rows only) |

## Verdict for the plan

The matrix row holds: no public API (a1, a3 to a6), so Microsoft Forms is **file only** and has
no fetch stage and no `fake` block. The xlsx gives responses and question TITLES only (b13): the
converter infers a table and a flat form (one field per question column, type guessed from the
values, multi-select when cells contain `;`), drops the metadata columns into `submitted_at`,
`started_at`, `respondent_email`, `respondent_name`, and the report states that branching,
sections, choices and required flags could not be recovered. Quiz columns (b7, b8) import as
number and text columns and grading is reported. Before the parser is final, capture one real
workbook (b4, b5, b8 to b12 are UNVERIFIED). Nothing to cut; defer any "connector-based" fetch.
