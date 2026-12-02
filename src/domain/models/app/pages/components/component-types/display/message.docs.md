# Message

> The `message` component is a message: one turn of a conversation (who said it, when, on which side), around the bubble that holds it.

A `message` is one turn of a thread: the author, their picture, the time, and what was said in its children, usually a `bubble`. Reference: shadcn/ui Message.

```yaml
components:
  - type: message
    author: Léa Moreau
    avatar:
      initials: LM # up to two, when there is no src
    timestamp: '2026-10-12T09:14:00Z' # shown in the page language
    children:
      - type: bubble
        content: The invoice for September is attached.
    footer: # header and footer sit above and below the turn
      - type: attachment
        name: invoice-2026-09.pdf
        description: PDF, 180 KB
  - type: message
    author: Support
    align: end # the other side of the thread, mirrored right to left
    timestamp: '2026-10-12T09:20:00Z'
    children:
      - type: bubble
        align: end
        content: Thanks, the payment is scheduled for Friday.
```

Consecutive messages by the same `author` print the name and picture once, at the first turn.

## Replies in a bound thread

When the message is the turn of a bound `message-scroller`, `timestamp: $record.<field>` reads the record's date. `replies: true` draws a summary of the record's comment thread under the turn: the reply count, the last three repliers and the last reply's time. Opening it shows the thread in a sheet.

:::details When no reply summary shows

- A turn with no reply draws no summary.
- The table must allow comments.

:::

<!-- sovrium:options type:message -->
