# Rating and Signature Controls

> `rating` reads and writes a `rating` field as stars, and `signature-pad` lets a signer draw or type her name to sign a `signature` field, with the statement she read stored beside it.

Use when the person asks: "let clients rate the session out of five stars", "show the average rating as half stars", "get the client to sign the quote", "let them type their name instead of drawing".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: quotes
    fields:
      - { id: 1, name: total, type: currency, currency: EUR }
      - { id: 2, name: satisfaction, type: rating }
      - { id: 3, name: acceptance, type: signature }
pages:
  - name: quote
    path: /quotes/:id
    dataSource: { table: quotes, mode: single, param: id }
    components:
      - { type: rating, field: satisfaction, max: 5 }
      - type: signature-pad
        field: acceptance
        statement: I accept the quote of $record.total.
        allowTyped: true # on by default
```

<!-- sovrium:options type:rating -->

<!-- sovrium:options type:signature-pad -->

## Constraints on `rating`

- Inside a form it writes the field as a whole number.
- Stars come from `max`, else the field's `max`, else five; from 1 to 10.
- `allowHalf` rounds a read-only average to half stars.

## Constraints on `signature-pad`

- The signer reads `statement`, draws or types her name, and presses Sign. With `allowTyped: false` the pad can only be drawn.
- Drawing takes a pointer, so the well takes no keyboard focus. From the keyboard, the signer presses Type your name instead, and a screen reader hears that path when it reaches the well.
- The server stores the image, the signer, the time and the statement as read, so a later config edit cannot change what was signed. A signed field shows "Signed by … on …".
- On a signing flow's page, the pad signs as the person the link was sent to, with the statement frozen when the request was sent. She may decline, with a reason, and the flow may ask for a six-digit code first.
- Refused: a signer who is not signed in or may not write the field; a statement that does not match what she reads; a record the page draws no pad for: a quote whose pad is shown only while its status is `sent` answers `409` once the status has changed.
- A person signs only from a page she may open. A signature that is refused keeps no drawing.
- Decide on the table which records can be signed, and by whom: a **Table Rules** lock on the signature field, its `when` listing the states in which nobody signs (`operator: in, value: [draft, withdrawn]`), and **Row-Level Permissions** on `write` for the people who may.
- A field is signed once; afterwards the pad shows no well.
- Reference: shadcn/ui Button, Item.

## Prove it live

Open `/quotes/<id>` signed in, draw a signature and press Sign: the pad gives way to "Signed by" with your name and the time.
