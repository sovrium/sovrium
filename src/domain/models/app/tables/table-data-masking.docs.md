# Masking Sensitive Values

> Keep a card number, a bank account number or a national id stored, and show it with all but its last four characters hidden to everyone outside `revealTo`.

Use when the person asks: "show only the last four digits of the card", "only billing sees the full IBAN", "hide social security numbers from assistants", "mask the card number in exports".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }], roles: [{ name: billing }, { name: assistant }] }
tables:
  - name: customers
    fields:
      [
        { id: 1, name: company, type: single-line-text },
        { id: 2, name: card, type: single-line-text },
      ]
    permissions: { read: [billing, assistant, admin], update: [billing, assistant, admin] }
    dataProtection:
      - { detect: card-number, fields: [card], action: mask, revealTo: [billing] } # left out: admins only
```

## Constraints on what a reader sees

- A reader outside `revealTo` sees every letter and digit but the last four replaced: `•••• •••• •••• 4242`. Administrators always read it whole.
- The masked text is what she gets everywhere: the API, the export, pages, history, live updates and MCP tools.
- Her searches skip the field, a filter on it matches no row (emptiness tests excepted), a sort on it is ignored, and grouping by it or counting its distinct values is refused.
- The AI chat neither names nor reads a field she reads masked.

## Constraints on writing back

- Sending the masked text back unchanged keeps the stored value, so a record saved as read loses nothing.
- Sending an edited masked text (still holding `•`) answers `400` naming the field. Send the field whole or leave it out.
- An upsert or import merging on a field she reads masked answers `400`. A reader `revealTo` lists may merge on it.
- Automations, templates, `defaultValue` and cross-field validation read the stored value. A template that writes a masked field into a message sends it whole.

## Constraints at load

- No configuration may compare or show the field's stored text: a view's sort, group or filter, a formula, a lookup or rollup, an AI field, a relationship's `displayField`, `unique`, a page's route parameter or data-source sort and filter, and any component key that groups, sorts, labels, positions, aggregates or searches by a field. The error names the place, the field and the rule. To show the value, draw the field itself.
- A component template is judged where it is used, with the table it receives there, its data source's filter, sort and route parameter included. A collection page is judged too: its slug field, its filter and its `scope`.
- A page or view read only by `revealTo` roles is refused too.
- A relationship label over the field is the exception: a request (`?labels=`) or a grid column may ask for one, and the app still starts. The label is left out for her, and the cell shows the linked record's key.

## Prove it live

Signed in as `assistant`, `GET /api/tables/customers/records/<id>` shows `card` as `•••• •••• •••• 4242`; as `billing`, the same request shows the whole number.
