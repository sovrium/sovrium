# Data List — The Reader's Own Row

> **Feature Area**: Pages - List and Gallery Components (per-reader join)
> **Schema**: `src/domain/models/app/pages/components/data-source.ts` (`DataSourceMineSchema`), `src/domain/models/app/pages/components/action-operations.ts` (`CrudActionSchema`, `operation: toggle`)
> **E2E Specs**: `specs/pages/data-components/data-list/viewer-own-row.spec.ts`

---

## Overview

A course page lists its lessons, and each lesson should show whether the reader completed it, with one click to tick or untick it. A catalogue of courses should show, on each card, whether the reader is enrolled, with a button to enrol or to leave. A lookup or a rollup field cannot say this: its value is the same for every reader. What each item needs is the reader's OWN related row — her completion, her enrolment, her RSVP, her bookmark — and a control that creates or deletes it.

`dataSource.mine` declares that join once, at the binding: which table holds the rows (`table`), which of its fields points at the item (`link`), which names the person (`user`, required), and the name the row is read under (`as`). Each item then carries `$record.<as>`, empty when the reader has no such row, so the existing row visibility rules switch a control on it. A `crud` action with `operation: toggle` and `mine: <as>` deletes that row when it exists and creates it, with its link and person filled, when it does not.

```yaml
tables:
  - name: lessons
    fields:
      - { name: title, type: single-line-text }
      - { name: position, type: integer }
  - name: completions
    fields:
      - { name: lesson, type: relationship, relatedTable: lessons, relationType: many-to-one }
      - { name: member, type: user }
    permissions:
      read: authenticated
      create: [admin, member]
      delete: [admin, member]
pages:
  - name: course
    path: /course
    components:
      - type: list
        dataSource:
          table: lessons
          sort: [{ field: position, direction: asc }]
          mine: { table: completions, link: lesson, user: member, as: done }
        children:
          - { type: text, element: p, content: $record.title }
          - type: button
            content: Mark complete
            visibility: { record: { field: done, isEmpty: true } }
            action: { type: crud, operation: toggle, table: completions, mine: done }
          - type: button
            content: Mark not complete
            visibility: { record: { field: done, isNotEmpty: true } }
            action: { type: crud, operation: toggle, table: completions, mine: done }
```

One toggle can say something different for each direction: `onSuccess` split into `created` and `deleted`, each an ordinary response. A plain `onSuccess` applies to both.

```yaml
components:
  - type: button
    content: Done
    action:
      type: crud
      operation: toggle
      table: completions
      mine: done
      onSuccess:
        created:
          toast: { variant: success, message: Lesson marked complete }
        deleted:
          toast: { variant: info, message: Lesson back on your list }
```

---

## US-PAGES-DATA-COMPONENTS-DATA-LIST-VIEWER-OWN-ROW: Show and switch the reader's own row on each item

**As a** developer,
**I want to** give each item of a list or a gallery the reader's own related row, and a control that creates or deletes it,
**so that** a course shows each reader what she completed and lets her tick a lesson, and a catalogue shows her enrolments and lets her enrol or leave, without one lookup per item.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                      | Status |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-LIST-VIEWER-OWN-ROW-001        | Each list item shows the reader's own related row and only hers, so two readers of the same lessons see their own completions                                                                                                                  | ✅     |
| APP-LIST-VIEWER-OWN-ROW-002        | A crud toggle on an item creates the reader's own row, filling its link and person, and deletes that row and no other when pressed again                                                                                                       | ✅     |
| APP-LIST-VIEWER-OWN-ROW-003        | A reader without create permission on the related table who presses the toggle writes nothing and is told the action failed, and the records API refuses her create with 404, never 403                                                        | ✅     |
| APP-LIST-VIEWER-OWN-ROW-004        | `dataSource.mine` on a component other than a list, a gallery or a progress bar is refused when the config loads, naming `mine`                                                                                                                | ✅     |
| APP-LIST-VIEWER-OWN-ROW-005        | A gallery joins the reader's own row onto each card, so an enrol button inside a card enrols her in that course and a leave button removes her                                                                                                 | ✅     |
| APP-LIST-VIEWER-OWN-ROW-006        | A field of the reader's own joined row reads in the item's text as `$record.<as>.<field>`, a relationship by its linked record's display field, and reads empty on an item she has no row for; `$record.<as>` itself stays the joined row's id | ✅     |
| APP-LIST-VIEWER-OWN-ROW-007        | On a collection item page, a list of the item the page shows that joins the reader's own row reads `$record.<as>.<field>` of her row for that item, and reads empty where she has none; the page's own `$record` stays the item                | ✅     |
| APP-LIST-VIEWER-OWN-ROW-008        | A crud toggle with `mine` says through `aria-pressed` whether the reader's row exists, updates it after the write, and keeps its translated name in the page language                                                                          | ✅     |
| APP-LIST-VIEWER-OWN-ROW-009        | A to-do list on a page draws each step the reader ticked struck through, and the ticks she wrote, held in a table with a created-by field, are deleted with her account while another reader's stay                                            | ✅     |
| APP-LIST-VIEWER-OWN-ROW-010        | A crud toggle whose `onSuccess` is split into `created` and `deleted` shows the first after the press that makes the reader's row and the second after the press that removes it; a plain `onSuccess` applies to both                          | ✅     |
| APP-LIST-VIEWER-OWN-ROW-011        | When a toggle pressed from the keyboard moves its row in a sorted list, the focus follows that record's toggle to its new place, so a second Enter acts on the same record                                                                     | ✅     |
| APP-LIST-VIEWER-OWN-ROW-REGRESSION | Readers tick and untick their own lessons, a viewer is refused, a grid may not join, and a catalogue enrols and un-enrols                                                                                                                      | ✅     |

### Security and privacy

- `mine` reads only rows whose `user` field names the reader, and reads them through the related table's own read rules: another reader's row is never joined, counted or shown (`-001`, `-002`).
- `toggle` writes through the related table's create and delete permissions. A reader without them writes nothing; the records API answers her as it answers any write she may not make, with 404 (`-003`).
- The join is one batched read per page of items, never one read per item.
- A tick table that declares a `created-by` field loses every row its reader wrote, soft-deleted unticks included, when her account is erased; another reader's row of the same item stays (`-009`). Without that field the rows stay behind with their person cleared, so a per-reader table declares one.

### A single toggle button

A button whose action is a `crud` toggle with `mine` is a toggle button in the WAI-ARIA sense: the engine knows, per item, whether the reader's row exists, so the button carries `aria-pressed="true"` when it does and `"false"` when it does not, and the redraw after the write carries the new state (`-008`). A `$t:` name stays in the page's language through that redraw. Two buttons switched by `visibility.record` are the way to show two different words.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/data-source.ts` (`DataSourceMineSchema`); `operation: toggle` and `mine` on the crud action, a toggle without `mine` and `mine` on another operation both refused at decode.
- **Load-time check**: `mine` is honoured by `list`, `gallery` and `progress`; on any other component it is refused, naming `mine` (`-004`). The alias must not shadow a field of the bound table.
- **Runtime**: the per-page batched join behind list rows, list islands and gallery cards; `$record.<as>` in row visibility rules; the toggle in the button renderer, inside list rows and gallery cards.

### E2E spec ID → file mapping

| Spec ID range                                     | Spec file                                                      |
| ------------------------------------------------- | -------------------------------------------------------------- |
| APP-LIST-VIEWER-OWN-ROW-001 .. -009 + -REGRESSION | `specs/pages/data-components/data-list/viewer-own-row.spec.ts` |
