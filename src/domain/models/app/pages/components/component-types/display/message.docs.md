# Message

> The `message` component is a message: one turn of a conversation (who said it, when, on which side), around the bubble that holds it.

Use when the person asks: "show who wrote each message and when", "my answers should sit on the other side", "show how many replies a message has", "attach the invoice under the message".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: thread
    path: /thread
    components:
      - type: message
        author: Léa Moreau
        avatar: { initials: LM } # up to two, when there is no src
        timestamp: '2026-10-12T09:14:00Z' # shown in the page language
        children:
          - { type: bubble, content: The invoice for September is attached. }
        footer: # header and footer sit above and below the turn
          - { type: attachment, name: invoice-2026-09.pdf, description: 'PDF, 180 KB' }
      - type: message
        author: Support
        align: end # the other side of the thread, mirrored right to left
        timestamp: '2026-10-12T09:20:00Z'
        children:
          - { type: bubble, align: end, content: 'Thanks, the payment is scheduled for Friday.' }
```

<!-- sovrium:options type:message -->

## Constraints

- A `message` is one turn: the author, their picture, the time, and what was said in its children, usually a `bubble`. Reference: shadcn/ui Message.
- Consecutive messages by the same `author` print the name and picture once, at the first turn.
- In a bound `message-scroller`, `timestamp: $record.<field>` reads the record's date.
- There, `replies: true` draws a summary of the record's comment thread under the turn: the reply count, the last three repliers and the last reply's time. Opening it shows the thread in a sheet.
- A turn with no reply draws no summary. The table must allow comments.

## Prove it live

`/thread` shows Léa Moreau's turn on the left with the invoice chip below it, and Support's reply on the right.
