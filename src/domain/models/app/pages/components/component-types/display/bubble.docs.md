# Bubble

> The `bubble` component: the surface of one chat turn, set to its side of the thread.

Use when the person asks: "show the message in a chat bubble", "my replies should sit on the right", "show a preview card for links in messages".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: messages
    fields: [{ id: 1, name: body, type: long-text }]
pages:
  - name: messages
    path: /messages
    components:
      - type: bubble
        align: end # the receiver's side, mirrored on a right-to-left page
        content: Thanks, the invoice is attached.
      - type: list
        dataSource: { table: messages }
        children:
          - type: bubble
            content: $record.body
            linkPreviews: true # title, description, site name and picture of each linked page
```

<!-- sovrium:options type:bubble -->

## Constraints on the bubble

- `align` sets its side: `start` (the default, the sender's) or `end`. Reference: shadcn/ui Bubble.
- `content` comes first, then the children, inside the one surface.
- Refused: `side`. Write `align: start` for the left and `align: end` for the right.
- A `card` with `variant: bubble`, or a `side` on a `card`, is refused with a message naming `bubble`.

## Constraints on link previews

- `linkPreviews: true` draws a card under the bubble for each web address in a stored record's text.
- The server reads each address once, when the record is stored, so an address not read yet draws no card. Your app serves the picture; the reader's browser never contacts the other site.
- A private, loopback, link-local or cloud-metadata address draws no card, on the first request and on every redirect.
- A page is read once per 24 hours, a failed read once per hour. A picture over the size cap, or that is not an image, is left out.

## Prove it live

Store a message whose body holds a web address: `/messages` shows it in a bubble with a preview card under it.
