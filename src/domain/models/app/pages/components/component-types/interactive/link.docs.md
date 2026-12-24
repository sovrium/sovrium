# Links and the Current Item

> The `link` component: an anchor to a page or a site, a clickable picture, and `activeWhen` to mark the current item of a set.

Use when the person asks: "add a link to the docs that opens in a new tab", "make the logo clickable", "highlight the period that is selected", "mark the current page in the menu".

## Operation

No operation ships for this yet: edit the config below.

## Config

`activeWhen` compares a value to a literal and, on a match, merges `activeProps` over `props`.

```yaml
pages:
  - name: reports
    path: /reports
    query:
      period: { default: 30d, enum: [7d, 30d] }
    components:
      - { type: link, content: Learn more, props: { href: /docs, target: _blank } }
      - type: link
        content: 30 days
        props: { href: '?period=30d', className: 'text-neutral-500' }
        activeWhen: { value: '$query.period', equals: '30d' }
        activeProps: { aria-current: page, className: 'font-medium text-neutral-900' }
```

<!-- sovrium:options type:link -->

## Constraints

- `props.href` holds the address, `props.target` and `props.rel` the usual attributes.
- `children` can wrap an `image` for a clickable picture.
- A link with `target: _blank` tells screen readers it opens a new tab; rename those words under `sovrium.link.opensInNewTab`.
- The `activeWhen` value is usually a reference: `$window.id`, `$query.<name>`, `$param.<name>`, `$app.<name>`.
- A `className` in `activeProps` replaces the one in `props`.
- In a shared navigation template, pass the current item through `vars`: `activeWhen: { value: '$current', equals: 'pricing' }` placed with `vars: { current: 'pricing' }`.
- Refused at startup: `activeWhen` without `activeProps`, or the reverse. Write both.
- Refused: comparing two literals, since the answer never changes. Compare a reference.

## Prove it live

Open `/reports?period=30d`: the "30 days" link carries `aria-current="page"` and the darker class. Open `/reports?period=7d`: it is grey again.
