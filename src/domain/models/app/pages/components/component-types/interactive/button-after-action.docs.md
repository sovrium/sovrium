# After a Button's Action Answers

> What a button does once its action has answered: a toast, closing the dialog around it, going to another page, or showing an error.

Use when the person asks: "show Invoice created after the click", "close the dialog once it is saved", "open the new invoice after creating it", "say something went wrong if it fails".

## Operation

No operation ships for this yet: edit the config below.

## Config

On success, effects run in order: the toast, `status`, a reset, `close`, then `navigate`, a redirect or `reload`. A failure runs none of them and shows the `onError` toast.

```yaml
pages:
  - name: invoices
    path: /invoices
    components:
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
      - type: button
        label: Send reminder
        action:
          type: fetch
          method: POST
          url: /api/reminders
          onSuccess: { type: toast, message: Reminder sent, close: true }
```

## Constraints on effects

- `close: true` closes the innermost dialog, sheet or popover around the control, or around a row action's table. Unset, a `crud` form closes after a write and a button closes nothing.
- `navigate` reads `$record.<field>`, and `$response.<field>` on a `fetch`. On an `automation` it reads the run: `$response.id`, `$response.status`, `$response.output.<path>`; it waits for the start, or the end with `await: true`. The page receives only the output values its controls name; an administrator receives them all.
- A relative address (`?saved=1`) resolves against the page. The toast follows the reader to the next page; a carried toast older than a minute is dropped.

## Constraints on refused pairings

- On a `fetch`: `navigate` with `reload` or `status`, and `close` with `reload`, are refused. `navigate` works only in the `fetch` mode.
- Refused: `close: true` with a success page, since nobody would read it.
- A button, row action or menu item has no form. On its `automation`, `crud`, `auth` or `navigate` action, `onSuccess.type` other than `navigate` is refused, and so are `preserveFields`, `title`, `message`, `actions`, `showSummary` and `redirect`. Write `onSuccess.navigate` to move on, or `onSuccess.toast` to confirm.
- `onError` takes only `toast`.
- `type: role-landing` belongs to an `auth` sign-in.
- `onSuccess.navigate` to another site (`https://…`) is refused on every control. Use a link, or list the site under `onSuccess.allowOrigins` (**Sending a member to another site**).

## Prove it live

Click Create the invoice on `/invoices`: "Creating the invoice…" turns into "Invoice created" and the browser lands on the new invoice's page.
