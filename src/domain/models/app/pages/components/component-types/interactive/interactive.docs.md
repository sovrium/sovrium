# Interactive Components

> The clickable, inline primitives: button, link, alert, badge, button-group, theme-toggle and consent-choice.

These are the components a reader acts on or reads at a glance: buttons that run actions, links, alerts, badges, and two controls for the theme and consent.

```yaml
components:
  - type: button
    label: Save
    action: { type: crud, operation: create, onSuccess: { type: navigate, navigate: /done } }
  - type: link
    content: Learn more
    props: { href: /docs, target: _blank }
```

## `button`

A button that runs an `action`, an `interactions` behaviour, or both. Reference: shadcn/ui Button.

```yaml
- type: button
  label: Delete project
  variant: destructive
  icon: trash-2 # a Lucide icon before the label
  confirm: { title: Delete this project?, message: Its records are deleted too. }
  action: { type: crud, operation: delete }
```

`variant` is `default`, `destructive`, `outline`, `secondary`, `ghost`, `link` or `fab`. `size` is `xs`, `sm`, `default` or `lg`, or `icon-xs`, `icon-sm`, `icon` and `icon-lg` for a square icon button whose `label` becomes its accessible name. `loading: true` shows a spinner, and `props.disabled` disables it. `props.href` makes the button a link that keeps its look.

`confirm` asks before the action runs. Its confirm button is red only when the button is `destructive` or its request is a `DELETE`. `{ action: openImport, table }` opens the CSV import dialog, for readers who may create records in that table.

To disable a button on some records, follow what a table read, or set what happens after the action, see **Button Conditions & Outcomes**.

:::details When a button is refused or draws differently

- An icon size without both `icon` and `label` is refused. The label names the button for screen readers.
- An `href` that is neither a path on this site nor a web address is dropped.
- A `destructive` button is a red tint. For solid red on every one, set `design.components.button.variants.destructive.root` to `bg-destructive text-white hover:bg-destructive/90`.

:::

<!-- sovrium:options type:button -->

## `link`

An anchor. `props.href` holds the address, `props.target` and `props.rel` the usual attributes, and `children` can wrap an `image` for a clickable picture. A link with `target: _blank` tells screen readers it opens a new tab; rename those words under `sovrium.link.opensInNewTab`.

### Marking the current item

In a period picker or a tab strip, one item is current. `activeWhen` compares a value to a literal and, on a match, merges `activeProps` over `props`:

```yaml
- type: link
  content: 30 days
  props: { href: '?period=30d', className: 'text-neutral-500' }
  activeWhen: { value: '$window.id', equals: '30d' }
  activeProps: { aria-current: page, className: 'font-medium text-neutral-900' }
```

The value is usually a reference: `$window.id`, `$query.<name>`, `$param.<name>`, `$app.<name>`. A `className` in `activeProps` replaces the one in `props`. In a shared navigation template, pass the current item through `vars`: `activeWhen: { value: '$current', equals: 'pricing' }` placed with `vars: { current: 'pricing' }`.

:::details When `activeWhen` is refused

- `activeWhen` without `activeProps`, or the reverse, is refused at startup. Write both.
- Comparing two literals is refused: the answer never changes. Compare a reference.

:::

<!-- sovrium:options type:link -->

## `alert`

A callout the reader must see before going on. Reference: shadcn/ui Alert. `alertVariant` is `default`, `info`, `warning`, `success` or `destructive`, each with its own icon. `props.dismissible` adds a close button.

```yaml
- type: alert
  alertVariant: warning
  title: Your trial ends in 3 days
  content: Add a payment method to keep your projects.
```

Without `content`, the alert's children are the message. The danger tone is `destructive`; there is no `error`.

<!-- sovrium:options type:alert -->

## `badge`

A short status word, never a sentence. Reference: shadcn/ui Badge. `badgeVariant` paints it: `default`, `secondary`, `destructive`, `outline`, `ghost`, `link`, and the status tones `success`, `warning` and `info`. `href` makes it a link, so "3 unpaid" opens those invoices.

`variant` changes what it draws. `status` is a coloured dot and a label:

```yaml
components:
  - { type: badge, variant: status, status: Live, statusColor: green, pulse: true }
```

`contrast` grades two colours, as token names or literals (hex, `rgb()`, `oklch()`, `white`, `black`), at body-text size: `AA` (4.5:1, the default) or `AAA` (7:1).

```yaml
components:
  - type: badge
    variant: contrast
    foreground: '--foreground'
    background: '--background'
    threshold: AAA
```

:::details What a badge ignores or reports

- A key that belongs to the other `variant` is ignored, with no error.
- A failing pair shows its failure. A colour that does not resolve reads as not measurable.

:::

<!-- sovrium:options type:badge -->

## `button-group`

Related buttons joined into one control. Its `children` are buttons, a `text` such as "Page 4 of 9", a vertical `separator`, or another group. `orientation: vertical` stacks them, as in a zoom control. `props.label` names the group. Add a `dropdown-menu` for a split button.

```yaml
- type: button-group
  props: { label: Zoom }
  children:
    - { type: button, label: Zoom out, size: icon, icon: minus }
    - { type: button, label: Zoom in, size: icon, icon: plus }
```

## `theme-toggle`

Switches between light and dark, and remembers the choice.

<!-- sovrium:options type:theme-toggle -->

## `consent-choice`

A visitor's own on-or-off choice for one purpose: `analytics`, or any purpose declared in `consent`. It also withdraws a choice. The choice stays in the visitor's browser across pages and visits.

```yaml
- type: consent-choice
  purpose: analytics
  label: Measure my visits
  grantedText: Your visits to this site are measured.
  deniedText: Your visits to this site are not measured.
```

Every text accepts a `$t:` key. Leave one out for the built-in wording, renamed under `sovrium.consent.analytics.label`, `.granted`, `.denied`, `.signal` and `.noScript`. What the choice covers is in the analytics guide, under "Letting visitors opt out".

:::details When the control is disabled or shows other text

- When the browser sends Global Privacy Control or Do Not Track and the site honours it, the control is disabled and shows `signalText`.
- Without JavaScript it shows `noScriptText`, and nothing is measured.

:::

<!-- sovrium:options type:consent-choice -->
