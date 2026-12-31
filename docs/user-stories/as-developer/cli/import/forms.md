# `sovrium import` — forms

> **Feature Area**: CLI — migrate an app out of another tool: forms and their responses
> **Schema**: `src/domain/models/import/canonical-form.ts` (the one intermediate model), `src/domain/models/import/form/question-mappings.ts` (one question table per source), `src/domain/models/import/extracted-form.ts` (the page-form contract), `src/domain/models/import/import-report.ts` (the `forms` section)
> **E2E Specs**: `specs/cli/import/forms.spec.ts`
> **Decision**: ADR-022 amendment A14, bound 12 and page bound 6; DEC-739
> **Siblings**: [fetch](./fetch.md), [tables](./tables.md), [data](./data.md), [automations](./automations.md)
> **Status**: `[~]` Partial — every criterion holds but the Airtable form view (`-008`), which [the import leaves out](./README.md)

---

## Overview

A form built in Typeform, Jotform, Google Forms, Tally, Fillout or Microsoft Forms — or an Airtable form view, or a form on a Webflow page — becomes a Sovrium `forms[]` entry, and its responses come across as data.

```bash
sovrium import fetch typeform:Xk2pQa                       # definition + responses
sovrium import .sovrium-imports/typeform-… --config app.yaml --write --apply
```

### Every imported form is table-bound

A migrated form writes to a table: a generated **`<form>_responses`** table whose columns are the form's questions, or, for an Airtable form view, the imported table the view wrote to (`-008`). The form's fields are `table-field` entries naming those columns, so validation and storage follow from each column exactly as for a form written by hand. Its responses are then ordinary seed records of that table, through the [data](./data.md) path — no new submission writer exists for a migration (`-002`).

### The mapping, through one question table per source

| Source                                    | Sovrium                                                           |
| ----------------------------------------- | ----------------------------------------------------------------- |
| a question                                | a column of the responses table and a form field                  |
| pages, sections, page breaks              | `steps`                                                           |
| branching (logic jumps, go-to-section)    | `visibleWhen`, where the jump graph can be expressed; else a TODO |
| hidden fields                             | `prefill`                                                         |
| scores, calculations                      | `calculation` (Jotform's are reported, not converted)             |
| the thank-you screen                      | `onSuccess`                                                       |
| file upload, signature                    | the attachment and signature fields                               |
| matrix, ranking, payment, an unknown type | a `long-text` column keeping each answer's text, reported         |

Some sources carry less than the table above: Fillout's API gives responses only; Jotform's conditions and calculations are reported, not converted, and its daily API quota stops an import cleanly; Google Forms' section-level jumps are reported; Tally's `CONDITIONAL_LOGIC` blocks are read from its public API; an Airtable form view is imported as metadata on its table. Microsoft Forms has no public API and no definition export: its response spreadsheet is imported, the questions inferred from its columns, and the report says the definition was inferred (`-007`).

### Forms found on a migrated page

A Webflow site-export ZIP carries its forms inside its pages. The page migration converter owns the page and emits a `form` node referencing the form by name; it hands each form it found to this mapper as an `ExtractedForm` — fields, action, redirect, messages, **no responses**. This mapper emits the `forms[]` entry and its responses table. The converter runs first, the whole app is decoded once before any write, and a page whose form reference resolves to no emitted form is refused (`-009`).

### Documents read into forms (DEC-1520)

Jotform turns a PDF form into a fillable online form, and Tally and Fillout build a form from a PDF, a Word file, Markdown or an image. `sovrium import <file>` reads a document the same way, into one table-bound form with no responses:

| Document                      | How it is read                                                                                                                                 | Needs                            |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| a PDF with fillable fields    | each field, page by page, labelled by its tooltip, typed by its kind, with its choices and its required flag; one step per page holding fields | nothing                          |
| a Markdown file               | `#` the title, `##` a step, a question per line ending in `?` or `:`, `*` required, `[type]` its type, `- [ ]` and `- ( )` its choices         | nothing                          |
| a PDF without fillable fields | its text, read by the AI provider into questions                                                                                               | `AI_PROVIDER`                    |
| a Word or OpenDocument file   | converted to PDF by the office engine, then its text read by the AI provider                                                                   | the office engine, `AI_PROVIDER` |
| an image or a screenshot      | sent to the AI provider as a picture                                                                                                           | `AI_PROVIDER`, `AI_VISION=1`     |

A form the AI read is marked inferred and the report asks for its questions to be checked. A document over `SOVRIUM_IMPORT_DOCUMENT_MAX_BYTES` (20 MiB) or `SOVRIUM_IMPORT_DOCUMENT_MAX_PAGES` (50) is refused before it is read, a read past `SOVRIUM_IMPORT_DOCUMENT_TIMEOUT_MS` (two minutes) is stopped, and nothing the document says is printed.

### Inspiration

- **Typeform's logic jumps** and **Google Forms' go-to-section** are the two branching models; both become per-field visibility when the graph allows it.
- **Fillout and Tally** import Typeform and Google Forms definitions, and both drop the responses; bringing the responses across as records is what makes a migration a migration.

---

## US-CLI-IMPORT-FORMS: Move My Forms and Their Responses Into Sovrium

**As a** developer whose lead capture, sign-ups and surveys run on a form builder,
**I want to** convert each form into a Sovrium form writing to a table, and its past responses into that table,
**so that** nothing a respondent ever submitted is left behind in the tool I am leaving.

### Configuration

```bash
sovrium import ./typeform-snapshot --config app.yaml --write --apply
sovrium import ./responses.xlsx --from microsoft-forms --config app.yaml --write
sovrium import ./webflow-site-export.zip --config app.yaml --write
sovrium import ./conference-intake.pdf --config app.yaml --write
```

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                                                                                                         | Status |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-IMPORT-FORMS-001 | A Typeform form becomes a table-bound form writing to a generated responses table, its thank-you screen the success message                                                                                                       | ✅     |
| CLI-IMPORT-FORMS-002 | Typeform responses are written as seed records of the responses table                                                                                                                                                             | ✅     |
| CLI-IMPORT-FORMS-003 | Typeform logic jumps become steps and visibility conditions, and a jump graph that cannot be expressed is a TODO                                                                                                                  | ✅     |
| CLI-IMPORT-FORMS-004 | Typeform hidden fields become prefill                                                                                                                                                                                             | ✅     |
| CLI-IMPORT-FORMS-005 | Google Forms sections become steps, and their section jumps and quiz grading are reported                                                                                                                                         | ✅     |
| CLI-IMPORT-FORMS-006 | A Jotform calculation widget and condition are reported as TODOs, the answers they produced kept as columns                                                                                                                       | ✅     |
| CLI-IMPORT-FORMS-007 | A Microsoft Forms response export imports its responses with a definition inferred from the columns, and the report says so                                                                                                       | ✅     |
| CLI-IMPORT-FORMS-008 | An Airtable form view becomes a form bound to its imported table                                                                                                                                                                  | ⏳     |
| CLI-IMPORT-FORMS-009 | A Webflow site export imports each extracted form as a forms entry the migrated page references by name, with no responses                                                                                                        | ✅     |
| CLI-IMPORT-FORMS-010 | Tally show and require logic becomes visibility and required conditions, and a backward jump is a TODO                                                                                                                            | ✅     |
| CLI-IMPORT-FORMS-011 | A Fillout form is imported as one page with no rules, reported once, and its signature becomes a degraded attachment                                                                                                              | ✅     |
| CLI-IMPORT-FORMS-012 | A PDF with fillable fields becomes a form writing to its responses table, one question per field in page order, with its label, type, choices and required flag, one step per page, and no AI provider asked                      | ✅     |
| CLI-IMPORT-FORMS-013 | A Markdown file becomes a form with no AI provider: its title the form title, each second-level heading a step, a starred question required, a type in brackets its column type, and boxes or rounds under a question its choices | ✅     |
| CLI-IMPORT-FORMS-014 | A PDF with no fillable field is read by the AI provider: the questions it returns become the form, the report says they were read by AI and asks for a review, and neither the report nor the output quotes the document          | ✅     |
| CLI-IMPORT-FORMS-015 | A Word document goes through the office engine to text the AI provider reads, and becomes the form it returns                                                                                                                     | ✅     |
| CLI-IMPORT-FORMS-016 | An image of a form is sent to the AI provider as a picture when it reads images, and becomes the form it returns                                                                                                                  | ✅     |
| CLI-IMPORT-FORMS-017 | Without an AI provider a PDF with no fillable field is refused naming AI_PROVIDER, an image without AI_VISION is refused naming it, a Word file without the office engine is refused naming it, and nothing is written            | ✅     |
| CLI-IMPORT-FORMS-018 | A document over the size or page ceiling is refused before it is read, naming the variable that sets it, an invalid ceiling refuses the run, and no provider is asked                                                             | ✅     |
| CLI-IMPORT-FORMS-019 | An AI answer that is not a form is refused and nothing is written, and a question type outside the list becomes a long text column, reported                                                                                      | ✅     |

### Unit contracts for documents (DEC-1520 A1)

- **A character limit is reported, not kept**: a PDF text field's `maxLength` is listed in `unmapped` as `other`, by its label, and no column carries it.
- **Long Markdown lines**: a line longer than 4,000 characters is skipped and listed in `unmapped` as `other`, `line <n>`, with `The line is longer than 4,000 characters, so it was not read.`; the rest of the file is read. A 1 MiB line of spaces, and one of `[`, are each read in under one second.
- **Interrupting a Word import**: an interrupt during the conversion aborts it through the run's abort signal; with a converter that never answers, the read settles within one second, no converter process it started is left, the temporary copy is deleted, nothing is written, and the run exits 130 with `Import interrupted: nothing was written.`
- **What the report may name**: the labels, options and titles the import writes into the config; never the rest of the document's text.
- **Words written as literal text**: the labels `$t:welcome`, `Price in $app.currency` and `Name {{first}}`, from a Markdown file and from an AI answer, are shown by the written form exactly as written.
- **`{{` in a document's words (DEC-1520 A2)**: every `{{` in a title, step title, label, option or section text read from a document is written as `{`, U+2060 (word joiner, invisible), `{`. For `Name {{first}}`, from a Markdown file and from an AI answer: the written app validates (no field `first` is required), the written label holds `{⁠{first}}`, the form shows `Name {{first}}` and quotes no answer, and the report's `unmapped` lists it once (`kind: other`, `source`: `Name {{first}}`, reason `The label holds "{{", written with an invisible joiner between the braces so the form shows it as text and never fills it with an answer.`). A text without `{{` is written unchanged and not listed.

### Regression Tests

| Spec ID                     | Workflow                                                                         | Status |
| --------------------------- | -------------------------------------------------------------------------------- | ------ |
| CLI-IMPORT-FORMS-REGRESSION | A developer moves a Typeform sign-up form and its responses into a Sovrium table | ✅     |

### Implementation References

- **Adapters**: one pure `CanonicalForm` adapter per source; Airtable form views ride the Airtable adapter.
- **Mapper**: `lookupQuestion(tool, sourceType)` from `form/question-mappings.ts`.
- **Page forms**: `ExtractedForm` from `src/domain/models/import/extracted-form.ts`, returned by `planMigratedPages` beside the pages.
- **Report**: `importReportSchema`, the `forms` section.
- **Documents** (DEC-1520): the PDF text reader (`unpdf`), AcroForm fields through `@cantoo/pdf-lib`, the office engine for Word and OpenDocument, the AI provider resolver (local-first).

---

## Coverage Summary

| User Story          | Title                                          | Spec Count        | Status  |
| ------------------- | ---------------------------------------------- | ----------------- | ------- |
| US-CLI-IMPORT-FORMS | Move My Forms and Their Responses Into Sovrium | 19 + 1 regression | Partial |
