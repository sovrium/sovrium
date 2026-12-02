# Layout Components

> Structural page components: container, flex, grid, card and resizable. The sidebar has its own page.

Layout components arrange the page and hold other components as `children`. Position them with Tailwind classes in `props.className`.

```yaml
components:
  - type: container
    element: section
    props: { className: 'text-center px-6 py-16 lg:py-24' }
    children:
      - { type: text, element: h1, content: Ship internal tools from config }
  - type: container
    element: section
    props: { className: 'max-w-4xl mx-auto px-6' }
    children:
      - type: grid
        props: { className: 'grid-cols-3 gap-6' }
        children:
          - { type: card, children: [{ type: text, content: 'Fast' }] }
```

## `container`

A `container` wraps and pads a group of children. It is the one layout component that takes a `dataSource`, so it binds a whole region to a record. `element` picks the tag: `div` (the default), `section`, `main`, `aside`, `nav`, `header`, `footer`, `article`, `ul`, `ol` or `li`.

A landing-page opener is a padded `container` with a headline and buttons:

```yaml
- type: container
  element: section
  props: { className: 'text-center max-w-4xl mx-auto p-8 sm:p-12 md:p-16 lg:p-20' }
  children:
    - { type: text, element: h1, content: Ship internal tools from config }
    - { type: text, element: p, content: One config file. A running app. }
    - type: container
      props: { className: 'flex gap-4 justify-center' }
      children:
        - { type: button, content: Start now }
        - { type: button, content: Read the docs }
```

`repeat: { record: <field>, as: item }` draws `children` once per element of an array the bound record carries. `$item.<key>` reads the element, `$record.<key>` the record.

A `section` is announced as a landmark only with an `aria-label` or `aria-labelledby` in `props`.

:::details When a container is refused

- The children of a `ul` or `ol` container must be `li` containers, and an `li` sits only in a `ul` or `ol`. Anything else is refused at load, naming the path.
- `repeat` works only on a page bound to one record, in a record-bound drawer, or in a container bound with `{ table, mode: single }`. It is refused anywhere else.

:::

<!-- sovrium:options type:container depth=3 -->

## `flex` and `grid`

`flex` and `grid` take everything from `props.className` (`flex flex-col gap-4`, `grid grid-cols-3 gap-6`). When the column count changes across breakpoints, declare it in `props.columns` and `props.responsive`:

```yaml
- type: grid
  props:
    className: 'gap-6'
    columns: 1
    responsive: { md: 2, lg: 3 } # a column count per breakpoint
  children:
    - { type: card }
```

`props.responsive` maps a breakpoint to a column count. The top-level `responsive` key, which also works on a `grid`, maps one to prop overrides.

:::details When `responsive-grid` is refused

`type: responsive-grid` is refused at startup. Rename the `type` to `grid` and keep every key.

:::

## `card`

A `card` groups related content on a raised surface. `title`, `description`, `action` and `footer` lay it out on shadcn/ui's anatomy, with `children` as the body. `size: sm` draws a tighter card. Reference: shadcn/ui Card.

```yaml
- type: card
  title: Team plan
  description: Renews on 1 November 2026
  action: { type: button, variant: outline, size: sm, label: Change plan } # right of the title
  children:
    - { type: text, element: p, content: 12 of 15 seats in use. }
  footer: # a muted band below the body
    - { type: button, label: Download last invoice }
```

A `props.className` you supply wins over the card's own padding and ring.

`variant: specimen` puts the children on a stage, so a drawn component and its caption read as one unit. `variant: scoped` makes the card a design boundary, for a page that shows two design systems at once. A key belonging to one variant is ignored under the others.

:::details When a card is refused

- A chat message is a [`bubble`](/en/docs/bubble-component). `variant: bubble` and `side` on a `card` are refused with a message naming `bubble`.
- `type: speech-bubble` is refused at startup. Rename it `bubble`; `side: left` becomes `align: start` and `side: right` becomes `align: end`.

:::

<!-- sovrium:options type:card -->

## `resizable`

`resizable` splits its first two `children` into panes with a draggable handle between them. Reference: shadcn/ui Resizable.

```yaml
- type: resizable
  orientation: vertical # default horizontal, side by side
  defaultRatio: 0.3 # the first pane's share, default 0.5
  minSize: 200 # how far the first pane drags, in pixels
  children:
    - { type: text, content: Inbox }
    - { type: text, content: Message }
```

:::details When `split-pane` is refused

`type: split-pane` is refused with a message naming `resizable`. Rename the `type` and keep every key.

:::

<!-- sovrium:options type:resizable -->
