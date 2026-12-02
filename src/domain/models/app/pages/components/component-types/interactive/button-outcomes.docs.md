# Button Conditions & Outcomes

> Disable a button on some records, follow what a data component read, open a pre-filled picker, and choose what happens once its action answers.

A button can depend on its record, on what a table last read, and on how its action answered.

```yaml
- type: button
  label: Send reminder
  disabledWhen: { field: credit_balance, lt: 8 }
  disabledReason: 'Only $record.credit_balance credits left'
  action: { type: automation, name: send-reminder }
```

## Disabled on some records

`disabledWhen` keeps the button visible but unusable on matching records, in the grammar of `visibleWhen`. `disabledReason` (a `$t:` key or text with `$record.<field>`) shows why in a tooltip. Row actions and button fields take the same pair.

The server checks the whole record and sends only the verdict. A forced press answers `409 ACTION_DISABLED`.

:::details When `disabledWhen` is refused or not judged

- It needs a record of a declared table: a list row template, a single-record container or a page bound to one record. Outside one, at startup, it is refused.
- It is refused on rows from a `system` source or a `collection` page, in the page `layout`, and inside a template from `app.components`.
- `disabledReason` without `disabledWhen` is refused.
- It guards presses only. A run started by the manual trigger, an MCP call or an agent is not judged. To guard every road, start the automation with a `condition` step.
- Unlike `disabledWhen`, `props.disabled` is the same on every record.

:::

## Following what a table read

`hiddenWhenRead` and `disabledWhenRead` follow a `table`, `kanban`, `list`, `kpi`, `chart` or `message-scroller`, named by `props.id` or by `channel`:

```yaml
- type: button
  label: Export
  hiddenWhenRead: { component: invoices-grid, state: [loading, empty] } # or failed, nonEmpty
- type: button
  label: Refresh all
  disabledWhenRead: { channel: invoices, state: loading }
```

The button returns once a later read leaves those states. This is not a permission; use `visibility` for that.

## A pre-filled picker on a record

`editSelect` turns a button on a record into a menu with the current value checked. Picking one runs the `fetch` action with the pick as `$record.<field>`.

```yaml
- type: button
  label: Set priority
  editSelect:
    field: priority
    label: Priority
    options: [{ value: low }, { value: normal }, { value: high }]
  action: { type: fetch, method: PATCH, url: /api/tables/tasks/records/$record.id }
```

With `multiple`, the `saveLabel` item sends the list of picks. Use `options` or `optionsSource`, never both.

:::details When the picker is refused or not drawn

- Outside a record (a row template, a single-record container, a page bound to one record, or a `dataSource.system` row), it is refused at startup.
- On a button whose action is not `fetch`, the picker is not drawn and the press runs the action directly.

:::

## Once the action has answered

On success, effects run in order: the toast, `status`, a reset, `close`, then `navigate`, a redirect or `reload`. A failure runs none of them and shows the `onError` toast.

```yaml
- type: button
  content: Create the invoice
  action:
    type: fetch
    method: POST
    url: /api/invoices
    onSuccess:
      type: toast
      message: Invoice created
      loadingMessage: Creating the invoice… # one toast that turns into the result
      navigate: /invoices/$response.id # reads the answer's body
```

`close: true` closes the innermost dialog, sheet or popover around the control, or around a row action's table. Unset, a `crud` form closes after a write and a button closes nothing:

```yaml
- type: button
  label: Send reminder
  action:
    type: fetch
    method: POST
    url: /api/reminders
    onSuccess: { type: toast, message: Reminder sent, close: true }
```

`navigate` reads `$record.<field>`, and `$response.<field>` on a `fetch`. On an `automation` it waits for the start, or the end with `await: true`. A relative address (`?saved=1`) resolves against the page. The toast follows the reader to the next page.

:::details Pairings that are refused

- On a `fetch`: `navigate` with `reload` or `status`, and `close` with `reload`. `navigate` works only in the `fetch` mode.
- `close: true` with a success page: nobody would read it.
- A button, row action or menu item has no form: `onSuccess.type` is only `navigate`, and `preserveFields`, `title`, `message`, `actions`, `showSummary` and `redirect` are refused. `onError` takes only `toast`.
- `type: role-landing` belongs to an `auth` sign-in.
- `onSuccess.navigate` to another site (`https://…`) is refused on every control. Use a link, or list the site under `onSuccess.allowOrigins` (see **Sending a member to another site**).
- A carried toast older than a minute is dropped.

:::
