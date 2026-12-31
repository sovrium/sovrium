# Record Drawer Typed Controls

> **Feature Area**: Pages - Overlay Components
> **Schema**: `src/domain/models/app/pages/components/component-types/overlays/drawer.ts`, `src/domain/models/app/tables/fields/field-types/catalog.ts`
> **E2E Specs**: `specs/pages/overlays/record-drawer-typed-controls.spec.ts`
> **Status**: `[~]` Partial — `-026` is pending

---

## Overview

Part of the generic record drawer: a sheet bound to a table that declares no `recordFields`, no `title` and no `related`, the drawer the operator console mounts for every table and the one any page gets by naming a table. Its siblings are `record-drawer-typed-controls.md`, `record-drawer-chrome.md`, `record-drawer-tabs.md` and `record-drawer-create.md`.

---

## US-PAGES-OVERLAYS-RECORD-DRAWER-TYPED-CONTROLS: Record Drawer Typed Controls

**As a** developer giving a table a record drawer,
**I want to** have the drawer the table derives read and edit each field with the control its type calls for, and read the fields a person does not write as values,
**so that** a reader edits a rating, a date-time, a rich text or a link to several records without typing a stored value by hand, and never sends back a value the engine computes.

### Configuration

```yaml
pages:
  - name: quotes
    path: /quotes
    components:
      - type: button
        content: New quote
        action: { action: openSheet, component: quote-drawer }
      - type: table
        dataSource: { table: quotes }
        onRowClick: { action: openSheet, component: quote-drawer }
      - type: sheet
        id: quote-drawer
        dataSource: { table: quotes }
```

### Behaviour

- The drawer draws the control the create form draws: a rating scale, one checkbox per option of a multi-select, a choice of named accounts for a user (searched on the server as the reader types, like the people picker, so an account past the first twenty is found by its name), a date-and-time input in the field's own time zone, the rich-text and code editors (loaded when the drawer needs them), a text area that refuses invalid JSON before saving, a colour input, a duration read and typed as hours and minutes over stored seconds, and chips with a picker for a link to several records.
- A computed field (formula, rollup, lookup, count, autonumber), an AI field and a field the engine stamps (created or changed, at or by) reads as its value, with no control, and Save never sends it. An AI value carries a visible "AI" mark, written as text.
- These rules apply to the entries the drawer derives; an entry the author lists in `recordFields` keeps the control it has.

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                            | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-RECORD-DRAWER-CONTROL-001        | A rating is the rating scale the form draws, and choosing a rank saves it                                                                                                            | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-002        | A multi-select is one checkbox per option, and the ticked options save as a list                                                                                                     | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-003        | A user is a choice of accounts named, and choosing another saves that account                                                                                                        | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-004        | A date-time is a date-and-time input reading the field's time zone, and saving stores the instant                                                                                    | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-005        | A rich-text value opens in the rich-text editor the form mounts, never as HTML in a box                                                                                              | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-006        | A code value opens in the code editor, keeping its lines                                                                                                                             | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-007        | A JSON value is a text area that refuses invalid JSON before anything is saved                                                                                                       | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-008        | A colour is a colour input, and the chosen colour saves as its hex value                                                                                                             | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-009        | A duration reads and writes as hours and minutes, and saves as seconds                                                                                                               | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-010        | A link to several records is chips of the linked records and a picker that adds and removes links                                                                                    | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-011        | Computed, AI and engine-stamped fields read as values with no control, an AI value carries the AI mark, and Save never sends them                                                    | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-012        | Saving a record of every field type with only its title changed fires no refused request and keeps every other value; its rich text is never markup in a box                         | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-013        | A one-to-many field reads as the records pointing back at the record, named by their labels, with no control — its links are written on the records that point back                  | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-014        | A currency amount reads with its currency symbol beside the box and the page’s digit grouping (“12,480”), and saves as a plain number                                                | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-015        | An attachment is a drop zone naming what its bucket accepts (“PDF, images · up to 20 MB”), never the browser’s bare file input, and a file chosen through it is stored on the record | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-016        | A many-to-one link is drawn as a picker — its box holds the linked record’s name beside a button that lists the records — and the record chosen is saved                             | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-017        | A date reads and is typed in the page’s own date format (“14/10/2026” on an English (UK) page), and saves as that calendar day                                                       | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-018        | A record’s stored files are listed in its sheet and kept when another field is saved                                                                                                 | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-019        | A save the records API refuses as not found says the record cannot be changed (“You can’t change this record, or it no longer exists.”), never that the reader is offline            | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-020        | A save leaves a link list the reader did not touch out of the write, so a link made meanwhile from the linked record's side survives it                                              | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-021        | A link list the reader did change is still sent as the whole set the drawer keeps, so the link taken off is removed by the same write                                                | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-022        | A rich-text field's editor in the record sheet is one text box named by the field's label, and that text box is the editable body itself                                             | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-023        | A sheet over a record whose field holds several people shows them by name, and saving another field stores it, keeps the people, and sends nothing for the field left untouched      | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-024        | Through the sheet a person is added to and taken off a field holding several people, with the people picker the grid uses, and the list is stored as account ids                     | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-025        | A reader who may not change a field holding several people sees them by name, and saving a field she may change keeps them                                                           | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-026        | A sheet over one field of every type shows each value in a human form to an admin, a member and a viewer, passes axe, and a save of another field keeps every stored value           | ⏳     |
| APP-PAGES-RECORD-DRAWER-CONTROL-027        | A read-only sheet lists a write-only field as a term and its detail, saying whether it is set, like its siblings, and passes the definition-list rule                                | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-028        | The code editor in a sheet is a text box named by its field label, and the open sheet raises no unnamed input field in axe                                                           | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-029        | A file a form stored is shown in the sheet by its name, as a link that opens it; a reader who may not change it gets no drop zone, and no reader sees [object Object]                | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-030        | A JSON value a reader may not change is shown in the sheet as its JSON text, never as [object Object]                                                                                | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-031        | When a button field run from an open sheet changes the record, the sheet shows the new value without being closed and reopened                                                       | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-032        | An array is shown in the sheet as its items and a geolocation as its latitude and longitude, as text, and saving the sheet sends neither                                             | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-033        | The people picker in a sheet is named by its field and the people it shows, so its accessible name contains its visible text, and the open sheet passes axe at WCAG 2.1 A and AA     | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-034        | A user field finds an account past the first twenty by the name typed into it, and choosing it saves that account                                                                    | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-035        | A one-person field is a button named by its label and its person ("Owner, Camille Martin", "Owner, nobody") that opens a search by keyboard; a pick closes it and returns focus      | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-036        | A several-people field opens the same way, its list multi-selectable; a pick toggles a person and keeps the search open, and Escape returns focus to the button naming them all      | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-037        | A several-people field's button names its field, then each of its people separated by a comma ("Attendees, Inès Moreau, Malo Garnier")                                               | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-038        | A stored file of a private bucket opens from the sheet through the signed download link the records API answers, for a reader who may change it and one who may only read it         | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-039        | A save whose connection is lost keeps the sheet open with what was typed, says in view of its Save that the change was not saved, and goes through when saved again                  | ✅     |
| APP-PAGES-RECORD-DRAWER-CONTROL-REGRESSION | A planner opens a kitchen job and edits each of its fields with the control its type calls for                                                                                       | ✅     |

### Implementation Notes

- **A user keeps its choice of named accounts** (`APP-PAGES-RECORD-DRAWER-EDIT-001`, `-006`); the derived drawer draws the same.
- **Read-only by type covers derived entries only.** `APP-PAGES-RECORD-DRAWER-AISTATUS-004` tells a reader to edit a declared AI value to override it, so a declared entry keeps its control (DEC-613).
- **A one-to-many field is read-only** (`-013`): its links are the related records' many-to-one keys, written on those records, so the drawer names them and offers no picker.
- **A save sends only the link lists the reader changed** (`-020`, `-021`). A list sent replaces the record's links, so an untouched one is left out and a link made meanwhile from the linked record's side survives. When two readers change the same list at once, the last save wins.
- **One pattern for every people picker** (`-035`, `-036`, DEC-1771). The trigger is a button with `aria-haspopup="dialog"`, `aria-expanded` and `aria-controls`, named by the field's label then its people: "Owner, Camille Martin", "Owner, nobody", "Attendees, Inès Moreau, Malo Garnier". Opening it moves the focus into a search (`combobox`, with `aria-controls` and `aria-activedescendant`) over a list whose options carry `aria-selected`, the several-people list also `aria-multiselectable`. A one-person pick closes the popup and returns the focus to the trigger; a several-people pick toggles the person and keeps the popup open. Escape closes and returns the focus to the trigger. Every step works from the keyboard. `-033` reads "contains its visible text" since the name starts with the label; `-003` and `-034` find the control by role and a name starting with "Owner", whichever pattern draws it.
- **A stored file opens by the address the server answered** (`-038`). The records API answers, per reader, a signed download link for a file of a private bucket (`signedUrl`) and the plain address for a public one (`url`); the sheet's file link is that address, never one the page builds from the storage key, so the sheet and the grid open a file the same way. A file dropped into the sheet and not yet saved has no answered address until the record is read again.
  1. **Given** a record whose attachment holds a file of a private bucket, **when** a reader who may change the field opens its sheet, **then** the file's link is the bucket's signed download route, a download, naming the same stored path the records API answers, and following it serves the file.
  2. **Given** the same record, **when** a reader who may read the field but not change it opens the sheet, **then** her link is signed the same way and the file opens for her.
- **A save that gets no answer is said where the reader is looking** (`-039`; for a new record, `APP-PAGES-RECORD-DRAWER-CREATE-016`). When the connection is lost, the sheet stays open with what was typed and says so in the words every other write uses (`write.offline`, in `write-refresh/refused-writes.md`); nothing is sent again by itself, and saving again once the connection is back works. The sentence is in view when it appears, however tall the sheet. That holds for any refusal the sheet says in one sentence.
- **The AI mark is text, not an image**, so the refinement markers `APP-PAGES-RECORD-DRAWER-AISTATUS-*` count by `role=img` stay unambiguous.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/overlays/drawer.ts`, `src/domain/models/app/tables/fields/field-types/catalog.ts`
- **E2E Spec**: `specs/pages/overlays/record-drawer-typed-controls.spec.ts`

---

## Coverage Summary

| User Story                                     | Title                        | Spec Count        | Status  |
| ---------------------------------------------- | ---------------------------- | ----------------- | ------- |
| US-PAGES-OVERLAYS-RECORD-DRAWER-TYPED-CONTROLS | Record Drawer Typed Controls | 39 + 1 regression | Partial |
