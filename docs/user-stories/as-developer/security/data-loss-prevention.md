# Data Loss Prevention

> **Feature Area**: Infrastructure - Platform-Wide Security Guarantees
> **Schema**: `src/domain/models/app/tables/data-protection.ts` (`tables[].dataProtection`), `src/domain/models/app/tables/permissions.ts` (`permissions.export`), `src/domain/models/process-env/form-file-uploads.ts` (`SOVRIUM_FORM_FILE_UPLOADS`)
> **E2E Specs**: `specs/security/data-loss-prevention.spec.ts`
> **Decision**: DEC-1392, DEC-1412, DEC-1426, DEC-1438, DEC-1697, DEC-1772
> **Status**: `[x]` Complete

---

## Overview

A company keeping customers' payment details, bank accounts or national ids in an app wants three things its spreadsheet tools give it: the people who only read a table cannot take it away in bulk, a value that should never be typed into a field is refused there, and a value that must be kept is shown whole only to the people who need it. Its operator may also need to turn file questions off for every form a machine serves.

### Competitive Landscape

| Platform             | Implementation                                                                      | Strengths                         | Limitations                                     |
| -------------------- | ----------------------------------------------------------------------------------- | --------------------------------- | ----------------------------------------------- |
| **Google Sheets**    | Viewers and commenters can be stopped from downloading, copying and printing        | One switch per file               | Per file; a screenshot still works              |
| **Google Workspace** | Data loss prevention rules block or warn on content matching detectors (cards, ids) | Built-in detectors with checksums | Enterprise editions; rules live outside the app |
| **Google Forms**     | Data loss prevention can block file-upload questions                                | Organisation-wide                 | All or nothing                                  |
| **Baserow**          | A data scanner searches the database for values matching patterns                   | Finds what is already stored      | Reports only; blocks nothing                    |

### Sovrium Approach

The three controls sit where the person who decides them writes. Who may export a table and which values a table refuses or masks are decisions about the app, so they are configuration, beside the table's other permissions. Whether a machine accepts files on its forms is a decision about the machine, so it is an environment variable. A detector checks the structure of what it recognises (a card number's checksum, an IBAN's mod-97), so an order reference of sixteen digits is not refused as a card.

---

## US-SECURITY-DATA-LOSS-PREVENTION: Data Loss Prevention

**As a** developer,
**I want to** say who may take a table's records out in bulk, refuse or mask the card numbers, bank accounts and national ids typed into it, and let the operator turn file questions off,
**so that** sensitive values stay where they belong, whatever road a person or a script takes.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: billing
      level: 50
    - name: assistant
      level: 20
tables:
  - name: customers
    fields:
      - name: company
        type: single-line-text
      - name: card
        type: single-line-text
      - name: notes
        type: long-text
    permissions:
      read: [billing, assistant, admin]
      update: [billing, assistant, admin]
      export: [billing, admin]
    dataProtection:
      - detect: card-number
        fields: [card]
        action: mask
        revealTo: [billing]
      - detect: card-number
        fields: [notes]
        action: block
```

```bash
# The operator's switch for file questions on every form this machine serves
SOVRIUM_FORM_FILE_UPLOADS=off
```

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                                                                                                                                                                                                            | Status |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-SECURITY-DATA-LOSS-PREVENTION-001 | A reader outside a table's export audience is answered by its CSV export as by an operation the table does not grant, with a session or an API key, at every spelling of the address, while a reader inside it exports the table                                                                                                                                                     | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-002 | On a page drawing the table, a reader outside the export audience copies nothing from a selection and is told so in a status message, and the printed page leaves the rows out and says so, in English and French                                                                                                                                                                    | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-003 | A block rule refuses a record whose covered field holds a card number on create, update, batch create and import, naming the field and the detector but never the number, writes nothing and sets off no automation, while a number failing the checksum is accepted                                                                                                                 | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-004 | A hosted form refuses an answer holding a card number in a covered field before anything is stored, ties the message to that field, keeps the other answers, and reads in French on the French form and without sideways scrolling at 320 pixels                                                                                                                                     | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-005 | A mask rule shows a reader outside `revealTo` every card number with its last four digits only, in the records list, a single record and the export, while a role it lists reads the number whole                                                                                                                                                                                    | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-006 | A reader outside `revealTo` finds nothing by searching or filtering on a masked number, and her update of another field that sends the masked text back keeps the stored number                                                                                                                                                                                                      | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-007 | With `SOVRIUM_FORM_FILE_UPLOADS=off`, an app whose form asks for a file refuses to start naming the form, the question and the variable, while the same app without that question starts, and a value other than `on` or `off` refuses to start                                                                                                                                      | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-008 | An unknown detector, a covered field that is not a text field, `revealTo` on a block rule, an undeclared role, and an export audience wider than the read audience each refuse to start and name what is wrong                                                                                                                                                                       | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-009 | A masked value preceded by a character outside the Basic Multilingual Plane, such as an emoji, shows its last four digits only, with the mask on the characters it matched, in a single record and the records list                                                                                                                                                                  | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-010 | The export's field filter, used by a reader outside `revealTo` on a masked field, matches no record for the whole number or a slice of it, while a reader `revealTo` lists finds the record                                                                                                                                                                                          | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-011 | A view whose own sorts, grouping or filters name a masked field refuses to start naming the view, the field and the mask rule, and a sort a reader outside `revealTo` asks of a view's records on a masked field leaves them in the view's own order                                                                                                                                 | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-012 | A formula reading a masked field, a lookup of a masked field, an AI-compute field reading one and a relationship displaying one each refuse to start naming the field and the mask rule, while the same fields on an unmasked field start                                                                                                                                            | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-013 | A page data source whose filter or sort names a masked field, or which matches a route parameter against one, refuses to start naming the page, the field and the mask rule, while the same source on an unmasked field starts                                                                                                                                                       | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-014 | A saved draft and an autosave holding a card number in a covered field are refused as a submission is and store nothing, no row holds the number when the honeypot catches the answer, and a refused answer on a one-response form can be corrected and sent                                                                                                                         | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-015 | A masked field declared unique refuses to start, a merge on a masked field by a reader outside `revealTo` is refused naming the field, and her edited value still holding the mask character is refused and changes nothing, while sending back what she reads is kept                                                                                                               | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-016 | A block rule refuses a card number written with fullwidth or Arabic-Indic digits, no-break or zero-width spaces, doubled spaces or slashes, or split by tags in rich text, a lowercase IBAN, an address with a fullwidth at sign and a card number sent as a JSON number                                                                                                             | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-017 | `sovrium seed` refuses a seed record holding a value a block rule refuses, naming the file, the record, the field and the detector but never the value, and writes no record of the run, while the same seed without that value is written                                                                                                                                           | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-018 | An AI-compute field whose model answer holds a card number is held to the table's block rules: the answer is not stored and the field keeps what it held, while an answer holding none is stored                                                                                                                                                                                     | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-019 | On a page, a reader outside the export audience prints no record of a list and is told so on the printed page, while a reader inside it prints the list                                                                                                                                                                                                                              | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-020 | A reader outside the export audience is answered 404 when she mints the table's calendar feed, and the feed she already holds answers 404, while a reader inside it reads the feed                                                                                                                                                                                                   | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-021 | A reader admitted to a table only through a record grant whose role the export audience names exports the records that grant opens and no other                                                                                                                                                                                                                                      | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-022 | A page component grouping, labelling, positioning or searching by a masked field (a board's columns, a chart's grouping, a calendar's labels, a map's labels, a data source's search fields, a timeline's lanes) refuses to start naming the page, the key, the field and the mask rule, while the same component on an unmasked field starts                                        | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-023 | A block rule refuses a card number and a US social-security number written with dots, and a card number in a rich-text link's address or title, while a mask rule over rich text shows no part of a hidden digit written as a character reference or placed in a link's address                                                                                                      | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-024 | A component template that groups by a masked field refuses to start where it is placed, naming the page, the template, the key, the field and the mask rule; a template whose table comes from `vars` is judged at each placement with the table that placement passes, so a placement passing a table where the field is not masked starts, and a template placed nowhere starts    | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-025 | An upsert and an import overwriting a matched record keep the stored value when a reader outside `revealTo` sends the masked text back, and refuse an edited masked text naming the field and changing nothing, as an update does                                                                                                                                                    | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-026 | A formula reading a masked field refuses to start whether it names the field bare or in double quotes, naming the formula and the mask rule, and the same formula over an unmasked field starts                                                                                                                                                                                      | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-027 | On a page list drawn from a filter channel, a visitor and a reader outside `revealTo` get no record for a condition comparing a masked field (a `@contains:`, `@startsWith:` or `@eq:` condition, or the bar's `filter` expression), the same answer whatever the value, while an emptiness test on the field narrows as on any field, on PostgreSQL and SQLite                      | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-028 | On the same page list, an administrator and a reader of a `revealTo` role narrow the records by a condition on the masked field as by any other field, on PostgreSQL and SQLite                                                                                                                                                                                                      | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-029 | A component template whose data source filters on a route parameter, sorts by or matches its single record against a masked field refuses to start where it is placed, by `component:` or by `$ref`, naming the page, the field and the mask rule, while the same template over an unmasked field, or placed nowhere, starts                                                         | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-030 | The aggregate read a KPI, a chart, a board or a calendar asks for counts no record for a visitor and a reader outside `revealTo` when its filter or a ratio side compares a masked field, whatever the value, an emptiness test counting as on any field, while a `revealTo` reader counts the records holding the value, on PostgreSQL and SQLite                                   | ✅     |
| API-SECURITY-DATA-LOSS-PREVENTION-031 | A relationship label over a masked field, asked for by the request or by a grid column, is left out for a visitor and a reader outside `revealTo` on the records list and a view, the cell keeping its stored key and no part of the value reaching the answer, while a `revealTo` reader gets the label whole and a label over an unmasked field resolves, on PostgreSQL and SQLite | ✅     |

### The rules

- **`permissions.export`** names who may take the table's records out in bulk: the CSV export, a grid's copy of a selection and the print of a page drawing the table's records. Omitted, it is the `read` audience. Outside it, the export answers 404 as an operation the table does not grant, the Export control is not drawn, a copy puts nothing on the clipboard and says « Copying is turned off for this table. » (« La copie est désactivée pour cette table. ») in a status message, and the printed page leaves the rows out and says « Printing is turned off for this table. » (« L’impression est désactivée pour cette table. »). A reader still sees what she may read and can retype it: the rule closes the bulk roads, not the screen.
- **A `dataProtection` rule** has `detect` (`card-number`, `iban`, `email`, `phone`, `fr-nir` or `us-ssn`), optional `fields` (omitted: every text field of the table) and `action`:
  - **`block`** refuses a write whose covered value holds a match, with 400 `DATA_PROTECTION_BLOCKED` naming the field and the detector, on every write road: the records API's create, update, batch, upsert and import, a hosted form, an automation's record step, the MCP tools and the AI chat. The value is never echoed, nothing is written and no automation is set off. A hosted form says, under the field: « This answer looks like a card number, which this form does not accept. » (« Cette réponse ressemble à un numéro de carte, que ce formulaire n’accepte pas. »), one sentence per detector.
  - **`mask`** keeps the value and shows every match to a reader whose role `revealTo` does not list with each letter and digit but the last four replaced by `•`, separators kept (`•••• •••• •••• 4242`), on every read road: the records API, the export, a page, search snippets, the MCP tools, realtime, the record's history and the AI chat. Her filters, sorts and searches compare the masked text, so the real number finds nothing. A write that sends the masked text back unchanged keeps the stored value. Automations read the stored value: they act for the app, not for a person.
- **Detectors** each check their own structure: Luhn for a card number of 13 to 19 digits, mod-97 for an IBAN, the key for a French social-security number (`fr-nir`), the issuing rules for a US social-security number. A date, a phone number in a card field or an order reference does not match.
- **`SOVRIUM_FORM_FILE_UPLOADS=off`** makes the instance refuse to start an app whose form asks for a file (an attachment question, standalone or bound to an attachment field), naming the form, the question and the variable. Values: `on` (the default) and `off`.
- **Refused at validation**: an unknown detector, a covered field that does not exist or is not a text field, `revealTo` on a `block` rule, an empty `fields` or `revealTo`, a role the app does not declare, and an `export` audience naming a role the `read` audience does not admit.

### What each control reaches (DEC-1412)

- **What `export` closes**: the CSV and JSON export and the table's calendar feed, and on a page the copy and the print of every component drawing the table's records (a grid's selection and a single cell, a row action's copy, the record drawer, the print of a list, a board, a gallery, a calendar and a card). The records list, the views and the MCP list tools still page through what a reader reads. The export audience is judged on the roles the read is, record grants included.
- **No road compares a masked value's stored text for a reader outside `revealTo`**: the export's field filter and a view's caller sort and filter read it as the records list does. A view's own sorts, grouping or filters, a formula, a lookup, a rollup, an AI-compute field or a relationship display reading a masked field, a page data source filtering, sorting or matching a route parameter on one, and `unique` on one refuse to start. A merge on a masked field by a reader outside `revealTo` is refused, and so is her value still holding the mask character. A page or view only `revealTo` roles read is refused too: draw the field itself there.
- **Detectors read a value however it is written** (NFKC folding, any script's digits, zero-width characters removed, every space and runs of them as one separator, `/` as a separator, an IBAN in either case, rich text read as its text), and a `mask` rule masks the characters as written. Not caught: numbers in words or letters for digits, a number split across fields or records, attachments and images, other separators, encoded values.
- **Every write road**: drafts and autosaves, the honeypot's catch, `sovrium seed` (and `sovrium import --apply`), a JSON number sent to a text field and an AI-compute field's output are held to the `block` rules; a refused answer releases its `oneResponsePer` place.

### Component keys and rich text over a masked field (DEC-1426)

- **A component key that groups, sorts, labels, colours, positions, aggregates or searches by a masked field refuses to start**, naming the page, the component, the key, the field and the mask rule: a chart's grouping, aggregate, axes and series; a KPI's aggregate and sparkline; a data table's row colour and summaries; a board's columns, lanes and colour; a calendar's, a map's and a timeline's label, dates, location, grouping, colour and dependencies; a tree's parent, label, icon, count and order; a graph's and a matrix's grouping, order, flags and tables source; a message scroller's author and day; an avatar's person; a sidebar source's label; an option source's label and value; a record picker's display and value; and a page data source's `searchFields`. A key that only draws the field stays allowed: the mask applies to what it draws. A filter or search the reader types herself matches nothing and is not refused.
- **The app's own readers read the stored value**: automations, document and email templates, a field's `defaultValue` and cross-field validation act for the app, so a template that writes a masked field into a message sends it whole.
- **Rich text is read whole**: every attribute value the sanitiser keeps (a link's address, a title, an image's alternative text) is scanned as text, blocked and masked there; a match written with character references is masked in full; and `.` separates digits for every detector, the card number and the US social-security number included.

### Templates, sorts and option sources (DEC-1438)

- **A component template is judged where it is placed**: the keys above are read in a template of `app.components` too, however it is placed (`component:` or `$ref`). A template whose table comes from `vars` is judged at each placement with the table that placement passes; a template placed nowhere is judged against nothing.
- **A sort by a masked field written in the configuration refuses to start**, wherever it is written: a page or component data source's `sort`, a record picker's, a record drawer's and a sidebar source's `sort`. So does a board's `aggregate.field` over a masked field.
- **An option source that is not a table keeps its own keys**: an `http` option source (or any source that is not the enclosing table) is not judged against the enclosing table's masked fields, so its `labelKey` and `valueKey` may share a masked field's name.
- **Every write road keeps the masked text's meaning**: an upsert and an import overwriting a matched record keep the stored value when the masked text is sent back unchanged, and refuse an edited masked text naming the field, as an update and a batch update do.

### Page reads of a masked field (DEC-1697)

- **Every page read compares a masked field as the records list does**: for a reader outside `revealTo`, a condition comparing a masked field matches no record, whichever road brought it to the read: a filter channel's conditions and its `filter` expression, a data source's `filter` filled from a route parameter or a query value, a component template placed on a page, a single-record match, the pager and the count. An emptiness test (`isEmpty`, `isNotEmpty`) answers as on any field, and an administrator or a `revealTo` reader narrows normally.
- **A component template is judged where it is placed for its data source too**: a template whose `dataSource` filters, sorts or matches its route parameter on a masked field refuses to start, as the same data source written on the page does.

#### Unit-level contracts (covered by unit tests, not E2E)

- The load check reads `sort[].field` of a page or component data source, a record picker, a record drawer and a sidebar source, and a board's `aggregate.field`, and refuses each that names a masked field, naming the page, the component, the key, the field and the mask rule (DEC-1438).
- The load check judges an option source's `labelKey` and `valueKey` against the masked fields of the table the source reads, and never against the enclosing table when the source is `http` or another non-table source (DEC-1438).
- The copy of a single cell, a row action's copy and the record drawer's copy, and the print of a board, a gallery, a calendar and a card, are held to the export audience as the grid's selection and a list's print are (one shared courtesy every component reads; the E2E covers the list's print).
- A rollup over a masked field refuses to start as a lookup of one does.
- `maskSpans` takes the detectors' offsets in UTF-16 units and masks exactly the characters they span, a surrogate pair counted as one character.
- The normalisation maps every position back to the value as written, so a `mask` rule masks the original characters, fullwidth ones included.
- A match whose digits are written as character references (`&#52;`, `&#x34;`) is masked over every character of each reference, never only its first.
- The detectors read every attribute value the rich-text sanitiser keeps, and `maskSpans` masks a match inside an attribute value in place.
- The print-only notice of a table outside the export audience is shown in print and hidden on screen by a `data-` attribute rule in a part of the stylesheet that already carries print rules (or an existing utility); the core stylesheet gains no `print:block` utility for it.

### Relationship labels of a masked field (DEC-1772)

- **A label is shown only where the reader reads the related value whole**: for a reader a mask hides a field from, a relationship label over that field is left out, the cell showing its stored key, whether the table declared it, the request asked for it (`?labels=`), a grid column or a calendar named it, or it is a related table's record title. An administrator and a `revealTo` reader get it whole. A declared `displayField` over a masked field still refuses to start.

### Implementation References

- **Table permissions**: `table-level-access-control` (`specs/tables/permissions/table-level-access-control.spec.ts`); an operation the table does not grant answers 404
- **Export**: `GET /api/tables/:tableId/export` (`src/presentation/api/tables/export-handlers.ts`)
- **Write roads**: the row-level door registry (`specs/tables/permissions/row-level-doors.ts`) lists every door a write and a read take

---

## Coverage Summary

| User Story                       | Title                | Spec Count | Status   |
| -------------------------------- | -------------------- | ---------- | -------- |
| US-SECURITY-DATA-LOSS-PREVENTION | Data Loss Prevention | 31         | Complete |
| **Total**                        |                      | **31**     |          |
