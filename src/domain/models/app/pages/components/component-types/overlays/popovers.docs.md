# Popovers, Tooltips and Hover Cards

> Small panels anchored to what opened them: `popover` on click, `tooltip` on hover, and `hover-card` on hover with richer content.

Use when the person asks: "show the payment details when I click the order number", "add a hint when hovering the icon", "show a person's card when hovering their name".

## Operation

No operation ships for this yet: edit the config below.

## Config

Reference: shadcn/ui Popover. Reference: shadcn/ui Tooltip. Reference: shadcn/ui Hover Card.

```yaml
pages:
  - name: orders
    path: /orders
    components:
      - type: popover
        children:
          - { type: button, label: Order 1043 } # the first button is the trigger
          - { type: text, content: 'Paid by card on 12 March.' }
      - type: hover-card
        openDelay: 300 # milliseconds before it opens
        closeDelay: 150 # and before it closes once the pointer leaves
        floatingSide: bottom
        children: [{ type: text, content: 'Léa Moreau, Head of research' }]
```

<!-- sovrium:options type:popover -->

<!-- sovrium:options type:tooltip -->

<!-- sovrium:options type:hover-card -->

## Constraints

- `floatingSide` (`top`, `right`, `bottom`, `left`) and `floatingAlign` (`start`, `center`, `end`) place them.
- A popover's first child, when it is a `button`, is its trigger and shows that button's words. Every other child is drawn in the panel.
- Without a button first, the popover's trigger reads Open, in the page's language.
- An action inside a popover closes it with `onSuccess: { close: true }`, after its toast.
- A reader who sees none of an overlay's triggers gets no overlay in the page.
- Panels paint `design.colors.popover`, and their dividers `design.colors.border`.

## Prove it live

Open `/orders` and click Order 1043: the panel reads "Paid by card on 12 March." Click outside: it closes.
