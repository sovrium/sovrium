# Bubble

> The `bubble` component: the surface of one chat turn, set to its side of the thread.

A `bubble` is the surface one turn of a conversation is drawn on. `align` sets its side: `start` (the default, the sender's) or `end`. Reference: shadcn/ui Bubble.

```yaml
components:
  - type: bubble
    align: end # the receiver's side, mirrored on a right-to-left page
    content: Thanks, the invoice is attached.
```

`content` comes first, then the children, inside the one surface.

## Link previews

`linkPreviews: true` draws a card under the bubble for each web address in a stored record's text.

```yaml
- type: bubble
  content: $record.body
  linkPreviews: true # title, description, site name and picture of each linked page
```

The server reads each address once, when the record is stored, so an address not read yet draws no card. Your app serves the picture; the reader's browser never contacts the other site.

:::details When a preview or a key is refused

- A private, loopback, link-local or cloud-metadata address draws no card, on the first request and on every redirect.
- A page is read once per 24 hours, a failed read once per hour. A picture over the size cap, or that is not an image, is left out.
- `side` is refused. Write `align: start` for the left and `align: end` for the right.
- A `card` with `variant: bubble`, or a `side` on a `card`, is refused with a message naming `bubble`.

:::

<!-- sovrium:options type:bubble -->
