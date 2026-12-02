# Message Scroller

> The `message-scroller` component is a message scroller: the scroll frame of a conversation, opening at the latest turn and keeping its place.

`message-scroller` is the scrolling frame of a conversation. It opens at the latest turn, and screen readers announce each new turn. Reference: shadcn/ui Message Scroller.

```yaml
components:
  - type: message-scroller
    height: 320px # required: a CSS length, so the frame scrolls
    children:
      - type: marker
        content: Today
        variant: separator
      - type: message
        author: Léa Moreau
        children:
          - type: bubble
            content: Can the September invoice be split in two?
      - type: message
        author: Support
        align: end
        children:
          - type: bubble
            align: end
            content: Yes, that is done.
```

`defaultScrollPosition` is `end` (the default), `start` for a transcript, or `last-anchor` (the top of the last turn, with `anchorPeek` pixels of the one before). `autoScroll: true` follows new turns while the reader is at the end.

:::details When a child is refused

The frame holds `message` and `marker` children only. Any other child is refused at validation.

:::

## A conversation read from a table

Bind a table with `dataSource`, and `children` become the template of one turn, drawn per record with `$record.<field>`. Sort oldest first, so the latest turn is at the end.

```yaml
components:
  - type: message-scroller
    height: 60vh
    autoScroll: true
    props: { id: channel-feed } # a composer form posts here with appendTo: channel-feed
    dataSource:
      table: messages
      filter:
        - { field: channel, operator: eq, value: $param.id }
      sort:
        - { field: created_at, direction: asc }
    authorField: author # the reader's own turns sit at the end side
    dayField: created_at # a date marker opens each day
    children:
      - type: message
        timestamp: $record.created_at
        replies: true
        children:
          - type: bubble
            content: $record.body
            linkPreviews: true
```

A `marker` among the children replaces the default date marker, reading the day's first record. Records the reader may not read are absent. For a signed-in reader, another reader's message arrives without a reload.

## Unread messages and typing

When the `filter` pins a link field that declares `readState`, the frame tracks where a signed-in reader left off. A "New" separator sits above the first message since her last visit, and the channel is marked read as she views it.

With `auth.presence.typing: true`, a line such as "Théo Lemaire is typing" sits below the turns while a colleague types on the same channel. Only roles in `auth.presence.visibleTo` see it.

<!-- sovrium:options type:message-scroller -->
