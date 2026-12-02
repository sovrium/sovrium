# Display Components

> Empty states, scroll areas, token swatches, avatars, term-and-detail lists, a record field, marquees, accordions, tabs and list items.

Display components present content you mostly write yourself. `record-field` and a data-bound `avatar` read records; the timeline has its own page, **The Timeline Component**.

```yaml
components:
  - type: empty
    emptyTitle: 'No invoices yet' # the prefix is the spelling: not title
    emptyDescription: 'Invoices you create will appear here.'
    emptyIcon: receipt # a Lucide icon in a small tile
    children:
      - { type: button, content: 'New invoice' }
```

## `empty`

A placeholder for when there is nothing to show. `emptyMedia: default` draws the icon without its tile. Its title is plain text, so it never breaks the page's heading outline. Reference: shadcn/ui Empty.

:::details When `empty-state` is refused

`type: empty-state` is refused with a message naming `empty`. Rename the `type` and keep every key.

:::

<!-- sovrium:options type:empty -->

## `scroll-area`

A region that scrolls inside the page. `scrollOrientation` is `vertical` (the default), `horizontal` or `both`; `scrollAreaHeight` defaults to `400px`. Reference: shadcn/ui Scroll Area.

<!-- sovrium:options type:scroll-area -->

## `swatch`

A `swatch` draws one design token by name: a colour as a chip, or an easing token as a curve. Name a custom property (`--primary`, `--chart-1`) or a ramp step (`neutral-500`).

```yaml
components:
  - type: swatch
    token: '--primary'
    label: 'Primary' # defaults to the token name
    showHex: true
    contrastAgainst: '--background' # adds the contrast ratio and its WCAG grade
  - { type: swatch, variant: curve, token: enter, showValue: true, size: 96 } # a square plot
```

`source: cascade` paints from the live custom property, so the chip follows a dark-mode switch; use it for role tokens. `literal` (the default) resolves once, and is the only choice for a ramp step.

<!-- sovrium:options type:swatch -->

## `avatar`

A person or record as a small round mark. It draws `src`, else `initials`, else the initials of `label` (`Ada Lovelace` reads `AL`). `src: $session.image` draws the signed-in visitor (see **Profile Avatars**). Reference: shadcn/ui Avatar.

```yaml
components:
  - { type: avatar, label: Ada Lovelace, src: /uploads/ada.avif, size: lg, status: online }
  - type: avatar
    label: Maintainers # names the stack for a screen reader
    max: 3 # members hidden beyond three read +N
    items:
      - { label: Ada Lovelace }
      - { label: Grace Hopper }
      - { label: Alan Turing }
      - { label: Katherine Johnson }
```

`size` is `sm`, `default` or `lg`; `shape: square` suits a record or an organisation. A group can also read people from records: `dataSource` with `userField`, or `users: $record.speakers`.

:::details When an avatar is refused

- `size: md` is refused with a message naming `default`.
- `items`, `dataSource` and `users` are one choice. Two of them, or `dataSource` without `userField`, are refused when the config loads.

:::

<!-- sovrium:options type:avatar -->

## `description-list`

Pairs of a term and its detail, announced together by screen readers. `layout: rows` (the default) puts the term left; `stacked` puts it above.

```yaml
- type: description-list
  items:
    - { term: Plan, detail: Team, action: { label: Change, href: /billing } }
    - { term: Last run, detail: '$record.finished_at', format: day-relative-time }
    - { term: Owner, field: owner } # drawn by the field's type, on a record page
    - { fieldsFrom: table } # every field the reader may read, in order
```

An empty detail keeps its row, as a dash. `format` takes the grid column formats. A write-only field reads Set or Not set. With a page bound to `$param.table`, one page shows a record of any table; head it with `$record._title`.

:::details When a description list is refused

`fieldsFrom` with no record bound, or used twice in one list, is refused when the config loads.

:::

<!-- sovrium:options type:description-list -->

## `record-field`

One field of a bound record, drawn as its type: a currency as an amount, a link as the linked record's name, a status as its chip. `createdAt` and `updatedAt` work too, with a date `format`.

```yaml
- { type: record-field, props: { field: budget } }
- { type: record-field, props: { field: updatedAt }, format: relative-time }
```

A rich-text field takes classes by part (`heading2`, `paragraph`, `link`…), as markdown does. A `button` field draws its button, under its `visibleWhen` and read permission.

<!-- sovrium:options type:record-field depth=3 -->

## `marquee`

A row of children scrolling in a loop: logos, screenshots. Give the reader a way to stop it with `pauseOnHover` (pointer and keyboard focus), `pauseControl` (a Pause button), or both.

```yaml
- type: marquee
  marqueeSpeed: 40 # seconds per loop
  marqueeGap: 3rem
  pauseControl: true # renamed with sovrium.marquee.pause and sovrium.marquee.resume
  children:
    - { type: image, props: { src: /logos/acme.avif, alt: Acme } }
```

A reader who asks for reduced motion gets a still row they can scroll.

<!-- sovrium:options type:marquee -->

## `accordion`

Sections that open and close under their summary. `single` closes the others when one opens; `multiple` keeps several open. `defaultOpen` names the items open on load. Reference: shadcn/ui Accordion.

<!-- sovrium:options type:accordion -->

## `tabs`

`panels` declares the tabs; `children` holds their bodies, in the same order. A panel's `body` string needs no child. Reference: shadcn/ui Tabs.

```yaml
pages:
  - name: Organisation
    path: /organisation
    query:
      tab: { default: summary, enum: [summary, people, activity] }
    components:
      - type: tabs
        defaultTab: $query.tab # each tab gets its own address
        panels:
          - { id: summary, label: Summary, body: 'Headline figures.' }
          - { id: people, label: People, body: 'Who is on the account.' }
```

With `$query.tab`, `/organisation?tab=people` opens People, Back walks the tabs, and only the open panel is in the first response. A literal `defaultTab` ships every panel, so switching never waits.

`responsive: { md: { defaultTab: board } }` opens another tab from 768 px up. `layout: fill` lets a `table` with `layout: fill` inside a panel scroll on its own. `tabsVariant: line` underlines the triggers. A `body` is shown as text, markup included.

:::details When tabs are refused or misbehave

- `panels` and `children` of different lengths are refused at startup. Once one panel needs a component, every panel needs a child.
- Give a panel an explicit `id` when its `label` is a `$t:` key, so its address does not move with the language.
- `type: tab-panel` is refused. Move each panel's id, label, description, disabled and body into `panels`, and its children into the parent's `children`, in order.
- `layout: fill` needs an ancestor with a set height.

:::

<!-- sovrium:options type:tabs depth=3 -->

## `item`

One row of a list or menu, on shadcn/ui's anatomy: `media` first, then `title` and `description`, `actions` at the end, `header` and `footer` above and below. `itemVariant` is `default`, `outline` or `muted`; `itemSize: sm` is shorter. Reference: shadcn/ui Item.

:::details When `list-item` is refused

`type: list-item` is refused with a message naming `item`. Rename the `type` and keep every key.

:::
