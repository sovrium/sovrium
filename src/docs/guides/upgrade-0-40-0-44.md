# Upgrade to 0.40, 0.41 and 0.44: buckets, code blocks and form fields

> What to change when a Sovrium app moves to 0.40 (attachment fields name a bucket), 0.41 (`design.codeBlock` refused) or 0.44 (`visibleWhen` on form fields, renamed development variables).

Use when the person asks: "my app won't start: attachment field has no bucket", "design.codeBlock is refused", "disabledWhen is refused on my form field", "SOVRIUM_DEMO variables stopped working".

## Operation

No operation ships for this yet: edit the config below and rename the variables.

```yaml
buckets: [{ name: receipts }]
tables:
  - name: expenses
    fields: [{ id: 1, name: receipt, type: single-attachment, bucket: receipts }] # 0.40: name a bucket
forms:
  - id: 1
    name: expense
    title: Expense
    submitTo: { table: expenses }
    fields:
      - { kind: standalone, name: has_receipt, inputType: checkbox, label: I have a receipt }
      - kind: standalone
        name: note
        inputType: short-text
        label: Receipt number
        visibleWhen: { field: has_receipt, operator: eq, value: 'on' } # 0.44: not disabledWhen
```

## Upgrading from 0.43 to 0.44: form fields and variables

| Removed                         | Replace with                                                                                                                                                                                                                  |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `forms[].fields[].disabledWhen` | `forms[].fields[].visibleWhen`, which takes the same condition: a field it hides is neither validated nor sent. 0.43 warned that the key had no effect on a hosted form; `sovrium validate` and `sovrium start` now refuse it |

- `SOVRIUM_DEMO_*` are no longer read. Rename each to `SOVRIUM_DEV_*`, and `SOVRIUM_DEMO_NOTICE` to `SOVRIUM_DEV_MODE`.

## Upgrading from 0.40 to 0.41: code blocks

| Removed                                               | Replace with                                                                                                                                                                                                                        |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `design.codeBlock` (with its `theme` and `darkTheme`) | Nothing: delete the key, which 0.40 already ignored. `sovrium validate` and `sovrium start` now refuse it. Code blocks use shadcn/ui's default colours, `github-light` in the light colour scheme and `github-dark` in the dark one |

## Upgrading from 0.39 to 0.40: buckets and status codes

- An attachment field must name a bucket under `buckets` (or `system`, or `avatars`). The app does not start otherwise.
- A server whose database is down waits and answers `503`. A probe that waits for `200` should accept `503` too.
- A record write naming an undeclared option answers `422` where it answered `400`.

## Prove it live

`sovrium validate app.yaml` with the new version prints `Valid configuration: <app name>`.
