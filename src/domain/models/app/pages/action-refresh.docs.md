# Refreshing After a Write

> What a page redraws after a button or form changes data, and when to ask for a full redraw with `onSuccess.reload`.

Use when the person asks: "the list doesn't update after I save", "refresh the totals after the import", "the new record is not in the list", "reload the page after the automation".

## Operation

No operation ships for this yet: a write refreshes what it changed with nothing to declare. Edit the config below only for a full redraw.

## Config

```yaml
tables:
  - name: invoices
    fields: [{ id: 1, name: number, type: single-line-text }]
automations:
  - name: recompute-totals
    trigger: { type: manual }
    actions: [{ name: list, type: record, operator: list, props: { table: invoices } }]
pages:
  - name: invoices
    path: /invoices
    components:
      - type: button
        content: Recompute totals
        action:
          type: automation
          name: recompute-totals
          await: true # the refresh then shows what the run wrote
          onSuccess: { reload: true, toast: { message: Totals updated } } # reload needs a toast message
```

## Constraints

- A write refreshes every element reading a table it changed, once each. An element fed by a `system` endpoint is read again after any write of the page.
- `onSuccess.reload: true` redraws the whole page in place, keeping scroll and focus, for values the server read when it drew the page. It runs only on success.
- Refused at config load: `status` beside `reload` (keep one); `onSuccess.refetch`, which has been removed (delete the line).
- A list already showing the edited record takes the saved record from the answer. One whose filter or order names a changed field reads again, and the record leaves it with « Saved. This list does not show it. »
- A write whose answer does not say what it changed (an account or file route) changes no table: only elements reading an endpoint read again.
- A write sent to another site refreshes nothing: end its action with `reload: true`.
- Without `await: true`, a run that answers before it ends is followed for thirty seconds.
- Lists and cards the server drew are redrawn in place. A part holding unsaved input, whose text field has the focus, or from which a dialog, alert dialog or sheet is open, waits, marked `data-refresh-deferred="true"`, and is redrawn once that ends.

## Prove it live

Press Recompute totals: the toast reads "Totals updated" and the page shows the new totals without a visible reload.
