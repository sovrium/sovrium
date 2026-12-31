# Record Values on a Page

> Print a record's nested values, repeat a block per element of a list, and show a component only to the record's owner or for matching items.

Use when the person asks: "show the client's city on its page", "list each step of the order", "only the owner sees the Edit button", "mark failed steps in red".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - name: orders
    fields:
      - { id: 1, name: reference, type: single-line-text }
      - { id: 2, name: steps, type: json }
      - { id: 3, name: owner, type: user }
pages:
  - name: order
    path: /orders/:id
    dataSource: { table: orders, mode: single, param: id }
    components:
      - type: container
        repeat: { record: steps, as: step } # one copy per element, drawn on the server
        children:
          - { type: text, content: $step.name }
          - type: badge
            content: Failed
            visibility: { item: { field: status, eq: failed } } # only in the copies that match
      - type: button
        content: Edit
        visibility: { record: { field: owner, eq: $currentUser.id } } # drawn for the owner only
```

## Constraints

- `$record.address.city` reads a nested value, in text and props. Fallbacks: `$record.address.region|$record.address.city`.
- `$record.<link>.<field>` prints nothing, since a link holds the record's id only. Declare a lookup and write `$record.<lookup>`; `sovrium validate` names each such reference.
- A `code` component whose whole `content` is one token prints an object as indented JSON. Elsewhere an object-valued token prints as its literal `$record.<key>`. A missing nested key prints nothing.
- A **navigate** button on the page reads any field of the record in its path: `/clients/$record.client`. When the field is empty the button is drawn unavailable.
- `\$record.photo` prints the token as text. `\\$app.name` prints a backslash, then the token.
- A final `.raw` always means the stored value. On a runs page, `$record.status` prints in the reader's language; `status.raw` is the engine's value, for gates.
- `repeat` follows the record sheet's rules (**The Record Sheet**). Refused: `repeat` inside a component that reads rows of its own.
- Refused: `visibility.item` outside a repeat or inside a record sheet; `visibility.record` inside a repeat; `visibility.record` on a `contentDir` page.
- On a page with no record, a placed template's gated component is left out.
- A visitor who is not signed in matches no `$currentUser` gate.
- `visibility` decides what is drawn. Who may read or change the record is set on the table: **Table Permissions**, **Row-Level Permissions**.

## Prove it live

Signed in as the order's owner, `/orders/1` shows Edit; signed in as anyone else, it does not.
