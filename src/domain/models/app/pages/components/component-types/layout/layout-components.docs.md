# Layout Components

> Structural page components: container, flex and grid. The card, the resizable panes and the sidebar have their own pages.

Use when the person asks: "put three cards side by side", "center the headline at the top of the page", "two columns on a laptop, one on a phone", "list each line item of the invoice".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: home
    path: /
    components:
      - type: container
        element: section # div by default
        props: { className: 'text-center max-w-4xl mx-auto p-8 md:p-16' }
        children:
          - { type: text, element: h1, content: Riverside Studio }
          - { type: text, element: p, content: Ceramics classes for every level. }
      - type: grid
        props:
          className: 'gap-6'
          columns: 1
          responsive: { md: 2, lg: 3 } # a column count per breakpoint
        children:
          - { type: card, title: Beginners }
          - { type: card, title: Wheel throwing }
          - { type: card, title: Glazing }
```

<!-- sovrium:options type:container depth=3 -->

## Constraints on `container`

- A `container` wraps and pads a group of children. Position with Tailwind classes in `props.className`.
- `element` picks the tag: `div` (the default), `section`, `main`, `aside`, `nav`, `header`, `footer`, `article`, `ul`, `ol` or `li`.
- It is the one layout component that takes a `dataSource`, so it binds a whole region to a record.
- `repeat: { record: <field>, as: item }` draws `children` once per element of an array the bound record carries. `$item.<key>` reads the element, `$record.<key>` the record.
- Refused anywhere else: `repeat` works only on a page bound to one record, in a record-bound drawer, or in a container bound with `{ table, mode: single }`.
- The children of a `ul` or `ol` container must be `li` containers, and an `li` sits only in a `ul` or `ol`. Anything else is refused at load, naming the path.
- A `section` is announced as a landmark only with an `aria-label` or `aria-labelledby` in `props`.

## Constraints on `flex` and `grid`

- Both take everything from `props.className` (`flex flex-col gap-4`, `grid grid-cols-3 gap-6`).
- When a grid's column count changes across breakpoints, declare `props.columns` and `props.responsive`. `props.responsive` maps a breakpoint to a column count; the top-level `responsive` key, which also works on a `grid`, maps one to prop overrides.
- `type: responsive-grid` is refused at startup. Rename the `type` to `grid` and keep every key.

## Prove it live

On a phone `/` shows the three cards stacked; on a laptop they sit three across under the centered headline.
