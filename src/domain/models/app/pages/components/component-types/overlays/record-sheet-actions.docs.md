# Record Sheet Fields and Actions

> Choose how a record sheet draws each field, rename stored values, read a system endpoint, and add footer buttons acting on the record.

Use when the person asks: "add an Approve button to the claim panel", "show the answers as a readable list", "show processed instead of done", "only show Approve on pending claims", "make the panel read-only".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: claims
    fields:
      - { id: 1, name: status, type: single-select, options: [Pending, done] }
      - { id: 2, name: answers, type: json }
pages:
  - name: claims
    path: /claims
    components:
      - type: sheet
        id: claim-detail
        dataSource: { table: claims }
        recordFields:
          - { name: status, type: single-select, valueLabels: { done: processed } }
          - name: answers
            type: json
            renderAs: key-value # one term per key, nested objects as titled groups
            keyLabels: { retry_after: Retry after }
        actions:
          - label: Approve
            visibleWhen: { field: status, eq: Pending }
            action:
              {
                type: automation,
                name: approve-claim,
                inputData: { claim: $record.id },
                await: true,
              }
          - label: Delete
            variant: destructive
            confirm: Delete this claim?
            action: { type: crud, operation: delete, table: claims }
```

## Constraints on fields

- `recordFields` entries take a `label` and a `renderAs`: `text` (the default), `json`, `list`, `key-value` or `code`.
- `valueLabels` renames stored values on a read-only entry. On a `key-value` entry it renames the values inside the block, list items included; `keyLabels` names the keys.
- A dotted name, such as `_admin.linkedRecord.table`, reads a nested value, read-only.
- `canEdit: false` makes the whole sheet read-only.
- A `system` source (`dataSource: { system: <endpoint> }`) reads from a read endpoint and is read-only. It can follow a channel like a grid: `bindTo` plus `sharedFilter.params` adds those params to the read.

## Constraints on footer actions

- `actions` are buttons acting on the open record. `$record.*` resolves at click time, `confirm` asks first, and `visibleWhen` shows a button only on matching records.
- A `navigate` action leaves for its `path`. `{ action: openSheet, component: <id> }` swaps to another sheet on the same record. A `crud` `update` writes its `data` onto the record.
- A `crud` `delete` or `update` action shows only to readers the table's `permissions.delete` or `permissions.update` admits.
- `declares: auth.scopeTables` draws a button only on tables that declare the capability.
- Refused at load: `operation: create` in a footer. Put a form in a dialog instead.
- Refused at load: a `visibleWhen.field` the table lacks. `visibleWhen` reads the saved record, not what is being typed.
- Hiding is not a permission: a hidden field keeps its value, and the records API still returns it to readers who may read it.
- An action whose `visibleWhen` reads a field the reader may not read is not offered to her. `disabledWhen` reads the whole record, so write it on a field she may read when its value must stay private.

## Prove it live

Open a Pending claim on `/claims`: Approve shows, and status reads "Pending". Open a done claim: Approve is gone and status reads "processed".
