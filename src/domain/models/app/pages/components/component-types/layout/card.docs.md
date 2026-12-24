# The Card Component

> `card` groups related content on a raised surface: a title, a description, an action beside the title, a body and a footer band.

Use when the person asks: "show the plan in a box with a button to change it", "make each card open the order page", "put a download button at the bottom of the card", "a tighter card for the sidebar".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: billing
    path: /billing
    components:
      - type: card
        title: Studio plan
        description: Renews on 1 November 2026
        action: { type: button, variant: outline, size: sm, label: Change plan } # right of the title
        children:
          - { type: text, element: p, content: 12 of 15 seats in use. }
        footer: # a muted band below the body
          - { type: button, label: Download last invoice }
      - type: card
        title: Orders
        interactions: { click: { navigate: /orders } } # the card links to /orders
```

<!-- sovrium:options type:card -->

## Constraints on layout

- `title`, `description`, `action` and `footer` lay the card out on shadcn/ui's Card anatomy, with `children` as the body. `size: sm` draws a tighter card.
- A `props.className` you supply wins over the card's own padding and ring.
- `variant: specimen` puts the children on a stage, so a drawn component and its caption read as one unit. `variant: scoped` makes the card a design boundary, for a page that shows two design systems at once. A key belonging to one variant is ignored under the others.

## Constraints on a clickable card

- With `interactions.click.navigate: /orders` the card is a link to that page of the app: it works before scripts and takes the keyboard focus.
- A clickable card holding its own buttons, links or fields is linked by its title, and each control keeps its own click. Once the page's scripts have run, a click anywhere else on the card opens its page too; before that, only the title does.
- Give such a card a `title`: without one it is not a link, and the keyboard cannot open it.
- Video, audio, embedded pages and custom HTML inside such a card count as its own controls.

## Constraints on refusals

- A chat message is a `bubble`. `variant: bubble` and `side` on a `card` are refused with a message naming `bubble`.
- `type: speech-bubble` is refused at startup. Rename it `bubble`; `side: left` becomes `align: start` and `side: right` becomes `align: end`.

## Prove it live

`/billing` shows the Studio plan card with "Change plan" beside its title; pressing Tab reaches the Orders card, and Enter opens `/orders`.
