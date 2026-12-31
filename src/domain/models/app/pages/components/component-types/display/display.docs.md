# Display Components

> Content you mostly write yourself: empty states, scroll areas, accordions, scrolling marquees and list items.

Use when the person asks: "show a message when there are no invoices yet", "add an FAQ that opens and closes", "scroll our client logos across the page", "keep the long list in a scrolling box".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: help
    path: /help
    components:
      - type: empty
        emptyTitle: 'No invoices yet' # the prefix is the spelling: not title
        emptyDescription: 'Invoices you create will appear here.'
        emptyIcon: receipt # a Lucide icon in a small tile
        children: [{ type: button, content: 'New invoice' }]
      - type: accordion
        accordionType: single # closes the others when one opens
        defaultOpen: [refunds]
        children:
          - type: container
            element: section
            props: { id: refunds }
            content: { title: Can I get a refund?, body: Yes, within 30 days. }
      - type: marquee
        marqueeSpeed: 40 # seconds per loop
        marqueeGap: 3rem
        pauseControl: true # renamed with sovrium.marquee.pause and sovrium.marquee.resume
        children: [{ type: image, props: { src: /logos/acme.avif, alt: Acme } }]
```

<!-- sovrium:options type:empty -->

<!-- sovrium:options type:scroll-area -->

<!-- sovrium:options type:accordion -->

<!-- sovrium:options type:marquee -->

## Constraints on `empty`, `scroll-area` and `accordion`

- `empty` is a placeholder for when there is nothing to show. Reference: shadcn/ui Empty. `emptyMedia: default` draws the icon without its tile. Its title is plain text, so it never breaks the page's heading outline.
- Refused: `type: empty-state`, with a message naming `empty`. Rename the `type` and keep every key.
- `scroll-area` is a region that scrolls inside the page. Reference: shadcn/ui Scroll Area. `scrollOrientation` is `vertical` (the default), `horizontal` or `both`; `scrollAreaHeight` defaults to `400px`.
- `accordion` sections open and close under their summary. Reference: shadcn/ui Accordion. `single` closes the others when one opens; `multiple` keeps several open. `defaultOpen` names the items open on load, by their `props.id`.

## Constraints on `marquee` and `item`

- A `marquee` is a row of children scrolling in a loop: logos, screenshots. Give the reader a way to stop it with `pauseOnHover` (pointer and keyboard focus), `pauseControl` (a Pause button), or both.
- A reader who asks for reduced motion gets a still marquee row they can scroll.
- `item` is one row of a list or menu, on shadcn/ui's anatomy: `media` first, then `title` and `description`, `actions` at the end, `header` and `footer` above and below. Reference: shadcn/ui Item.
- `itemVariant` is `default`, `outline` or `muted`; `itemSize: sm` is shorter.
- With `interactions.click.navigate` or `action: { type: navigate, path: /orders }` an item is a link to that page of the app: it works before scripts and takes the keyboard focus. An item that leads somewhere stays a row of its list.
- Inside a `list` an item is a list item. On its own, outside any list, it is a plain block (a `<div>`, or the link itself when it leads somewhere).
- Refused: `type: list-item`, with a message naming `item`. Rename the `type` and keep every key.
- Records, avatars, tabs, swatches and the timeline have their own pages: **Avatars**, **Term-and-Detail Lists**, **Tabs**, **Design Token Swatches**, **The Timeline Component**.

## Prove it live

Open `/help`: "No invoices yet" shows with its New invoice button, the refund answer is open, and the logo row has a Pause button that stops it.
