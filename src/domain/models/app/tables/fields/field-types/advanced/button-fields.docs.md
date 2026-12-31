# Button Fields

> A column that is a control rather than a value: it opens a URL, runs an automation or opens the record's call, and can be shown on some records only.

Use when the person asks: "add an Approve button on each request", "a button that ships the order", "only show Ship on pending orders", "grey out Buy when the balance is too low".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
- { id: 1, name: status, type: single-select, options: [pending, shipped] }
- { id: 2, name: credit_balance, type: integer }
- {
    id: 3,
    name: ship,
    type: button,
    label: Ship,
    action: automation,
    automation: ship-order,
    visibleWhen: { field: status, eq: pending },
  }
- id: 4
  name: buy
  type: button
  label: Buy # the text on the button, required
  action: automation
  automation: buy-credits
  disabledWhen: { field: credit_balance, lt: 8 }
  disabledReason: You need at least 8 credits.
```

<!-- sovrium:options ButtonFieldSchema -->

## Constraints

- A `button` stores nothing. It has no separate display name: name its column with `columns[].label` on a table or `recordFields[].label` on a record view.
- `action: url` needs `url`, `action: automation` needs `automation`, `action: call` needs nothing more. Refused at startup: any other value. URL and call buttons: **Button Links and Calls**.
- The automation must carry a `manual` trigger. A press waits for the run and answers `200` with its id and outcome.
- A run still going about two seconds before the idle guard (`SOVRIUM_REQUEST_IDLE_TIMEOUT_S`, 10 seconds by default) answers `202` with `{ runId, status }`; the person reads _The action is under way._ The run completes on its own; its outcome is in the run history under that `runId`. Widening the guard widens the wait.
- `visibleWhen` tests a record field with `eq`, `neq`, `in`, `notIn`, `contains`, `gt`, `lt`, `gte`, `lte`, `isEmpty: true` or `isNotEmpty: true`; several operators must all hold. Without it, the button shows on every record.
- A condition may test a checkbox: `visibleWhen: { field: approved, eq: true }` shows the button once the box is ticked.
- A presence flag treats a missing value and an empty text, list or object alike.
- `disabledWhen`, in the same grammar, keeps the button drawn but disabled; `disabledReason` shows in a tooltip and as its accessible description.
- `visibleWhen` decides what is drawn, not what may run: the automation keeps its own `requiredRole` and `permissions.trigger`, checked again at the invoke endpoint.
- The server judges the condition on the whole record, even fields the reader may not read; the page only learns the button is disabled.
- A direct press answers `404` for a hidden button, and `409 ACTION_DISABLED` with the reason for a disabled one.
- Refused: a condition on a write-only field's own value (`disabledWhen: { field: api_key, isEmpty: true }`). Use `visibility.record` on `_writeOnly.<field>`, and a guard step in the automation.

## Prove it live

The grid shows Ship on pending orders only; pressing it answers `200` and the run history lists one `ship-order` run.
