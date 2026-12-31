# Actions & Responses

> What a button or form does with `action`, what follows with `onSuccess` and `onError`, and what the button shows while it runs.

Use when the person asks: "add a Delete button that asks first", "a button that runs the invoice automation", "go back to the list after saving".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: tasks
    fields: [{ id: 1, name: title, type: single-line-text }]
automations:
  - name: send-invoices
    trigger: { type: manual }
    actions: [{ name: list, type: record, operator: list, props: { table: tasks } }]
pages:
  - name: task
    path: /tasks/:id
    dataSource: { table: tasks, mode: single, param: id }
    components:
      - type: button
        content: Delete
        confirm: { title: Delete this task?, message: This cannot be undone., irreversible: true }
        action:
          type: crud
          operation: delete # create, update or delete; table is required
          table: tasks
          onSuccess: { type: navigate, navigate: /tasks }
          onError: { toast: { variant: error, message: Delete failed } }
      - type: button
        content: Send invoices
        action:
          type: automation
          name: send-invoices
          await: true # wait for the run to end before onSuccess or onError
          pendingLabel: Sending invoices…
          onSuccess: { toast: { variant: success, message: Invoices sent } }
```

## Constraints

- Action types: `crud`, `auth`, `navigate`, `fetch`, `automation`, `fill`, `seek` (a media player).
- On a record page, update and delete act on the page's record, or on the record of the `mode: single` component around the button.
- A button's `confirm` is the question itself, or an object (`title`, `message`, `confirmLabel`, `cancelLabel`, `irreversible` for a solid destructive confirm button). It asks first whatever the button's `action` is, and nothing runs until the reader says yes. A `crud` action takes `confirm: true` with `confirmMessage`.
- A handler's `type` is `navigate`, `reset`, `message`, `successPage` or `role-landing`. Beside it, `toast` shows a notification, `message` and `title` set inline copy, `actions` adds follow-up buttons to a success page, `close` closes the overlay the control sits in (**Interactive Components**).
- A toast with a button, such as Undo, stays until closed; Alt+T (Option+T on macOS) focuses the newest toast.
- Refused by `sovrium validate`, naming the page: `http://`, `https://` or `//` in `navigate` or a success page's `redirect`. Use a link for another site.
- A follow-up button's `url` takes `http(s)://` or a path. Refused, naming the field: `javascript:`, `data:`, `mailto:`, `//`.
- A delete button shows only to readers the table's `permissions.delete` admits. With no `content`, it reads the page language's word for delete.

## Constraints while it runs

- An `automation`, `fetch` or `crud` button is disabled with a spinner and "Saving…", "Running…" or "Sending…" until the answer; `pendingLabel` renames it. A second press sends nothing.
- Without `await`, `onSuccess` shows once the run is accepted. A run that ends `failed` runs `onError`. A form shows `onError.toast`, keeps what was typed and stays on the page.
- A run outlasting the request (about 8 seconds) answers `202`. With `await: true`, the button reads "Started. It finishes in the background." (`sovrium.action.startedInBackground`) and runs neither handler.
- Each automation press sends a random `Idempotency-Key`. A repeat within five minutes, in the same organisation, gets the first answer with `Idempotency-Replayed: true`; the same key with other `inputData` answers `422` `IDEMPOTENCY_MISMATCH`. Answers over 64 KB are not kept.
- A `fetch`, `automation`, `auth` or `toast` button, and any button with a `confirm`, stays disabled until the page's script has run; an automation button, or one with a `confirm`, stays disabled with JavaScript off.

## Prove it live

Press Delete on `/tasks/1`, confirm: the browser lands on `/tasks` and the task is gone from the list.

## Related use cases

- **Calling an Address from a Button**, **Refreshing After a Write**, **Filling a Form Field from a Button**, **Account Forms**.
