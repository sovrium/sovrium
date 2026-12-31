# Component Parts

> The inner parts of each component type that `design.components` can style, and `elements` for every text drawn as a given element.

Use when the person asks: "make the table cells monospace", "style the form labels", "the menu items need more padding", "every h2 needs more space above it".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
design:
  components:
    table:
      parts: { root: border-2, header: uppercase tracking-wide, cell: font-mono }
    form:
      parts: { label: font-semibold, submit: w-full }
    text:
      elements: { h2: mt-12 tracking-tight }
```

## Constraints

- Every type has a `root`. A type not listed below has `root` only.
- Within one part, classes layer in order: `parts`, then the active `variants` entry, then a matching `states` entry. The `elements` entry applies after `parts.root` and before the variant and states.
- In a scaled control (`design.density.controls: scaled`), spacing classes are measured in the control's own unit.
- Refused: a part the type does not have, under `parts`, `variants` and `states` alike. The error names every offender and the parts that exist: `design.components.code.parts.copyButton: copyButton is not a part of code. Its parts are: root, frame, caption, copy.`
- Variant names are not checked: a variant the type never draws is accepted and styles nothing.
- A panel drawn inside a component, such as a date picker's calendar or a filter bar's condition builder, has no part of its own: reach it from the root with a descendant class. It says which side of its button it opened on with `data-side="top"` or `"bottom"`, as a select's list does, so `[&_[data-slot=popover-content]]:data-[side=top]:mb-2` and `data-[side=bottom]:mt-2` give the same gap on both sides.
- `elements` is refused on any type but `text`. Its keys: `p`, `span`, `h1` to `h6`, `label`, `pre`, `kbd`, `blockquote` or `code`; any other is refused and the error lists them.
- A `text` with no `element` is drawn as a `span`. One with `format: markdown` takes the prose parts instead.

## Constraints on the parts beyond `root`

- `carousel`, `gallery`: `grid`, `card`, `cover`, `body`.
- `code`: `frame`, `caption`, `copy`. `command`: `input`, `groupLabel`, `item`, `shortcut`.
- `dropdown-menu`, `navigation-menu`: `content`, `item`.
- `event-calendar`: `event`, `day`, `dayNumber`, `columnHeader`, `toolbar`. `file-preview`: `stage`, `toolbar`.
- `form`: `title`, `description`, `body`, `label`, `input`, `submit`, `error`, `summary`.
- `kanban`: `card`. `kpi`: `value`. `language-switcher`: `link`. `toc`: `linkActive`.
- `list`: `list`, `item`, `title`, `subtitle`, `meta`. `record-picker`: `content`, `item`, `count`.
- `select`: `trigger`, `label`, `icon`, `list`. `tabs`: `list`, `panel`. `toast`: `icon`, `title`, `description`.
- `sidebar`: `inner`, `nav`, `groupLabel`, `link`, `badge`. `stepper`: `rail`, `step`, `panel`, `footer`.
- `table`: `caption`, `header`, `row`, `cell` with rows written in `tableRows`; `chip` only, on a table bound with `dataSource`.
- `text`, `record-field`: the prose parts `heading1`, `heading2`, `heading3`, `paragraph`, `listItem`, `list`, `table`, `link`, `quote`, `image`, `codeBlock`, `inlineCode`, `codeFrame`, `codeCaption`, `codeCopy`, `lead`, `callout`, `calloutInfo`, `calloutNote`, `calloutTip`, `calloutWarning`, `calloutDanger`.
- `markdown`: the prose parts, plus `frame`, `sidebar`, `navGroup`, `navGroupLabel`, `navLink`, `menuButton`, `toc`, `tocLinkActive`, `article`, `articleHeader`, `articleActions`, `articleLinks`, `lastUpdated`.

## Prove it live

`sovrium validate app.yaml` passes; a misspelt part such as `celll` fails and the error lists the table's parts.
