# Component Styles

> `design.components` adds your classes to every instance of an engine component type (parts, variants and states), layered over Sovrium's recipe or replacing it, under a focus-ring floor that outranks both.

Use when the person asks: "make every button square", "all tables should have uppercase headers", "restyle the buttons everywhere at once", "show status badges as outlines".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
design:
  badgeForm: outline-dot # every coloured option badge
  components:
    button:
      parts: { root: rounded-none tracking-tight } # every button in the app
    table:
      replace: true # drop Sovrium's look, keep what the table needs to work
      parts: { root: border-2, header: uppercase tracking-wide }
    text:
      elements: { h2: mt-12 tracking-tight } # every text drawn as an h2
    markdown:
      parts: { heading2: mt-12 text-2xl } # every markdown article
```

<!-- sovrium:options ComponentStyleSchema -->

## Constraints

- `props.className` restyles one component; `design.components` restyles every instance of a type, so no call site gets missed. Neither needs `!` over a card's padding or the event calendar's stylesheet.
- Four layers apply in order, and a later one wins a conflict: Sovrium's recipe, then `design.components`, then the instance's `props.className`, then the focus-ring floor (**Component Variants & States**).
- The keys are engine component types (`button`, `table`, `dialog`, `input`…). Your own templates under the top-level `components` key are not styled from here.
- Refused: a key that is not an engine type, such as `buton:`; the error names the key. Refused: `customHTML`, which draws no element of its own; style your own markup instead.
- Refused: a class list holding `url(`, `image-set(`, `attr(` except `attr(data-label)`, `expression(` or `@import` inside an arbitrary value. Other arbitrary values (`bg-[oklch(0.7_0.1_250)]`) are fine. Put images in `imagery`.
- Your classes merge over the recipe: `p-8` beats the recipe's `p-4`, and the rest is kept. `replace: true` drops the recipe's look instead, keeping the focus floor and what the component needs to work, such as a `sidebar`'s rail and drawer or `tabs` with `layout: fill`.
- A shared brand kit can carry an entry for every type. The stylesheet carries only types your app can draw: types a page or a template places, and types Sovrium draws by itself, such as a toolbar's buttons or a date picker's calendar. An entry for a `kanban`, `matrix`, `gallery`, `chart`, `kpi`, `graph`, `map`, `tree`, `timeline`, `carousel`, `marquee`, `spreadsheet` or `event-calendar` that no page places adds nothing.
- `badgeForm` draws every coloured option badge (grid status chips, list badges, kanban badges) as `filled` (the default) or `outline-dot`, a transparent chip with a coloured dot.
- Which parts each type has, and `elements`: **Component Parts**. Colour ladders and roles: **Colour Ramps & Roles**.

## Constraints on articles

- `markdown` styles every markdown article in the app, inline or from a content collection, with the prose parts and the reading-frame regions.
- A page's own `markdown.classes` wins on that page only.

## Prove it live

`sovrium validate app.yaml` passes, then every button on every page has square corners, and a table's header row is uppercase.
