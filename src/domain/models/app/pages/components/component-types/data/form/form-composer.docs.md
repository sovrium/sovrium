# A Message Composer Form

> `presentation: composer` draws a declared form as a chat message box under a conversation, with Enter to send and an optional GIF search.

Use when the person asks: "add a message box under the channel", "Enter should send the message", "let people post GIFs", "the new message should show up right away".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: channels
    fields: [{ id: 1, name: name, type: single-line-text }]
  - name: messages
    fields:
      - { id: 1, name: body, type: long-text }
      - {
          id: 2,
          name: channel,
          type: relationship,
          relatedTable: channels,
          relationType: many-to-one,
          displayField: name,
        }
forms:
  - id: 1
    name: new-message
    title: New message
    submitTo: { table: messages }
    fields: [{ kind: table-field, column: body }, { kind: table-field, column: channel }]
pages:
  - name: channel
    path: /channels/:id
    dataSource: { table: channels, mode: single, param: id }
    components:
      - type: form
        formRef: new-message
        presentation: composer
        appendTo: channel-feed # the message-scroller that shows it at once
        inlinePrefill: { prefill: { channel: $parent.id }, lockPrefill: true }
```

## Constraints

- Enter sends, Shift+Enter adds a line, and other fields sit behind an attach button.
- `appendTo` names a `message-scroller` on the page that shows the message at once.
- `gif: { connection: giphy, field: gif }` adds a GIF search through the named connection; `sovrium library add connection/giphy` installs one. The server fetches and serves each GIF, so readers' browsers never contact the provider.
- A refused message is withdrawn, and the error shows in the composer with the text kept.
- A failed GIF search shows an error and posts nothing.
- The conversation itself: **The Message Scroller Component**.

## Prove it live

Type a message on `/channels/<id>` and press Enter: it shows at the bottom of the feed at once, and a reload keeps it.
