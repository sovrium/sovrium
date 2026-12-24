# Component Variants & States

> Style a component type per variant and per state (hover, disabled, current, invalid…) in `design.components`, and the keyboard focus ring no style can remove.

Use when the person asks: "make the delete button stand out", "buttons should darken on hover", "highlight the page I'm on in the sidebar", "keep the focus outline visible".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
design:
  components:
    button:
      variants:
        destructive: { root: border-2 }
      states:
        hover: { root: bg-neutral-800 } # not hover:bg-neutral-800
        disabled: { root: opacity-40 }
    sidebar:
      states:
        current: { link: bg-primary-subtle } # the link to the page being read
```

## Constraints on variants

- Each type has its own variants: a `button` has seven, a `separator` none.
- A badge reads its variant from `badgeVariant` and an alert from `alertVariant`. An instance with no variant set takes `variants.default`.
- A badge in a mode (`variant: status` or `contrast`) also takes `variants.status` or `variants.contrast`, after its tone's entry; where both set the same thing, the mode's classes win.
- Variant names are not checked: a variant the type never draws is accepted and styles nothing.

## Constraints on states

- Write states without their prefix; Sovrium adds it. Refused: a class that repeats the state's own prefix (`hover: { root: 'hover:bg-neutral-800' }`), since it would produce no CSS. Drop the prefix.
- Other prefixes combine with the state: `md:bg-neutral-800` under `hover` becomes `hover:md:bg-neutral-800`.
- States the renderer decides, such as `loading` or `pressed`, cannot be styled here.
- `current` styles the link to the page being read, in a sidebar, a navigation menu or a breadcrumb, and the list row or board card that opens it.
- `invalid` applies while the form shows the value as refused. An empty required field is not invalid until a submission is refused.
- `focus` fires on any focus; `focusVisible` only on keyboard focus.
- `selected` styles the item the reader has chosen or is on: the chosen tab, time or record, or the row the arrow keys are on in a list or a command palette.

## Constraints on the focus ring

- A `button`, `input`, `textarea` and `link` you style keep a visible keyboard focus indicator, even if you write `ring-0`.
- The floor applies only on those four types, on the `root` part, and only once you declare an entry for the type.
- It merges after both `design.components` and `props.className`. On a `button`, `input` and `textarea` the ring holds against either, unless one draws a `focus-visible` outline in its place.
- A transparent colour, a zero width or an `outline-none` hides that outline, and the ring stays. Sovrium cannot tell an outline in the colour of the surface under it: pick one that contrasts.
- A `link` marks keyboard focus with an underline beside the ring. A `focus-visible:` text-decoration class on the instance, or in `design.components.link` (its `focusVisible` state), removes the underline; the ring still marks the link.

## Prove it live

`sovrium validate app.yaml` passes; on a page, tab to a button: the focus ring shows, and hovering it darkens it.
