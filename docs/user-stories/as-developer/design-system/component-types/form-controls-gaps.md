# Design System — Form-controls component-types

> **Feature Area**: Design System — visual-regression coverage of form-controls
> primitives
> **Schema**: `src/domain/models/app/pages/components/component-types/form-controls/`
> **E2E Spec**: `specs/design-system/component-types/form-controls/_contract.spec.ts`
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives;
> customization via `app.design.*` only

---

## Overview

The form-controls category groups eleven primitives in the catalog:
`checkbox`, `date-picker`, `field`, `input`,
`radio-group`, `select`, `slider`, `switch`, `textarea`, `toggle`, and
`toggle-group`. This story covers `date-picker`, `field`, `input`, `radio-group`,
`switch`, `textarea`, `toggle` and `toggle-group` at their default configuration.
`select`, `checkbox` and `slider`, and the contracts the islands share, are
covered by the sibling `form-controls.spec.ts`.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-GAPS: form-controls gap primitives render v1 styling consistently

**As a** schema author,
**I want to** use the `date-picker`, `field`, `input`,
`radio-group`, `switch`, `textarea`, `toggle`, and
`toggle-group` primitives in a page and have them render with the v1 design
system surface tokens,
**so that** my form surfaces look finished with zero theme config, and any
future theming-layer change is caught before it ships.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts` (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design system. The visual contract is locked by `specs/design-system/ui-kit.spec.ts` and `foundations.spec.ts` PNG baselines — if compiled CSS drifts from the locked output, either the snapshot is regenerated (with reviewable diff) or the regression is fixed.**

### Renderer-registration note (transparency)

Of these form-controls primitives, registration breaks down as:

**Registered with dedicated server-side renderers (inline emit):**

- `input` (`interactive-components.ts` → `renderInput`) emits a plain
  `<input {...elementProps} />`.
- `field` (`interactive-components.ts` → `renderField`) emits a wrapper
  `<div>` with a `<label>` whose `htmlFor` targets the first nested child's
  `id`.
- `textarea` (`interactive-components.ts` → inline `textarea` factory)
  emits a plain `<textarea {...elementProps}>` with `rows`, `maxLength`,
  and `autoResize` forwarded as siblings of `props`.

**Registered as React islands (`island-form-components.tsx`):**

- `date-picker` (`renderDatePickerIsland`) — eager island
  (`react-day-picker`). SSR placeholder is a non-interactive closed-state
  trigger button.
- `radio-group`, `switch`, `toggle`, `toggle-group` — lazy islands. The
  SSR placeholder is a small skeleton (`bg-background-subtle animate-pulse`
  rectangles inside a `<fieldset>` / `<label>` / `<button>` /
  inline-flex bordered container respectively). The hydrated control
  paints after client mount; the SSR baseline locks the placeholder chrome.

For all unregistered and island-backed primitives the snapshot captures
the SSR surface so that:

1. Any future v1 token change surfaces as a visible PNG diff.
2. The day a dedicated server-side renderer lands (or an existing
   placeholder is restyled), the snapshot will diff against the
   baseline — flagging the change as a reviewable visual diff.

### Light vs dark mode equivalence

All these primitives re-paint between modes — the
wrapping surface tokens (`bg-background-raised`, `border-border`,
`text-foreground`, `text-foreground-muted`) are mode-sensitive through the
`.dark` cascade, and the `placeholder:text-foreground-muted` class on the
`input`, `field`, and `textarea` primitives ensures the placeholder text
repaints with the muted token too. The four island-backed
primitives (`radio-group`, `switch`, `toggle`, `toggle-group`) carry SSR
placeholder skeletons painted with `bg-background-subtle animate-pulse`
that also repaint per mode through the `.dark` cascade. We keep both
light AND dark baselines so the contract stays invariant to any future
markup that adds mode-dependent chrome on top of the current renderers
(or fallback paths or island placeholders).

### Configuration

The reference app (mounted by the spec) contains no theme override. Each
form-controls gap primitive lives at `/component-types/form-controls/<type>`
per
[`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts):

```yaml
# EXCERPT — see reference-app.ts for the canonical default configs.
pages:
  - path: /component-types/form-controls/date-picker
    components:
      - type: date-picker
        dateFormat: 'YYYY-MM-DD'
        datePickerMode: 'single'
        props:
          placeholder: 'Select a date'
          label: 'Date'
  - path: /component-types/form-controls/field
    components:
      - type: field
        fieldLabel: 'Email'
        fieldDescription: 'We will never share your email address.'
        required: true
        children:
          - type: input
            inputType: 'email'
            props:
              id: 'sample-field-email'
              placeholder: 'you@example.com'
  - path: /component-types/form-controls/input
    components:
      - type: input
        inputType: 'text'
        props:
          placeholder: 'Enter text...'
          defaultValue: 'Sample input value'
  - path: /component-types/form-controls/radio-group
    components:
      - type: radio-group
        options:
          - { label: 'Option A', value: 'a' }
          - { label: 'Option B', value: 'b' }
          - { label: 'Option C', value: 'c' }
        defaultValue: 'a'
        orientation: 'vertical'
  - path: /component-types/form-controls/switch
    components:
      - type: switch
        checked: false
  - path: /component-types/form-controls/textarea
    components:
      - type: textarea
        rows: 4
        props:
          placeholder: 'Enter long text...'
  - path: /component-types/form-controls/toggle
    components:
      - type: toggle
        pressed: false
        props:
          content: 'Press me'
  - path: /component-types/form-controls/toggle-group
    components:
      - type: toggle-group
        options:
          - { label: 'Left', value: 'left' }
          - { label: 'Center', value: 'center' }
          - { label: 'Right', value: 'right' }
        toggleType: 'single'
        orientation: 'horizontal'
```

### Acceptance Criteria

| Spec ID                                                       | Criterion                                                                                                                                                                                                | Status |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-DATE-PICKER-001                   | `date-picker` SSR placeholder renders the non-interactive closed-state trigger button with v1 surface tokens                                                                                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATE-PICKER-002                   | Opening the hydrated `date-picker` paints a non-transparent themed calendar popup (`<div role="dialog">` + `<table role="grid">` day matrix)                                                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FIELD-001                         | `field` renders the `<label>` + nested `<input>` pair with `htmlFor`/`id` binding and v1 wrapper tokens, pinned by the light and dark screenshot baselines                                               | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-INPUT-001                         | `input` renders a plain `<input>` painted with v1 surface tokens (`border-border`, `bg-background-raised`, `placeholder:text-foreground-muted`), pinned by the light and dark screenshot baselines       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RADIO-GROUP-001                   | `radio-group` SSR placeholder renders a `<fieldset>` with two skeleton bars (`bg-background-subtle animate-pulse`) inside the v1 wrapper card                                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-SWITCH-001                        | `switch` SSR placeholder renders a `<label>` with a skeleton track (h-5 w-9 `bg-background-subtle animate-pulse`) inside the v1 wrapper card, pinned by the light and dark screenshot baselines          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TEXTAREA-001                      | `textarea` renders a plain `<textarea>` painted with v1 surface tokens (`border-border`, `bg-background-raised`, `placeholder:text-foreground-muted`), pinned by the light and dark screenshot baselines | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TOGGLE-001                        | `toggle` SSR placeholder renders a disabled `<button>` painted with `bg-background-subtle text-foreground rounded-md` inside the v1 wrapper card, pinned by the light and dark screenshot baselines      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TOGGLE-GROUP-001                  | `toggle-group` SSR placeholder renders an inline-flex bordered container with two skeleton rectangles inside the v1 wrapper card                                                                         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-CONTRACT-REGRESSION | Category rollup consolidating all ten `@spec` snapshots into the canonical `@regression` baseline                                                                                                        | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TOGGLE-002                        | `toggleVariant: outline` names its variant on the toggle, which still presses and releases; a toggle without it names `default`                                                                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TOGGLE-GROUP-002                  | A toggle group spaces its items by default, joins them at `spacing: 0`, and passes `toggleVariant` to every item                                                                                         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TOGGLE-VARIANT-REGRESSION         | An editor formats text from outlined toggles and a spaced alignment group                                                                                                                                | [ ]    |

### Toggle variant and group spacing

Reference: shadcn/ui Toggle

Reference: shadcn/ui Toggle Group

shadcn/ui's Toggle and Toggle Group come in a `default` and an `outline` variant, and a toggle group can join its items into one bar or space them apart. `toggleVariant: default | outline` (default `default`) is on both types, and `spacing` (a number; 2 by default, as base-nova; 0 joins the items) on `toggle-group` alone. A group's variant reaches each of its items.

A fragment of a page's `components`:

```yaml
- type: toggle-group
  toggleType: single
  toggleVariant: outline
  spacing: 2
  options:
    - { label: Align left, value: left }
    - { label: Align centre, value: centre }
    - { label: Align right, value: right }
```

### Implementation References

- **Schemas**: `src/domain/models/app/pages/components/component-types/form-controls/{date-picker,field,input,radio-group,switch,textarea,toggle,toggle-group}.ts`
  (the form-controls category uses flat per-type files, NOT per-component
  composer sub-directories like the data category)
- **Renderers**:
  - `src/presentation/render/registry/interactive-components.ts` (`input` → `renderInput`; `field` → `renderField`; `date-picker` → `renderDatePickerIsland`; `textarea` → inline `<textarea>`)
  - `src/presentation/render/registry/island-form-components.tsx` (`radio-group`, `switch`, `toggle`, `toggle-group` → React islands with SSR placeholder skeletons)
- **CSS layer**: `src/infrastructure/css/theme/default-theme-layer.ts` — `V1_TOKEN_LAYER`, `ROLE_TOKEN_BRIDGE`, `NEUTRAL_FLOOR_LAYER`
- **Decision**: [DEC-025](../../../decisions.md)
- **Related**: `specs/design-system/component-types/form-controls/form-controls.spec.ts` (select / checkbox / slider / cross-cutting islands)
