# Undoing a Failed Run's Writes

> Give back the records a failed run created, changed or deleted, up to the last point you marked as kept.

Use when the person asks: "if the payment fails, don't keep the reservation", "undo everything if a step fails", "keep the invoice even if the charge fails", "roll back the changes".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: invoices
    fields: [{ id: 1, name: order_ref, type: single-line-text }]
  - name: stock
    fields: [{ id: 1, name: reserved, type: integer }]
automations:
  - name: invoice-order
    onFailure: rollback
    trigger: { type: webhook, method: POST }
    actions:
      - name: createInvoice
        type: record
        operator: create
        props: { table: invoices, data: { order_ref: '{{trigger.data.order}}' } }
      - { name: keepInvoice, type: flow, operator: commit, props: {} } # writes above are kept
      - name: reserveStock
        type: record
        operator: update
        props: { table: stock, id: '{{trigger.data.stockId}}', data: { reserved: 1 } }
      - name: chargeCard
        type: http
        operator: request
        props: { url: 'https://payments.riverside.example/charge', method: POST }
```

## Constraints

- Undone, newest first: the record writes since the run started or since its last `flow/commit`. It runs when the run fails, times out or is exhausted, and before each retry.
- A created record is deleted, an updated one gets its old values back, a deleted one comes back from the trash. A record written several times goes back to how it was before the run.
- A file the run replaces is removed when the run succeeds; an undone run gives it back.
- A person whose account was erased since is not put back: the field is left empty, a list goes without them, and a required field keeps who it holds. The rest of the write is undone.
- The run's error ends with a line such as `2 record writes undone, 1 left as it was: stock 12`. An undo met by another write is tried twice; a record then marked `(its undo was stopped twice by another write)` still holds what the run wrote: correct it by hand.
- Never undone: emails, requests, files a `file` or `document` step wrote, writes by called automations (a replay of a rolled-back run resends them); a record someone else wrote after the run, even another field; a record another record now points to, a purged record, a record the database refuses to change. A file carried in a record step's own value is removed with the write.
- Kept: the writes of a rejected approval, a `status: error` stop, a cancellation, a run completed with errors.
- Not a transaction: other readers see the writes until they are undone. A server stopping mid-undo finishes it at the next start, or within minutes on a server still running.
- `SOVRIUM_AUTOMATION_MAX_UNDO_WRITES` (1000 per run) and `SOVRIUM_AUTOMATION_MAX_UNDO_BYTES` (10 MiB per run) bound what a run keeps; the write past either fails its step, naming the variable.
- Refused at validation: a `flow/commit` step in an automation without `onFailure: rollback`.

## Prove it live

Make `chargeCard` fail: the invoice stays, the stock's `reserved` returns to its earlier value, and the run's error ends with the line counting the writes undone.
