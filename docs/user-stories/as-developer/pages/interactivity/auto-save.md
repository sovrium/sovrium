# Auto-Save / Live Editing

> **Feature Area**: Pages - Auto-Save / Live Editing
> **E2E Specs**: `specs/pages/interactivity/auto-save/`

---

## Overview

Sovrium provides configurable auto-save behavior for editable components (table, form, kanban, calendar). When enabled, user edits are automatically persisted to the database without requiring an explicit "Save" button — similar to Airtable and Notion. Auto-save supports debounced timing, save status indicators, optimistic UI updates, error recovery with retry, and conflict resolution.

### Key Design Decisions

- **Manual by default**: when `autoSave` is omitted, an edit is saved on an explicit confirm
- **Configuration-driven**: `autoSave.saveMode` controls the persistence strategy per component
- **Orthogonal to editability**: `columns[].editable` controls _whether_ a cell is editable; `autoSave.saveMode` controls _when/how_ edits persist
- **CRUD update, always**: auto-save derives a CRUD update from the component's `dataSource.table`. There is no per-component override.

### Schema Reference

```yaml
# src/domain/models/app/pages/components/auto-save.ts
autoSave:
  saveMode: auto | onBlur | manual # default: manual; auto saves 500 ms after the last keystroke
  saveIndicatorPosition: inline # inline | toast | toolbar
```

### Related stories

- Inline editing (US-PAGES-DATA-COMPONENTS-DATA-TABLE-003), for the table
- CRUD operations (US-RECORDS-API-CRUD-OPERATIONS), for every component
- Data form component (US-PAGES-DATA-COMPONENTS-DATA-FORM), for the form
- Kanban drag (US-PAGES-DATA-COMPONENTS-DATA-KANBAN), for the kanban
- Calendar interaction (US-PAGES-DATA-COMPONENTS-DATA-CALENDAR), for the calendar
- Real-time subscriptions (US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS), complementary

---

## US-PAGES-INTERACTIVITY-AUTO-SAVE-001: Save Mode Configuration

**As a** developer,
**I want to** configure a `saveMode` on editable components,
**so that** I can choose how user edits are persisted (auto, onBlur, or manual).

### Configuration

```yaml
pages:
  - name: orders
    path: /orders
    components:
      # Airtable-like: auto-save with debounce
      - type: table
        dataSource:
          table: orders
        columns:
          - field: name
            editable: true
          - field: status
            editable: true
        autoSave:
          saveMode: auto

      # Notion-like: save when field loses focus
      - type: form
        dataSource:
          table: orders
          mode: single
          param: id
        autoSave:
          saveMode: onBlur

      # Explicit save button (default, backward compatible)
      - type: table
        dataSource:
          table: products
        columns:
          - field: name
            editable: true
        autoSave:
          saveMode: manual
```

### Acceptance Criteria

| Spec ID                          | Criterion                                                                      | Status |
| -------------------------------- | ------------------------------------------------------------------------------ | ------ |
| APP-AUTOSAVE-001                 | `autoSave.saveMode: 'auto'` enables debounced auto-save on table               | ✅     |
| APP-AUTOSAVE-002                 | `autoSave.saveMode: 'onBlur'` triggers save when edited field loses focus      | ✅     |
| APP-AUTOSAVE-003                 | `autoSave.saveMode: 'manual'` requires explicit save action (current behavior) | ✅     |
| APP-AUTOSAVE-004                 | Default saveMode is `'manual'` when autoSave is omitted (backward compatible)  | ✅     |
| APP-AUTOSAVE-005                 | Schema validation rejects invalid saveMode values                              | ✅     |
| APP-AUTOSAVE-SAVEMODE-REGRESSION | Save mode configuration regression test                                        | ✅     |

### Implementation References

---

## US-PAGES-INTERACTIVITY-AUTO-SAVE-002: Debounce & Timing

**As a** developer,
**I want to** configure the debounce interval for auto-save,
**so that** I can balance responsiveness with API efficiency.

### Configuration

```yaml
pages:
  - name: tasks
    path: /tasks
    components:
      - type: table
        dataSource:
          table: tasks
        columns:
          - field: title
            editable: true
        autoSave:
          saveMode: auto
```

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                             | Status |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOSAVE-006                 | An auto-saved field is saved 500 ms after the last keystroke, not before                                                              | ✅     |
| APP-AUTOSAVE-007                 | A keystroke inside the 500 ms wait starts it again, so a pause in typing is what saves                                                | ✅     |
| APP-AUTOSAVE-008                 | Rapid edits within debounce window batch into a single save request                                                                   | ✅     |
| APP-AUTOSAVE-009                 | Navigating away triggers immediate flush of pending save                                                                              | ✅     |
| APP-AUTOSAVE-010                 | `autoSaveDebounceMs` and `showSaveIndicator` are refused when the config is read, naming the fixed 500 ms and the status always shown | ✅     |
| APP-AUTOSAVE-DEBOUNCE-REGRESSION | Debounce timing regression test                                                                                                       | ✅     |

### Implementation References

---

## US-PAGES-INTERACTIVITY-AUTO-SAVE-003: Save Status Indicator

**As a** developer,
**I want to** show a save status indicator,
**so that** users have visual feedback about whether their edits are saved.

### Configuration

```yaml
pages:
  - name: orders
    path: /orders
    components:
      - type: table
        dataSource:
          table: orders
        columns:
          - field: name
            editable: true
        autoSave:
          saveMode: auto
          saveIndicatorPosition: inline # inline | toast | toolbar
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                      | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTOSAVE-011                  | An auto-saved table always shows its save status (Idle / Saving... / Saved / Error), with no option to hide it                 | ✅     |
| APP-AUTOSAVE-012                  | Indicator transitions: idle -> saving -> saved (with auto-dismiss after 2s)                                                    | ✅     |
| APP-AUTOSAVE-013                  | Indicator shows error state with retry option on save failure                                                                  | ✅     |
| APP-AUTOSAVE-014                  | `saveIndicatorPosition: 'inline'` shows indicator near the edited cell                                                         | ✅     |
| APP-AUTOSAVE-015                  | `saveIndicatorPosition: 'toast'` shows indicator as a toast notification                                                       | ✅     |
| APP-AUTOSAVE-016                  | `saveIndicatorPosition: 'toolbar'` shows indicator in component toolbar area                                                   | ✅     |
| APP-AUTOSAVE-050                  | While a cell edit of an auto-saved table is saving, the edited row shows a single « Saving… », its save status, and stays busy | ✅     |
| APP-AUTOSAVE-INDICATOR-REGRESSION | Save status indicator regression test                                                                                          | ✅     |

### Implementation References

---

## US-PAGES-INTERACTIVITY-AUTO-SAVE-004: Data Table Auto-Save

**As a** developer,
**I want to** configure auto-save with inline editing in data tables,
**so that** cell edits are automatically persisted without a save button.

### Configuration

```yaml
pages:
  - name: orders
    path: /orders
    components:
      - type: table
        dataSource:
          table: orders
        columns:
          - field: name
            editable: true
          - field: status
            editable: true
          - field: total
            editable: false # read-only column
        autoSave:
          saveMode: auto
          saveIndicatorPosition: inline
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                | Status |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOSAVE-017                  | Data table with `autoSave.saveMode: 'auto'` persists cell edit after debounce                                                            | ✅     |
| APP-AUTOSAVE-018                  | Only the changed cell value is sent in the PATCH update payload                                                                          | ✅     |
| APP-AUTOSAVE-019                  | Multiple cells edited rapidly batch into per-row save operations                                                                         | ✅     |
| APP-AUTOSAVE-020                  | Editing a different row flushes pending save for the previous row                                                                        | ✅     |
| APP-AUTOSAVE-021                  | Auto-save respects column-level `editable: false` (no save triggered)                                                                    | ✅     |
| APP-AUTOSAVE-022                  | A reader the table's `update` refuses sees the value with no inline editor, and a direct update answers 404 and leaves the row unchanged | ✅     |
| APP-AUTOSAVE-DATATABLE-REGRESSION | Data table auto-save regression test                                                                                                     | ✅     |

### Implementation References

- Extends: US-PAGES-DATA-COMPONENTS-DATA-TABLE-003 (Inline Editing)
- Related: APP-PAGES-DATATABLE-031 (an edit is persisted after confirmation in `manual` mode)

---

## US-PAGES-INTERACTIVITY-AUTO-SAVE-005: Form Auto-Save

**As a** developer,
**I want to** configure auto-save on form components,
**so that** users do not lose work when editing records.

### Configuration

```yaml
pages:
  - name: order-detail
    path: /orders/:id
    components:
      - type: form
        dataSource:
          table: orders
          mode: single
          param: id
        fields:
          - field: name
          - field: description
          - field: status
        autoSave:
          saveMode: onBlur
          saveIndicatorPosition: toolbar
```

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                     | Status |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOSAVE-023             | Form with `autoSave.saveMode: 'auto'` persists field changes after debounce                                                                   | ✅     |
| APP-AUTOSAVE-024             | Form with `autoSave.saveMode: 'onBlur'` persists field value on blur                                                                          | ✅     |
| APP-AUTOSAVE-025             | Form validation errors prevent auto-save (indicator shows validation state)                                                                   | ✅     |
| APP-AUTOSAVE-026             | Form auto-save only sends changed fields in the PATCH update payload                                                                          | ✅     |
| APP-AUTOSAVE-027             | Form with `dataSource.mode: 'single'` in edit mode supports auto-save                                                                         | ✅     |
| APP-AUTOSAVE-028             | A form that adds a record (a `forms[]` entry placed with `formRef`) does NOT auto-save                                                        | ✅     |
| APP-AUTOSAVE-040             | An auto-saving form bound to a record whose multi-select holds options sends no write when the page is opened and nothing is edited           | ✅     |
| APP-AUTOSAVE-041             | Ticking one more option of that multi-select sends exactly one write, and the page taking that write back sends no other                      | ✅     |
| APP-AUTOSAVE-042             | An auto-saving form bound to a record whose multi-select holds no option sends no write when the page is opened                               | ✅     |
| APP-AUTOSAVE-043             | Opening an auto-saving form never stores its default into a field the record leaves empty; the field is stored once the reader picks a value  | ✅     |
| APP-AUTOSAVE-044             | What the reader types into the form before it becomes interactive is saved like any other edit, and nothing it did not touch is saved with it | ✅     |
| APP-AUTOSAVE-045             | A tick the reader changes on a field the record leaves empty is stored, whichever way she changes it, even onto the form's default            | ✅     |
| APP-AUTOSAVE-046             | A number changed past what a floating-point reading can tell apart is still stored exactly as typed                                           | ✅     |
| APP-AUTOSAVE-047             | When the reader goes back to an earlier value while a save is still on its way, the value she left is what the record ends up holding         | ✅     |
| APP-AUTOSAVE-048             | A list of values the reader leaves alone is not written when the page is opened                                                               | ✅     |
| APP-AUTOSAVE-049             | A date and time kept in a zone other than the browser's opens on its own wall-clock time and is not written when the page is opened           | ✅     |
| APP-AUTOSAVE-FORM-REGRESSION | Form auto-save regression test                                                                                                                | ✅     |

### Writes are counted, not timed

An auto-saving form writes only what the reader changed. A value the form shows exactly as it read it is not a change, whatever its type: a multi-select's list of options, a date and time, a relationship's links. Opening a page, and the page taking back a write it made, are not edits. `-040` to `-042` count the `PATCH` requests the page sends over several save windows, with the stored value as the positive control, so a loop of writes fails them however fast or slow the machine is.

### What opening a form never writes, and what it must still save

A form field's `defaultValue` is the value a NEW record starts on (its own description says so). On a form editing a record, a field the record leaves empty is not a field the reader filled in: opening the page stores nothing into it, whatever the form shows, and the value is stored once the reader changes the field (`-043`). The same holds for a default read from the page address. The rule is "opening a page writes nothing": an open is a read, a viewer opening the page must not write, and a write nobody made would also reach the record's history under the reader's name.

What the reader types is the opposite case. A reader on a slow connection can type into the form the server drew before its interactive code arrives; that text is carried into the form when it becomes interactive, and it is an edit like any keystroke after it. It must be saved without a further keystroke, and nothing else the form opened on may be saved with it (`-044`).

### A reader's change is always stored, and only hers

The form compares by value, never by text, and it compares with what the record STORES. Three rules follow.

- **Every change the reader makes is stored, for every type.** On a field the record leaves empty, the form's default is only what the form opens on: once she changes the field, her value is stored even when it equals the default, and a tick she removes is stored as unticked (`-045`). Leaving the field as it opened stores nothing (`-043`).
- **A value is compared as the value it is, at its full precision.** A number is compared as its decimal text, never through a floating-point reading that would make two different amounts look equal (`-046`); a list as its items, whatever its encoding (`-048`); a date and time as the wall-clock reading in the column's own zone, whatever the browser's zone (`-049`).
- **The last value the reader leaves is what is stored.** A save remembers what it sent at the moment it sends it, not when its answer arrives, so going back to an earlier value while a save is on its way is a change, and is sent (`-047`).

### Implementation References

- Depends on: US-PAGES-DATA-COMPONENTS-DATA-FORM (Form component)
- Auto-save hook: `src/presentation/islands/crud-form-island/use-auto-save.ts` (the comparison of what the form holds with what it read)

---

## US-PAGES-INTERACTIVITY-AUTO-SAVE-006: Kanban & Calendar Auto-Save

**As a** developer,
**I want to** configure auto-save on kanban drag-drop and calendar event moves,
**so that** visual rearrangements are immediately persisted.

### Configuration

```yaml
pages:
  - name: board
    path: /board
    components:
      # Kanban with auto-save (replaces explicit persistAction)
      - type: kanban
        dataSource:
          table: tasks
        kanbanGroupBy:
          field: status
        card:
          children:
            - type: text
              content: $record.title
        autoSave:
          saveMode: auto

      # Calendar with auto-save
      - type: event-calendar
        dataSource:
          table: events
        dateField: startDate
        endDateField: endDate
        labelField: title
        autoSave:
          saveMode: auto
```

### Acceptance Criteria

| Spec ID                        | Criterion                                                                   | Status |
| ------------------------------ | --------------------------------------------------------------------------- | ------ |
| APP-AUTOSAVE-029               | Kanban with `autoSave` persists drag-drop without explicit `persistAction`  | ✅     |
| APP-AUTOSAVE-030               | Kanban auto-save updates the groupBy field value after card drop            | ✅     |
| APP-AUTOSAVE-031               | Calendar with `autoSave` persists event date changes after drag             | ✅     |
| APP-AUTOSAVE-032               | Failed save on kanban reverts card to original column (optimistic rollback) | ✅     |
| APP-AUTOSAVE-033               | Failed save on calendar reverts event to original time slot                 | ✅     |
| APP-AUTOSAVE-VISUAL-REGRESSION | Kanban and calendar auto-save regression test                               | ✅     |

### Implementation References

- Depends on: US-PAGES-DATA-COMPONENTS-DATA-KANBAN (Kanban drag)
- Depends on: US-PAGES-DATA-COMPONENTS-DATA-CALENDAR (Calendar interaction)

---

## US-PAGES-INTERACTIVITY-AUTO-SAVE-007: Error Recovery

**As a** developer,
**I want to** configure auto-save to handle errors and conflicts gracefully,
**so that** users do not lose data.

### Configuration

```yaml
pages:
  - name: orders
    path: /orders
    components:
      - type: table
        dataSource:
          table: orders
        columns:
          - field: name
            editable: true
        autoSave:
          saveMode: auto
          saveIndicatorPosition: inline
```

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                          | Status |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTOSAVE-034              | Network error during save triggers automatic retry with exponential backoff (three retries)                        | ✅     |
| APP-AUTOSAVE-035              | After three failed retries, indicator shows persistent error with manual retry button                              | ✅     |
| APP-AUTOSAVE-036              | A save over a concurrently-changed record is refused with 409, not silently applied, and surfaces a conflict alert | ✅     |
| APP-AUTOSAVE-037              | Optimistic UI: cell shows new value immediately, reverts on save failure                                           | ✅     |
| APP-AUTOSAVE-038              | Pending saves are flushed before page navigation (beforeunload guard)                                              | ✅     |
| APP-AUTOSAVE-039              | Multiple simultaneous saves are queued (no parallel writes to same record)                                         | ✅     |
| APP-AUTOSAVE-ERROR-REGRESSION | Error recovery regression test                                                                                     | ✅     |

### Implementation References

- Related: US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-006 (Optimistic updates, APP-REALTIME-041..047)
