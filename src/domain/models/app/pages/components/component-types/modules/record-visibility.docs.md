# Showing a Component by Record Value

> Render a component only when a field of the bound record, a page query value, another table's data or the app's setup says so, with `visibility`.

Use when the person asks: "only show Call when the client has a phone number", "hide the Ask for a seat button when the class is full", "show a hint when the API key is already set", "show search instead of the assistant when AI is off".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: clients
    fields: [{ id: 1, name: phone, type: phone-number }]
  - name: settings
    fields: [{ id: 1, name: seats_left, type: integer }]
pages:
  - name: client
    path: /clients/:id
    dataSource: { table: clients, mode: single }
    components:
      - type: text
        content: 'Call $record.phone'
        visibility: { record: { field: phone, isNotEmpty: true } } # only where a number exists
      - type: button
        content: Ask for a seat
        props: { href: /apply }
        visibility:
          data: { table: settings, filter: [{ field: seats_left, operator: gt, value: 0 }] }
```

<!-- sovrium:options VisibilitySchema -->

## Constraints on gates

- A component that fails a gate is not drawn: the server leaves it out of the HTML and, on a kanban or gallery card, the browser leaves it out of the card.
- A gate decides what is drawn, not who may read. Limit that on the table: **Table Permissions**, **Row-Level Permissions**.
- `record` tests a field of the bound record; `query` tests a page query value. An empty text, list or object counts as empty. A checkbox compares as `eq: true` or `eq: false` on both databases.
- `data` renders while a record of another table matches `filter`, or with `exists: false` while none does. It reads with the reader's permissions, so a record she may not read never counts.
- `declares` asks what the app declares, `runtime` whether it can run on this server: with an agent declared and no AI provider set, `declares: agents` renders and `runtime: ai` does not. `unlessDeclares` and `unlessRuntime` are their opposites, for an empty state shown where a feature is missing.
- On a page bound to one record, `$record._title` is the record's name: its first text field the reader may read, else its id.
- `$record._writeOnly.<field>` is `true` when a write-only field holds a value (`record: { field: _writeOnly.signing_key, eq: false }`). For a reader the records API does not give the flag to, neither branch renders.

## Constraints on refusals

- Refused: the same capability in `declares` and `unlessDeclares` (or `runtime` and `unlessRuntime`): the component could render nowhere. Keep one.
- A `data` gate the reader may not answer (a table or filtered field she may not read, `$currentUser` for a visitor) renders neither half, whatever `exists` says. Gate the pair with `when: authenticated` or a table she may read.
- Refused at load, naming it: a `data` gate naming an undeclared table or a filter field the table lacks; a `data` filter value naming `$record.*` (asked once per page, not per row). Compare to a literal, `$currentUser.*` or `$param.<name>`.
- `record`, `query` and `data` decide whether a button is drawn, not whether pressing it is allowed. Guard the action with the table's permissions.
- Refused: `_writeOnly` in a button field's or row action's `visibleWhen` or `disabledWhen`, and in the `disabledWhen` of a button bound to a record. Show the hint with `visibility.record`; stop the run in the automation with `{{read.record._writeOnly.api_key}}`.

## Prove it live

`/clients/<id>` shows "Call …" for a client with a phone number and nothing for one without; set `seats_left` to `0` and the Ask for a seat button disappears.
