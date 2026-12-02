# Design-Console Components

> The three types that document a design system rather than build a feature: specimen, field-specimen and preview.

`specimen`, `field-specimen` and `preview` document a design system. They draw what your app renders now, so the page never falls out of date.

```yaml
components:
  - type: specimen
    showSnippet: true # the config that produced it, under the drawing
    component:
      type: button
      label: Save changes
```

Design tokens use ordinary types: `swatch` paints a colour or plots an easing, `badge` with `variant: contrast` grades a pair for legibility, and `card` with `variant: scoped` marks one design among two on a page.

## `specimen`

Draws one component beside the config that produced it. `annotations` label its parts (`[{ part, label }]`), and `showProvenance` shows which layer gave each part its classes: the recipe, your design, or the accessibility floor.

```yaml
- type: specimen
  showProvenance: true
  annotations:
    - { part: root, label: The button itself }
  component: { type: button, label: Save changes }
```

### Naming the subject instead

`subject` draws Sovrium's own catalogue specimen of a type, with the props it needs to show anything. One page can then serve every type:

```yaml
pages:
  - path: /kit/:type
    components:
      - type: specimen
        subject: { type: $param.type }
        showSnippet: true
```

`subject.type` is a type name (`button`) or `$param.<name>`, a segment of the page path.

:::details When a specimen is refused

- `component` and `subject` together, or neither. Write exactly one.
- A literal `subject.type` that is misspelled, or a type a specimen cannot draw, is refused at boot.
- A `$param` segment naming nothing drawable answers `404`.
- A component holding a `form` at any depth, or another `specimen`, is refused. A specimen cannot submit anything.

:::

<!-- sovrium:options type:specimen depth=2 -->

## `field-specimen`

Draws the form control a table field type gets in your record form. `fieldType` is a field type name, `$param.<name>`, or `$record.<field>` from the row it expands from.

```yaml
components:
  - type: field-specimen
    fieldType: single-select
    label: Status
    options: [Draft, Sent, Paid]
```

The control is real but has no form around it, so nobody can submit it. A caption names the place the control comes from; `compact: true` hides it, for a page drawing every type. Without `options`, a select draws empty, as for an author who declares none.

:::details When the specimen says "deferred"

- A field type with no exact control on that surface yet is marked **deferred**, even under `compact`. It draws no approximation.

:::

<!-- sovrium:options type:field-specimen -->

## `preview`

Draws one option of one type at the value you name. All three parts of `subject` are required.

```yaml
components:
  - type: preview
    subject: { type: table, option: pagination.position, value: both }
    caption: 'Pagers above and below, for a grid taller than the viewport.'
  - type: preview
    subject: { type: table, option: striped, value: true }
    showValue: false # hide the printed option path
```

`subject.type` is a type name, `$param.<name>` or `$record.<field>`. `subject.option` is a dotted path, with `[]` for an array level. `subject.value` is a string, a number or a boolean, and a string is read as the option's own kind: `'2'` from a row draws what `2` draws. Write a `caption` saying what this value does, unless it is obvious.

:::details When a preview is refused

- An option path the type does not have is refused, naming the paths it has.
- A value outside a closed set (`badge.variant` takes `status` and `contrast`) is refused, naming the accepted values.
- An object value is refused. The empty string is accepted.
- A `$param` or `$record` part is not checked, since its value arrives with the request.

:::

<!-- sovrium:options type:preview depth=2 -->
