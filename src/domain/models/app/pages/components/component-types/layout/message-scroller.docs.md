# Message Scroller

> The `message-scroller` component is a message scroller: the scroll frame of a conversation, opening at the latest turn and keeping its place.

Use when the person asks: "show the channel's messages like a chat", "open the conversation at the latest message", "show who is typing", "mark where I stopped reading".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: messages
    fields:
      - { id: 1, name: channel, type: single-line-text }
      - { id: 2, name: author, type: single-line-text }
      - { id: 3, name: body, type: long-text }
      - { id: 4, name: created_at, type: created-at }
pages:
  - name: channel
    path: /channels/:id
    components:
      - type: message-scroller
        height: 60vh # required: a CSS length, so the frame scrolls
        autoScroll: true # follows new turns while the reader is at the end
        props: { id: channel-feed } # a composer form posts here with appendTo: channel-feed
        dataSource:
          table: messages
          filter: [{ field: channel, operator: eq, value: $param.id }]
          sort: [{ field: created_at, direction: asc }] # oldest first: the latest turn is at the end
        authorField: author # the reader's own turns sit at the end side
        dayField: created_at # a date marker opens each day
        children: # the template of one turn, drawn per record
          - type: message
            timestamp: $record.created_at
            children: [{ type: bubble, content: $record.body }]
```

<!-- sovrium:options type:message-scroller -->

## Constraints on the frame

- It opens at the latest turn, and screen readers announce each new turn. Reference: shadcn/ui Message Scroller.
- `defaultScrollPosition` is `end` (the default), `start` for a transcript, or `last-anchor` (the top of the last turn, with `anchorPeek` pixels of the one before).
- Refused at validation: any child other than `message` and `marker`.

## Constraints on a bound conversation

- With `dataSource`, `children` become the template of one turn, drawn per record with `$record.<field>`.
- A `marker` among the children replaces the default date marker, reading the day's first record.
- Records the reader may not read are absent. For a signed-in reader, another reader's message arrives without a reload.
- When the `filter` pins a link field that declares `readState`, the frame tracks where a signed-in reader left off: a "New" separator sits above the first message since her last visit, and the channel is marked read as she views it.
- With `auth.presence.typing: true`, a line such as "Théo Lemaire is typing" sits below the turns while a colleague types on the same channel. Only roles in `auth.presence.visibleTo` see it.

## Prove it live

`/channels/general` opens scrolled to the latest message, with a date marker above each day's first message.
