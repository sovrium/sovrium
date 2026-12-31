# Upgrade to 0.46: closed defaults

> Sovrium 0.46 closes five defaults and rewrites some data at the first start: decide sign-up, verification, table access, uploads, analytics and run history before that start.

Use when the person asks: "after 0.46 nobody can sign up", "my public pages show no rows since 0.46", "conditions is refused on my status field", "my analytics lost fields after the update".

## Operation

No operation ships for this yet: edit the config below before the first start of 0.46.

```yaml
auth: { strategies: [{ type: emailAndPassword }], allowSignUp: true }
analytics: { profile: full } # before the first start, to keep audience fields
tables:
  - name: orders
    fields: [{ id: 1, name: status, type: single-select, options: [open, completed] }]
    permissions: { read: all }
    rules:
      - name: order-frozen-once-completed # replaces conditions on the status field
        kind: lock
        when: { field: status, operator: eq, value: completed }
```

## Upgrading from 0.45 to 0.46: keys removed

| Removed                                                             | Replace with                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `conditions` on a `single-select` field                             | A `lock` rule on the table: `rules: [{ name: order-frozen-once-completed, kind: lock, when: { field: status, operator: eq, value: completed } }]`. Up to 0.45, `conditions: [{ when: completed, then: { readOnly: true } }]` locked the record on some of the ways it is written only; the lock applies on every one of them. `sovrium validate` and `sovrium start` now refuse `conditions` |
| `visibility.record` on a component of a page routed by `contentDir` | Nothing replaces it: remove the gate, or use `visibility.when`, `visibility.roles` or `visibility.condition`. An article hands a component no record, so the gate never fired and the component drew for every reader. A gate inside a row template on that page stays valid.                                                                                                                |

## Upgrading from 0.45 to 0.46: defaults to set before the first start

- **Sign-up is closed** unless `auth.allowSignUp: true`.
- **A password account must verify its address** when the app also has a federated sign-in, unless `requireEmailVerification: false`.
- **An app with no `auth` block serves only tables opened with `all`.** Declare `permissions: { read: all }` and the other operations on each table the pages need.
- **A public bucket takes uploads from administrators only** unless it declares `permissions: { upload: authenticated }`.
- **Analytics keeps audience fields only, and the first start rewrites stored events for good.** Write `analytics: { profile: full }` before that start to keep them.
- **Run history is kept 90 days.** Set `SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS=36500` to keep it.

## Prove it live

After the first start of 0.46, the sign-up page accepts a new account and a signed-out visitor sees the rows of `orders`.

## Related reading

- **Upgrade to 0.46: server settings and data changes**: the server variables and the data the first start rewrites.
