# Button Conditions & Outcomes

> Disable a button on some records, hide or disable it while a data component reads, and open a pre-filled picker on a record.

Use when the person asks: "grey out Send reminder when the client has no credits", "hide Export while the list is empty", "add a priority picker to each task", "say why the button is disabled".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: credit_balance, type: integer }
      - { id: 3, name: priority, type: single-select, options: [low, normal, high] }
pages:
  - name: task
    path: /tasks/:id
    dataSource: { table: tasks }
    components:
      - type: button
        label: Send reminder
        disabledWhen: { field: credit_balance, lt: 8 } # the grammar of visibleWhen
        disabledReason: 'Only $record.credit_balance credits left' # shown in a tooltip
        action: { type: automation, name: send-reminder }
      - type: button
        label: Set priority
        editSelect: # a menu with the current value checked
          field: priority
          label: Priority
          options: [{ value: low }, { value: normal }, { value: high }]
        action: { type: fetch, method: PATCH, url: /api/tables/tasks/records/$record.id }
      - type: button
        label: Export
        hiddenWhenRead: { component: tasks-grid, state: [loading, empty] } # or failed, nonEmpty
      - { type: table, props: { id: tasks-grid }, dataSource: { table: tasks } }
```

## Constraints on `disabledWhen`

- The button stays visible but unusable on matching records. `disabledReason` is a `$t:` key or text with `$record.<field>`. Row actions and button fields take the same pair.
- The server checks the whole record and sends only the verdict. A forced press answers `409 ACTION_DISABLED`.
- Refused at startup outside a record of a declared table: it needs a list row template, a single-record container or a page bound to one record.
- Refused on rows from a `system` source or a `collection` page, in the page `layout`, and inside a template from `app.components`.
- Refused: `disabledReason` without `disabledWhen`.
- It guards presses only. A run started by the manual trigger, an MCP call or an agent is not judged. To guard every road, start the automation with a `condition` step.
- Unlike `disabledWhen`, `props.disabled` is the same on every record.

## Constraints on reads and pickers

- `hiddenWhenRead` and `disabledWhenRead` follow a `table`, `kanban`, `list`, `kpi`, `chart` or `message-scroller`, named by `component` (its `props.id`) or by `channel`.
- The button returns once a later read leaves those states. This is not a permission; use `visibility` for that.
- Picking an `editSelect` option runs the `fetch` action with the pick as `$record.<field>`. With `multiple`, the `saveLabel` item sends the list of picks.
- Use `options` or `optionsSource`, never both.
- Refused at startup: `editSelect` outside a record (a row template, a single-record container, a page bound to one record, or a `dataSource.system` row).
- On a button whose action is not `fetch`, the picker is not drawn and the press runs the action directly.

## Prove it live

Open a task whose `credit_balance` is 5: Send reminder is greyed and its tooltip reads "Only 5 credits left". Click Set priority: the current priority is checked.
