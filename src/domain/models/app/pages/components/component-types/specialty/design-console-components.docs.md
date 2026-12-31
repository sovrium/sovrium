# Design-Console Components

> `specimen` draws one component beside the config that produced it, so a design-system page shows what the app renders now and never falls out of date.

Use when the person asks: "a page showing our button with its config", "label the parts of the card", "one kit page for every component type", "show where each style comes from".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: kit
    path: /kit/:type
    components:
      - type: specimen
        subject: { type: $param.type } # Sovrium's own specimen of the type the address names
        showSnippet: true # the config that produced it, under the drawing
      - type: specimen
        showProvenance: true # which layer gave each part its classes
        annotations: [{ part: root, label: The button itself }]
        component: { type: button, content: Save changes }
```

<!-- sovrium:options type:specimen depth=2 -->

## Constraints

- `annotations` label its parts (`[{ part, label }]`). `showProvenance` shows which layer gave each part its classes: the recipe, your design, or the accessibility floor.
- `subject` draws Sovrium's own catalogue specimen of a type, with the props it needs to show anything, so one page serves every type. `subject.type` is a type name (`button`) or `$param.<name>`, a segment of the page path.
- Refused: `component` and `subject` together, or neither. Write exactly one.
- Refused at boot: a literal `subject.type` that is misspelled, or a type a specimen cannot draw.
- A `$param` segment naming nothing drawable answers `404`.
- Refused: a component holding a `form` at any depth, or another `specimen`. A specimen cannot submit anything.
- Design tokens use ordinary types: `swatch` paints a colour or plots an easing, `badge` with `variant: contrast` grades a pair for legibility, and `card` with `variant: scoped` marks one design among two on a page.
- A field type's control and one option at one value: **Field Specimens and Option Previews**.

## Prove it live

Open `/kit/button`: a button is drawn with its config under it, and `/kit/nope` answers 404.
