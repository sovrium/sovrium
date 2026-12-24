# Upgrade to 0.30 and 0.32: page forms and permissions

> What to change when a Sovrium app moves to 0.31 and 0.32 (the page `form` no longer creates records, email steps take one address per value) or to 0.30 (every page and API answer follows the table's permissions).

Use when the person asks: "the crud action on my form is refused", "my wizard is refused since 0.31", "my email body shows HTML tags", "my public page shows no rows since 0.30".

## Operation

No operation ships for this yet: edit the config below.

```yaml
tables:
  - { name: leads, fields: [{ id: 1, name: email, type: email }] }
forms:
  - id: 1
    name: contact
    title: Contact us
    submitTo: { table: leads } # was action: { type: crud, operation: create }
    fields: [{ kind: table-field, column: email }]
pages:
  - name: contact
    path: /contact
    components:
      - { type: form, formRef: contact }
```

## Upgrading from 0.30 to 0.32: the page form

| Removed from the page `form`                                             | Replace with                                                                                       |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `action: { type: crud, operation: create }` on a `form`                  | A `forms[]` entry with `submitTo.table`, placed with `formRef`                                     |
| `onSuccess.type: reset` and `onSuccess.type: successPage` of that create | `forms[].onSuccess` with `type: reset` or `type: successPage`                                      |
| `wizard`                                                                 | `forms[].layout: multi-step` with `steps[]`                                                        |
| `fieldGroups`                                                            | `forms[].fieldGroups`                                                                              |
| `fields[].visibleWhen`, `fields[].requiredWhen`, `fields[].disabledWhen` | The same keys on `forms[].fields[]` (`disabledWhen` is refused there from 0.44: use `visibleWhen`) |
| `fields[].accept`, `fields[].dropZone`, `fields[].maxFiles`              | An attachment field of a `forms[]` entry, with the same keys                                       |
| `inlinePrefill` on a form declared in place (one without `formRef`)      | `inlinePrefill` on the `form` component that places the `forms[]` entry with `formRef`             |

## Upgrading from 0.30 to 0.32: email steps

- An `email/send` step takes one address per value and shows its `body` as text. Insert rich text with `{{{safeHtml value}}}` (0.32).

## Upgrading from 0.29 to 0.30: permissions

Every page and API answer follows the table's permissions.

- A public page shows signed-out visitors no rows of a table whose `read` is not `all`.
- Signed URLs issued before the upgrade stop working. Sign them again.

## Prove it live

Submit the form at `/contact`: a new row appears in `leads`.
