# Button Fields

> **Feature Area**: Tables - Field Types - Button
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-ADVANCED-BUTTON: Button Fields

**As a** developer,
**I want to** define button fields for triggering actions,
**so that** I can add interactive controls to records.

### Configuration

```yaml
tables:
  - id: 1
    name: orders
    fields:
      - id: 1
        name: mark_shipped
        type: button
        label: 'Mark as Shipped'
        action: automation
        automation: update_order_status
```

### Acceptance Criteria

| Spec ID                                               | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                      | Status |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TABLES-FIELD-TYPES-BUTTON-001                     | Creates no database column for a button field (UI-only)                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-002                     | Rejects an action outside the url/automation vocabulary                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-003                     | Runs the named automation when the button is invoked                                                                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-004                     | Renders the button only on records satisfying visibleWhen                                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-005                     | Logs button action execution in audit trail                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-006                     | Rejects a button with `action: url` when `url` is missing                                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-007                     | Rejects a button with `action: automation` when `automation` is missing                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-008                     | Returns 404 when the caller may not write the record                                                                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-009                     | Returns 404 for a field that is not an automation button                                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-010                     | Refreshes the listing after a run that changed the record                                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-011                     | Reports a refused run as unavailable rather than as a failure                                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-012                     | A table carrying a button and a lookup accepts creates and updates, and the lookup reads the linked value                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-013                     | A table carrying a button and a count accepts creates and updates, and the count reads the linked records                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-REGRESSION              | User can complete full button workflow                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-014                     | A `record-field` on a button field draws the button on the record page, and pressing it runs the automation on that record                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-015                     | A `record-field` on a button field draws nothing on a record that does not satisfy `visibleWhen`                                                                                                                                                                                                                                                                                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-016                     | A `record-field` on a button field draws nothing for a role the field's read permission leaves out                                                                                                                                                                                                                                                                                                                             | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-RECORD-FIELD-REGRESSION | A sales desk creates a quote from an accepted opportunity's page                                                                                                                                                                                                                                                                                                                                                               | [ ]    |
| APP-TABLES-FIELD-TYPES-BUTTON-017                     | A button whose `disabledWhen` holds for its record is drawn `aria-disabled` and stays focusable; pressing it runs nothing, and its `disabledReason` shows on hover and on focus and is its accessible description                                                                                                                                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-018                     | A disabled button that declares no `disabledReason` is `aria-disabled` with no tooltip and no accessible description                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-019                     | A press of a disabled button sent straight to its route is refused with 409 `ACTION_DISABLED` and the reason, and runs nothing, while a press on an enabled record runs                                                                                                                                                                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-020                     | A press on a record where the button's `visibleWhen` does not hold answers 404, exactly as a button that does not exist                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-021                     | A caller the write gate refuses gets the 404 of an absent button on a disabled record, never the 409 that would describe it                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-022                     | A `disabledWhen` on a field the reader may not read still disables the button, the record read gives the page only the disabled control's id, and the press is still refused                                                                                                                                                                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-023                     | A button field drawn inside the edit form of a record is drawn on that record: where its `disabledWhen` holds it is `aria-disabled` and focusable, its `disabledReason` shows on hover and on focus and is its accessible description, and pressing it runs nothing                                                                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-024                     | On a table whose rows a member writes only through a grant, a button pressed on a record no grant admits her answers exactly as a press on a record that does not exist, 404 body for body, and its automation does not run                                                                                                                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-025                     | A url button opens its address with each `$record.<field>` replaced by the URL-encoded value of the record it is pressed on, in the grid and on the record page                                                                                                                                                                                                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-026                     | A `$record.<field>` the reader may not read resolves to nothing, and an address that comes out neither a same-origin path nor an http(s) URL is not followed                                                                                                                                                                                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-027                     | On a grid bound to a public view, a url button naming a field the view leaves out resolves it to nothing, and that field name never reaches the page                                                                                                                                                                                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-028                     | A press whose run has not ended within the request budget (waiting for a concurrency slot, or still running) answers `202` with the run id and its status; a press that ends in time still answers `200`, and every accepted run completes                                                                                                                                                                                     | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-029                     | A pressed button whose run waits its turn tells the person the action is under way, never that it could not be run                                                                                                                                                                                                                                                                                                             | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-030                     | A presence flag `_writeOnly.<field>` in a button field's or a row action's `visibleWhen` or `disabledWhen`, or a record-bound button's `disabledWhen`, is refused when the config is read, naming the flag and `visibility.record`                                                                                                                                                                                             | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-031                     | An automation a button starts can guard on the presser's presence flag: a record with no value, or a presser the field's read rule leaves out, stops the run before its action                                                                                                                                                                                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-032                     | A condition on a write-only field's own value in a button field's or a row action's `visibleWhen` or `disabledWhen`, or a record-bound button's `disabledWhen`, is refused by `sovrium validate` and at start, naming the control, the option and the field and pointing at `visibility.record` and a guard in the automation; the same controls on a plain field validate, and the gate drawn with `visibility.record` starts | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-033                     | The sheet a row opens draws each button field as a button named by its `label`, never by its field name, and pressing it acts on that record as in the grid: an `automation` button runs its automation, a `url` button opens its address with each `$record.<field>` read from that record                                                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-034                     | The sheet that creates a record draws no button field, neither a control nor a label, since there is no record yet for it to act on, and the record is created without it                                                                                                                                                                                                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-035                     | In the edit form of a record, a `url` button whose whole address is a field of the record goes nowhere when the record holds an address of the app that is neither a page nor a stored file, and follows a page of the app in place                                                                                                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-036                     | A button shown or disabled by a checkbox field answers a press as the grid draws it, on SQLite and on PostgreSQL                                                                                                                                                                                                                                                                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-BUTTON-037                     | The button a `record-field` draws for a button field reads its label, and the reason it is disabled, in the language of the page, as the grid does                                                                                                                                                                                                                                                                             | ✅     |

### A button on a record page (`-014` … `-016`)

A `record-field` on a button field draws, on the page of one record, the same button the grid draws: gated by `visibleWhen` on the page's record, hidden from a role the field's read permission leaves out, and running its automation against that record through the same record-scoped route, under the same write check. The label is read in the language of the page there too (`-037`).

### A button disabled on some records (`-017` … `-023`)

Decisions: DEC-692, DEC-693.

```yaml
tables:
  - name: projects
    fields:
      - { name: credit_balance, type: integer }
      - name: start_sprint
        type: button
        label: Start a sprint
        action: automation
        automation: start-sprint
        disabledWhen: { field: credit_balance, lt: 8 }
        disabledReason: You need at least 8 credits.
```

`visibleWhen` removes the button; `disabledWhen`, in the same grammar, keeps it in place, marked `aria-disabled` and still focusable, and shows `disabledReason` in a tooltip on hover and on focus, also announced as its accessible description. The server decides the verdict on the whole record, even when the condition names a field the reader may not read, and sends the page only which buttons are disabled (`_disabled: ['field:start_sprint']` on the record). The press route keeps its order: the dispatch, write and role gates first, each answering 404; then `visibleWhen`, which answers 404 too when it does not hold; then `disabledWhen`, which answers 409 with the reason. The 409 tells a reader that the condition holds, one bit about a field she may not read, the same bit the disabled button shows her. `disabledWhen` guards the press: a run started another way is not judged by it, and a `condition` step at the head of the automation guards every road.

The edit form of one record draws the record's button fields too. The form edits one record, so its buttons are drawn on that record exactly as the grid's are: disabled with their reason where `disabledWhen` holds (`-023`). Decision: DEC-715.

### A button judged on a ticked box (`-036`)

The press reads a checkbox through its type, as the grid does, on both engines, so what is drawn is what runs: a button whose `visibleWhen` reads `{ field: approved, eq: true }` is drawn on an approved record and runs when pressed. The same holds for `disabledWhen` and its 409.

### A gate on a write-only presence flag (`-030`, `-031`)

Decision: DEC-1314.

A write-only field's presence flag, `_writeOnly.<field>`, is given to a reader beside her projection of a record, and only for a field her read rule lets her read. A button field's and a row action's `visibleWhen` and `disabledWhen`, and a record-bound button's `disabledWhen`, are judged by the server on the stored row, which carries no flag. A condition on one is refused when the config is read, and the refusal points at the two places presence belongs (`-030`):

- **What the page draws** reads the flag through `visibility.record`, judged for each reader with her flag.
- **What may run** is guarded inside the automation: a record step of a run a person started, by a button or by hand, answers her presence flags beside the mask, so a `filter` step can stop the run while the value is missing (`-031`).

```yaml
automations:
  - name: sync-integration
    trigger: { type: manual, requiredRole: member }
    actions:
      - name: read
        type: record
        operator: read
        props: { table: integrations, id: '{{trigger.data.input.recordId}}' }
      - name: keySet
        type: filter
        operator: continue
        props:
          condition:
            conditions:
              [{ field: '{{read.record._writeOnly.api_key}}', operator: equals, value: 'true' }]
          onFalse: stop
```

A presser the field's read rule leaves out holds no flag, and a guard written "continue only when set" stops her run: a gate on a flag the reader was not given fails closed. A run nobody started (a schedule, a record trigger) reads write-only values as stored and is given no flag; it tests the value itself.

### A button whose url names its record (`-025` … `-027`)

Decision: DEC-1061.

```yaml
tables:
  - name: cases
    fields:
      - { id: 1, name: reference, type: single-line-text }
      - { id: 2, name: portal, type: url }
      - id: 3
        name: open_case
        type: button
        label: Open case
        action: url
        url: /cases/$record.id?ref=$record.reference
      - {
          id: 4,
          name: open_portal,
          type: button,
          label: Open portal,
          action: url,
          url: $record.portal,
        }
```

Each `$record.<field>` in the `url` reads the record the button is drawn on, wherever button fields are drawn: the grid, a record page's `record-field`, a drawer and an edit form. A value placed inside the address is URL-encoded (`Dossier Martin & fils` becomes `Dossier%20Martin%20%26%20fils`); a token that is the whole `url` is the address itself, so a `url` field can hold the destination. A field the reader may not read resolves to nothing, and neither its value nor its name reaches the page: a record page receives the finished address, and the grid, drawer and edit form a template from which every token naming such a field was removed on the server. The resolved address then goes through the same check every followed address does: a same-origin path or an `http(s)` URL is opened, anything else (`javascript:`, `data:`, a relative path) opens nothing. A `url` with no token is unchanged. Out of scope: tokens in `automation` buttons and `$currentUser` in the `url`.

### Implementation References
