# Action Type: PDF

> **Feature Area**: Automations - PDF Actions
> **Schema**: `src/domain/models/app/automations/actions/pdf/index.ts`
> **Decisions**: DEC-325 (the family), DEC-328 (shared input and output contracts), DEC-331 (no engine needed), DEC-354 (page numbers in `stamp`, per-page placeholders, coordinates); libraries in ADR-040 D5.

## Overview

The `pdf` family manipulates existing PDFs; generating one from a template is `document/generatePdf` ([document.md](document.md)). Everything in this family runs inside the binary — no browser, no office suite — so it works on a bare install.

| Operator     | Does                                                                                  |
| ------------ | ------------------------------------------------------------------------------------- |
| `merge`      | Joins PDFs, or chosen pages of them, into one                                         |
| `split`      | Cuts one PDF into several: by ranges, every N pages, or one file per page             |
| `pages`      | Deletes, extracts, reorders or rotates pages (`operation`)                            |
| `watermark`  | Draws a translucent text or image across pages                                        |
| `stamp`      | Places text, an image (a logo, a signature picture) or page numbers at a precise spot |
| `fillForm`   | Writes values into a PDF form by field name, optionally flattening it                 |
| `inspect`    | Reads page count, page sizes, metadata, encryption and form fields; writes nothing    |
| `fromImages` | Makes a PDF of JPEG, PNG or WebP pictures, one page each                              |

Inputs are **file references**, the same in every action that reads a file:

| Form                                       | Reads                                                                                                  |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| `'<key>'`                                  | a storage key                                                                                          |
| `{ key, bucket }`                          | a file in a declared bucket                                                                            |
| `{ step: <name> }`                         | the file a previous step produced                                                                      |
| `{ asset: <path> }`                        | a private file declared in `assets`                                                                    |
| `{ record: { table, id, field, index? } }` | the file in a record's attachment field (`index` picks one of a multiple-attachments field, default 0) |
| `{ url }`                                  | a file fetched over the network through the guarded egress (private-network addresses refused)         |

Every operator but `inspect` writes its result with the `document` family's output rules: `output: { filename, key?, ifExists?, attachTo?, bucket? }` — a temporary file, or a file attached to a record (`bucket` only with `attachTo`) — and returns `{ key, bucket?, filename, contentType, size, pages }`.

**Pages** are written the same way everywhere: a comma list of 1-based pages and ranges — `'3'`, `'1-3'`, `'5-'` (to the end), `'3,1-2'` (in that order). A page beyond the end of the file fails the step, naming the range and the file's page count.

**Placement** (`watermark`, `stamp`) is measured in points (1/72 inch; an A4 page is 595 × 842) from the page's **top-left** corner. `position` is one of nine anchors (`top-left` … `bottom-right`), `margin` points from the edges; `at: { x, y }` places the mark's top-left corner exactly. Mark angles are degrees counter-clockwise.

**Encrypted input** is never decrypted: an operator that changes a PDF fails its step saying the file is encrypted, and `inspect` reports `encrypted: true`.

---

## US-AUTOMATIONS-ACTIONS-PDF-MERGE: PDF Merge Action

**As a** developer,
**I want to** configure a PDF merge action that joins PDFs I already have,
**so that** automations assemble a client file, a monthly statement bundle or a print batch from generated and uploaded PDFs without a desktop PDF tool.

### Configuration

```yaml
automations:
  - name: build-client-file
    trigger:
      type: webhook
      method: POST
    actions:
      - name: buildClientFile
        type: pdf
        operator: merge
        props:
          inputs:
            - { step: renderCover }
            - file:
                { record: { table: clients, id: '{{trigger.data.id}}', field: signed_contract } }
              pages: '1-3'
            - { key: legal/terms-2026.pdf, bucket: library }
          output:
            filename: 'client-file-{{trigger.data.reference}}.pdf'
            attachTo: { table: clients, record: '{{trigger.data.id}}', field: client_file }
```

`inputs` is a list, merged in its order; an item is a file reference, or `{ file, pages }` to take only some pages. `inputs` may also be one template that resolves to a list at run time (`'{{steps.renderLabels.results}}'`), so a loop's outputs merge into one file. Such a list may only name files this run produced — `{ step }` references, or the parts and outputs its own steps wrote: a list that arrives with the trigger's data (`'{{trigger.data.files}}'`) cannot name a bucket file, an asset, a record or a URL, so the caller never chooses which stored file is read ([automation-template-injection.md](../../security/automation-template-injection.md), rule 8).

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                    | Status |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-PDF-MERGE-001        | `merge` joins every page of each input in the declared order, with no renderer configured, and the result reports the page count             | ✅     |
| APP-AUTOMATION-ACTION-PDF-MERGE-002        | `pages` takes only the listed pages of an input, in the order listed                                                                         | ✅     |
| APP-AUTOMATION-ACTION-PDF-MERGE-003        | A `{ step }` input reads the file a previous step produced                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-PDF-MERGE-004        | `inputs` given as one template that resolves to the files a previous step produced merges every file of the list, in its order               | ✅     |
| APP-AUTOMATION-ACTION-PDF-MERGE-005        | A `{ record }` input reads the file in a record's attachment field                                                                           | ✅     |
| APP-AUTOMATION-ACTION-PDF-MERGE-006        | An input that is not a PDF fails the step naming its position in the list, and no file is written                                            | ✅     |
| APP-AUTOMATION-ACTION-PDF-MERGE-007        | A `pages` range beyond the end of its input fails the step naming the range and the input's page count                                       | ✅     |
| APP-AUTOMATION-ACTION-PDF-MERGE-008        | A `{ url }` input pointing at a private-network address is refused unless the operator allows private outbound calls                         | ✅     |
| APP-AUTOMATION-ACTION-PDF-MERGE-009        | `inputs` from the trigger's data naming a bucket key, a bucket file, a record or a URL fail the step naming `inputs`, and no file is written | ✅     |
| APP-AUTOMATION-ACTION-PDF-MERGE-REGRESSION | A developer assembles a client file from a generated cover, part of a signed contract and the standing terms                                 | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/pdf/merge.ts`
- **File references**: `src/domain/models/app/automations/actions/document/shared.ts` (`FileRefSchema`)
- **E2E Spec**: `specs/automations/actions/pdf/pdf-merge-action.spec.ts`

---

## US-AUTOMATIONS-ACTIONS-PDF-SPLIT: PDF Split Action

**As a** developer,
**I want to** configure a PDF split action that cuts one PDF into several files,
**so that** a scanned batch, a statement bundle or a long report becomes one file per client, per chapter or per page without a desktop tool.

### Configuration

```yaml
automations:
  - name: split-statements
    trigger:
      type: webhook
      method: POST
    actions:
      - name: splitStatements
        type: pdf
        operator: split
        props:
          file: { key: '{{trigger.data.bundle}}', bucket: library }
          every: 2
          output:
            filename: 'statement-{n}.pdf'
```

Exactly one way of cutting, or none:

- `ranges: ['1-2', '3-5', '6-']` — one file per item, each holding that item's pages in its order;
- `every: 2` — one file per two pages, in order; the last file holds what is left;
- neither — one file per page.

`{n}` in the output `filename` or `key` is the part number, from 1. A name without `{n}` gets `-{n}` before its extension (`statement.pdf` → `statement-1.pdf`), so parts never overwrite one another. `{n}` is filled by the step itself, which is why it takes single braces: `{{…}}` is resolved once, before the step runs. The step returns `{ files, count }`, `files` listing every part in order with its own page count, so `'{{steps.splitStatements.files}}'` feeds a loop or a later `merge`.

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                         | Status |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-PDF-SPLIT-001        | `ranges` writes one file per range, each holding that range's pages in order, and the result lists every part with its page count | ✅     |
| APP-AUTOMATION-ACTION-PDF-SPLIT-002        | `every` writes one file per that many pages, the last file holding what is left                                                   | ✅     |
| APP-AUTOMATION-ACTION-PDF-SPLIT-003        | With neither `ranges` nor `every`, each page becomes its own file, numbered by `{n}` in the filename                              | ✅     |
| APP-AUTOMATION-ACTION-PDF-SPLIT-004        | A filename without `{n}` gets the part number before its extension, so no part overwrites another                                 | ✅     |
| APP-AUTOMATION-ACTION-PDF-SPLIT-005        | A range beyond the end of the file fails the step naming the range and the page count, and no part is written                     | ✅     |
| APP-AUTOMATION-ACTION-PDF-SPLIT-006        | An encrypted PDF fails the step saying it is encrypted, and no part is written                                                    | ✅     |
| APP-AUTOMATION-ACTION-PDF-SPLIT-REGRESSION | A developer splits a monthly statement bundle into one statement per client                                                       | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/pdf/split.ts`
- **E2E Spec**: `specs/automations/actions/pdf/pdf-split-action.spec.ts`

---

## US-AUTOMATIONS-ACTIONS-PDF-PAGES: PDF Pages Action

**As a** developer,
**I want to** configure a PDF pages action that deletes, extracts, reorders or rotates pages,
**so that** automations tidy a scan — drop the blank page, turn the sideways one, put the annex last — before it is filed or sent.

### Configuration

```yaml
automations:
  - name: tidy-scan
    trigger:
      type: webhook
      method: POST
    actions:
      - name: dropBlankPage
        type: pdf
        operator: pages
        props:
          file: { key: '{{trigger.data.scan}}', bucket: library }
          operation: delete
          pages: '2'
          output: { filename: scan-trimmed.pdf }
      - name: turnAnnex
        type: pdf
        operator: pages
        props:
          file: { step: dropBlankPage }
          operation: rotate
          angle: 90
          pages: '3'
          output: { filename: scan-tidy.pdf }
```

`operation` decides the rest:

| `operation` | Takes                                  | Does                                                                                    |
| ----------- | -------------------------------------- | --------------------------------------------------------------------------------------- |
| `delete`    | `pages`                                | Removes the listed pages; the others keep their order. At least one page must stay.     |
| `extract`   | `pages`                                | Keeps only the listed pages, in the order listed.                                       |
| `reorder`   | `pages`                                | Puts every page in the order listed, which must name each page exactly once.            |
| `rotate`    | `angle`, `pages?` (default every page) | Turns pages clockwise by 90, 180 or 270 degrees, added to each page's current rotation. |

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                     | Status |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-PDF-PAGES-001        | `delete` removes the listed pages and keeps the others in order                                                               | ✅     |
| APP-AUTOMATION-ACTION-PDF-PAGES-002        | `extract` keeps only the listed pages, in the order listed                                                                    | ✅     |
| APP-AUTOMATION-ACTION-PDF-PAGES-003        | `reorder` puts every page in the order listed                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-PDF-PAGES-004        | A `reorder` that leaves a page out fails the step naming the missing page, and one that repeats a page names the repeated one | ✅     |
| APP-AUTOMATION-ACTION-PDF-PAGES-005        | `rotate` turns only the listed pages by the angle, and the rotation reads back from the file                                  | ✅     |
| APP-AUTOMATION-ACTION-PDF-PAGES-006        | `rotate` adds to a page's current rotation, so a page at 90 degrees turned by 270 ends upright                                | ✅     |
| APP-AUTOMATION-ACTION-PDF-PAGES-007        | A range beyond the end of the file fails the step naming the range and the page count                                         | ✅     |
| APP-AUTOMATION-ACTION-PDF-PAGES-008        | A `delete` of every page fails the step instead of writing an empty PDF                                                       | ✅     |
| APP-AUTOMATION-ACTION-PDF-PAGES-REGRESSION | A developer tidies a scanned contract by dropping the blank page, turning the sideways one and putting the annex last         | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/pdf/pages.ts`
- **E2E Spec**: `specs/automations/actions/pdf/pdf-pages-action.spec.ts`

---

## US-AUTOMATIONS-ACTIONS-PDF-WATERMARK: PDF Watermark Action

**As a** developer,
**I want to** configure a PDF watermark action that draws translucent text or an image across pages,
**so that** a quote goes out marked DRAFT, a copy says COPY with the client's name, and a proposal carries the company's logo.

### Configuration

```yaml
automations:
  - name: mark-draft
    trigger:
      type: webhook
      method: POST
    actions:
      - name: markDraft
        type: pdf
        operator: watermark
        props:
          file: { key: '{{trigger.data.quote}}', bucket: library }
          text: 'DRAFT — {{trigger.data.client}}'
          output: { filename: 'quote-draft.pdf' }
```

Exactly one of `text` and `image` (a file reference to a PNG of at most 50 million pixels, or a JPEG). The defaults make a classic watermark: centred (`position: center`), at 45 degrees (`angle`; 0 for an image), at 30 % opacity (`opacity: 0.3`), grey (`color: '#808080'`), 48-point text (`fontSize`), an image half the page wide (`width`, in points), on every page (`pages`). The watermark is drawn over the page content, so the content stays readable through it.

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                                                               | Status |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-PDF-WATERMARK-001        | A text watermark is drawn on every page, centred, at 45 degrees and 30 percent opacity by default, and the page text stays                                              | ✅     |
| APP-AUTOMATION-ACTION-PDF-WATERMARK-002        | `opacity`, `angle` and `fontSize` change how the text is drawn                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-PDF-WATERMARK-003        | An image watermark read from a file reference is drawn on every page, half the page wide by default, and the page text stays                                            | ✅     |
| APP-AUTOMATION-ACTION-PDF-WATERMARK-004        | `pages` limits the watermark to the listed pages                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-PDF-WATERMARK-005        | `position` moves the watermark to the named anchor                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-PDF-WATERMARK-006        | A range beyond the end of the file fails the step naming the range and the page count                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-PDF-WATERMARK-007        | An image watermark whose file is not a PNG or a JPEG fails the step naming `image`, and no file is written                                                              | ✅     |
| APP-AUTOMATION-ACTION-PDF-WATERMARK-008        | A watermark a code step calls with an `opacity` outside 0 to 1 fails the step naming `opacity`, and no file is written; the same call with an `opacity` of 0.3 is drawn | ✅     |
| APP-AUTOMATION-ACTION-PDF-WATERMARK-REGRESSION | A developer marks a quote as a draft and brands a proposal with a translucent logo                                                                                      | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/pdf/watermark.ts`
- **Placement vocabulary**: `src/domain/models/app/automations/actions/pdf/placement.ts`
- **E2E Spec**: `specs/automations/actions/pdf/pdf-watermark-action.spec.ts`

---

## US-AUTOMATIONS-ACTIONS-PDF-STAMP: PDF Stamp Action

**As a** developer,
**I want to** configure a PDF stamp action that places text, an image or page numbers at a precise spot of chosen pages,
**so that** automations date-stamp what they receive, put a logo or a signature picture where it belongs, and number the pages of what they assemble.

### Configuration

```yaml
automations:
  - name: finalise-contract
    trigger:
      type: webhook
      method: POST
    actions:
      - name: signLastPage
        type: pdf
        operator: stamp
        props:
          file: { key: '{{trigger.data.contract}}', bucket: library }
          image: { asset: images/signature.png }
          at: { x: 360, y: 700 }
          width: 160
          pages: '3'
          output: { filename: contract-signed.pdf }
      - name: numberPages
        type: pdf
        operator: stamp
        props:
          file: { step: signLastPage }
          pageNumbers: { format: '{n}/{total}', startAt: 1 }
          pages: '2-'
          output: { filename: 'contract-{{trigger.data.reference}}.pdf' }
```

Exactly one mark per step:

- `text` — drawn as written; values from the run come through `{{…}}` as in any prop (`'Received {{trigger.data.receivedOn}}'`);
- `image` — a file reference to a PNG of at most 50 million pixels, or a JPEG: a logo, or the picture of a handwritten signature (a picture on the page, not a cryptographic signature), `width` points wide (default: its pixel width, read as points);
- `pageNumbers: { format?, startAt? }` — `format` (default `'{n}'`) prints `{n}`, the page's number, and `{total}`, the number the last numbered page carries. `startAt` is the number the first numbered page carries (default: its own position in the file), so `pages: '2-'` with `startAt: 1` numbers the pages after a cover from 1.

The mark goes at `position` (one of nine anchors; `bottom-right` by default, `bottom-center` for page numbers), `margin` points from the edges (default 36), or exactly at `at: { x, y }` — its top-left corner, in points from the page's top-left corner. It is drawn solid (`opacity: 1`), upright (`angle: 0`), black (`color: '#000000'`) and 12-point (`fontSize`) unless told otherwise. `{n}` and `{total}` are read only inside `pageNumbers.format`; a `text` stamp prints them as written.

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                        | Status |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-PDF-STAMP-001        | A text stamp carrying a value from the run is drawn solid and upright at the bottom-right corner, `margin` points from the edges | ✅     |
| APP-AUTOMATION-ACTION-PDF-STAMP-002        | `at` places the stamp's top-left corner at the given points from the page's top-left corner                                      | ✅     |
| APP-AUTOMATION-ACTION-PDF-STAMP-003        | An image stamp places a signature picture on the listed page only, at the given width                                            | ✅     |
| APP-AUTOMATION-ACTION-PDF-STAMP-004        | `pageNumbers` with the format `{n}/{total}` prints each page's number at the bottom centre by default                            | ✅     |
| APP-AUTOMATION-ACTION-PDF-STAMP-005        | `pageNumbers` with `pages` and `startAt` leaves the cover blank and numbers the following pages from `startAt`                   | ✅     |
| APP-AUTOMATION-ACTION-PDF-STAMP-006        | A `{n}` written in a text stamp prints as written                                                                                | ✅     |
| APP-AUTOMATION-ACTION-PDF-STAMP-007        | A range beyond the end of the file fails the step naming the range and the page count                                            | ✅     |
| APP-AUTOMATION-ACTION-PDF-STAMP-REGRESSION | A developer finalises a contract with a received date, a signature picture and page numbers                                      | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/pdf/stamp.ts`
- **Placement vocabulary**: `src/domain/models/app/automations/actions/pdf/placement.ts`
- **E2E Spec**: `specs/automations/actions/pdf/pdf-stamp-action.spec.ts`

---

## US-AUTOMATIONS-ACTIONS-PDF-FILL-FORM: PDF Fill Form Action

**As a** developer,
**I want to** configure a PDF fillForm action that writes my data into the fields of a PDF form,
**so that** automations complete official and client forms — onboarding sheets, declarations, applications — from a record or a signup, instead of someone retyping them.

### Configuration

```yaml
automations:
  - name: fill-onboarding
    trigger:
      type: webhook
      method: POST
    actions:
      - name: fillOnboarding
        type: pdf
        operator: fillForm
        props:
          file: { asset: forms/onboarding.pdf }
          fields:
            client_name: '{{trigger.data.company}}'
            seats: '{{trigger.data.seats}}'
            accepts_terms: true
            plan: '{{trigger.data.plan}}'
            modules: ['CRM', 'Invoicing']
          flatten: true
          output: { filename: 'onboarding-{{trigger.data.company}}.pdf' }
```

`fields` maps a field's name — as the form names it — to its value: text (a number is written as text) for a text field, `true` or `false` for a checkbox, the option to choose for a radio group or a dropdown, a list of options for a multiple-choice list. `fields` may also be one template resolving to the whole map at run time (`'{{steps.buildAnswers.result}}'`). Fields not named keep their values. `pdf/inspect` lists a form's field names and choices.

A name the form does not have fails the step naming it, so a renamed field never fails silently; so does a value a choice field does not offer. With `flatten: true` the values become part of the page — visible, printable, no longer editable — and the form is gone.

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                             | Status |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-PDF-FILLFORM-001        | Text, checkbox, dropdown, radio and multiple-choice fields take the values given by name, and the form stays editable | ✅     |
| APP-AUTOMATION-ACTION-PDF-FILLFORM-002        | `fields` given as one template resolving to a map fills the form from run data                                        | ✅     |
| APP-AUTOMATION-ACTION-PDF-FILLFORM-003        | Fields not named keep the value they had                                                                              | ✅     |
| APP-AUTOMATION-ACTION-PDF-FILLFORM-004        | `flatten` turns the values into page text and leaves no form field                                                    | ✅     |
| APP-AUTOMATION-ACTION-PDF-FILLFORM-005        | A field name the form does not have fails the step naming the field, and no file is written                           | ✅     |
| APP-AUTOMATION-ACTION-PDF-FILLFORM-006        | A value a dropdown or a radio group does not offer fails the step naming the field and the value                      | ✅     |
| APP-AUTOMATION-ACTION-PDF-FILLFORM-007        | A PDF with no form fails the step saying it has no form fields                                                        | ✅     |
| APP-AUTOMATION-ACTION-PDF-FILLFORM-008        | An encrypted PDF fails the step saying it is encrypted, and no file is written                                        | ✅     |
| APP-AUTOMATION-ACTION-PDF-FILLFORM-REGRESSION | A developer fills a client onboarding form from a signup and archives a flattened copy                                | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/pdf/fill-form.ts`
- **E2E Spec**: `specs/automations/actions/pdf/pdf-fill-form-action.spec.ts`

---

## US-AUTOMATIONS-ACTIONS-PDF-INSPECT: PDF Inspect Action

**As a** developer,
**I want to** configure a PDF inspect action that reads what a PDF holds without changing it,
**so that** an automation refuses an encrypted upload politely, checks a page count before printing, or fills a form with the fields it really has.

### Configuration

```yaml
automations:
  - name: check-claim-form
    trigger:
      type: webhook
      method: POST
    actions:
      - name: inspectForm
        type: pdf
        operator: inspect
        props:
          file: { record: { table: claims, id: '{{trigger.data.id}}', field: form } }
```

The step writes nothing and returns:

| Key          | Holds                                                                                                                               |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `pages`      | the page count                                                                                                                      |
| `pageSizes`  | each page's `{ width, height, rotation }`, in points, rotation clockwise                                                            |
| `metadata`   | `{ title?, author?, subject?, keywords?, creator?, producer?, creationDate?, modificationDate? }`, dates in ISO 8601                |
| `encrypted`  | whether the file is password-protected — reported, never a failure                                                                  |
| `formFields` | each field's `{ name, type, value?, options? }`; `type` is `text`, `checkbox`, `radio`, `dropdown`, `list`, `button` or `signature` |

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                   | Status |
| -------------------------------------------- | ------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-PDF-INSPECT-001        | `inspect` returns the page count and each page's size and rotation, and writes no file      | ✅     |
| APP-AUTOMATION-ACTION-PDF-INSPECT-002        | `inspect` returns the title, author, subject and keywords the file declares                 | ✅     |
| APP-AUTOMATION-ACTION-PDF-INSPECT-003        | `inspect` lists each form field with its kind, its current value and its choices            | ✅     |
| APP-AUTOMATION-ACTION-PDF-INSPECT-004        | An encrypted PDF is reported with `encrypted` set and its page count, and the step succeeds | ✅     |
| APP-AUTOMATION-ACTION-PDF-INSPECT-005        | A file that is not a PDF fails the step saying so                                           | ✅     |
| APP-AUTOMATION-ACTION-PDF-INSPECT-REGRESSION | A developer reads an uploaded form before deciding how to process it                        | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/pdf/inspect.ts` (`PdfInspectResultSchema`)
- **E2E Spec**: `specs/automations/actions/pdf/pdf-inspect-action.spec.ts`

---

## US-AUTOMATIONS-ACTIONS-PDF-FROM-IMAGES: PDF From Images Action

**As a** developer,
**I want to** configure a PDF fromImages action that lays pictures on pages, one each,
**so that** receipts, site photos and signed paper forms taken with a phone become one PDF a person can file or send.

### Configuration

```yaml
automations:
  - name: site-report
    trigger:
      type: webhook
      method: POST
    actions:
      - name: frontPhoto
        type: file
        operator: upload
        props: { source: '{{trigger.data.front}}' }
      - name: meterPhoto
        type: file
        operator: upload
        props: { source: '{{trigger.data.meter}}' }
      - name: buildReport
        type: pdf
        operator: fromImages
        props:
          images:
            - { step: frontPhoto }
            - { step: meterPhoto }
            - { key: '{{trigger.data.planKey}}', bucket: library }
          pageSize: A4
          orientation: auto
          fit: contain
          margin: 36
          output: { filename: 'site-report-{{trigger.data.site}}.pdf' }
```

`images` is a list of file references, laid out in its order, or one template resolving to such a list at run time. A reference written in the configuration may name any file the configuration may name, with its values filled in from the request (`{ key, bucket }` above); a reference that arrives with the run's data — every item of a one-template list — may only name a file this run produced, such as `{ step: frontPhoto }`. A JPEG is embedded as it is; a PNG or a WebP is redrawn as a plain PNG on the way in, and one above 50 million pixels fails the step naming its position and its size. Any other file fails the step naming its position in the list.

`pageSize` is `A4` (default), `A3`, `A5`, `Letter`, `Legal`, or `image` — each page exactly the size of its picture, one pixel to one point. `orientation` is `auto` (default: a wide picture gets a landscape page), `portrait` or `landscape`. `fit` is `contain` (default: the whole picture, centred, proportions kept), `cover` (the area filled, proportions kept, the overflow cut off) or `stretch` (the area filled exactly). `margin` keeps that many points of blank page around the picture (default 0).

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                     | Status |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-PDF-FROMIMAGES-001        | JPEG and PNG pictures become one A4 page each, in order, each page drawing its picture, and the result reports the page count | ✅     |
| APP-AUTOMATION-ACTION-PDF-FROMIMAGES-002        | A WebP picture is converted and laid on its page like the others                                                              | ✅     |
| APP-AUTOMATION-ACTION-PDF-FROMIMAGES-003        | With orientation `auto`, a wide picture gets a landscape page and a tall one a portrait page                                  | ✅     |
| APP-AUTOMATION-ACTION-PDF-FROMIMAGES-004        | pageSize `image` makes each page the size of its picture                                                                      | ✅     |
| APP-AUTOMATION-ACTION-PDF-FROMIMAGES-005        | fit `contain` keeps the picture whole and centred inside the margin, and `stretch` fills the area inside it                   | ✅     |
| APP-AUTOMATION-ACTION-PDF-FROMIMAGES-006        | `images` given as one template resolving to a list lays out every picture of the list                                         | ✅     |
| APP-AUTOMATION-ACTION-PDF-FROMIMAGES-007        | A file that is not a JPEG, a PNG or a WebP fails the step naming its position in the list, and no file is written             | ✅     |
| APP-AUTOMATION-ACTION-PDF-FROMIMAGES-REGRESSION | A developer turns a field technician's photos into one report PDF                                                             | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/pdf/from-images.ts`
- **E2E Spec**: `specs/automations/actions/pdf/pdf-from-images-action.spec.ts`

---

## What the family does not do

`protect` / `unlock`, `crop`, a cryptographic `sign` (PAdES), `compress`, page → image (`toImages`), OCR, PDF → Word, PowerPoint or Excel and free-form PDF text editing are out of scope.
