# Form Controls

> **Feature Area**: Pages - Form Control Components
> **Schema**: `src/domain/models/app/pages/components/index.ts`, `src/domain/models/app/pages/components/form-controls.ts`, `src/domain/models/app/pages/components/shared-schemas.ts`
> **E2E Specs**: `specs/pages/form-controls/`

---

## Overview

Sovrium pages support a comprehensive set of form control components that can be used standalone or composed inside `type: 'form'` containers. Each control is configured declaratively with properties for default values, validation, accessibility, and theming. Form controls consume theme tokens (border-input, ring, background) and support disabled states, custom class names, and visibility conditions. Note: form controls opt into `coreFields` and `visibilityFields` modules but not `responsiveFields` or `interactionFields` — responsive layout is handled by the parent container, not individual form controls.

> **Names**: component types follow the names shadcn/ui gives them. `select` is the themed listbox; type-ahead is `type: combobox` (with `allowCustomValue: true` for custom entries), and the browser's own control is `type: native-select`. The one-time-code box is `type: input-otp`; `input` refuses `inputType: one-time-code`, naming `type: input-otp`. A record form is the `form` type (see [pages/data-components/data-form.md](./data-components/data-form.md)).

### Component Types Covered

| Component   | Schema Type   | Purpose                                      |
| ----------- | ------------- | -------------------------------------------- |
| Checkbox    | `checkbox`    | Boolean toggle with optional indeterminate   |
| Radio Group | `radio-group` | Single selection from mutually exclusive set |
| Switch      | `switch`      | On/off toggle with visual slide indicator    |
| Select      | `select`      | Dropdown single or multi-select              |
| Textarea    | `textarea`    | Multi-line text input with auto-resize       |
| Date Picker | `date-picker` | Single date or date range selection          |
| Slider      | `slider`      | Numeric range input with min/max/step        |

---

## Comprehensive Form Control Component Reference

The following YAML demonstrates all form control component types available in Sovrium's page system, including input variants, select (plain, multi-select and searchable), checkbox, radio group, slider, switch, toggle, toggle group, textarea, date picker, and field wrappers:

```yaml
pages:
  - name: form-showcase
    path: /form-showcase
    components:
      - type: input
        props:
          id: full-name
          placeholder: Enter your full name
          type: text
          className: w-full
        inputType: text

      - type: input
        props:
          id: email-address
          placeholder: you@example.com
          type: email
        inputType: email

      - type: field
        props:
          id: username-field
          className: space-y-1
        fieldLabel: Username
        fieldDescription: Choose a unique username for your account.
        required: true
        children:
          - type: input
            props:
              id: username
              placeholder: johndoe
              type: text

      - type: combobox
        props:
          id: country-select
          placeholder: Choose a country
        options:
          - label: United States
            value: us
            icon: flag
          - label: United Kingdom
            value: uk
          - label: France
            value: fr
          - label: Germany
            value: de
        defaultValue: us

      - type: combobox
        props:
          id: tags-multi
          placeholder: Select tags
        options:
          - label: Design
            value: design
          - label: Engineering
            value: engineering
          - label: Marketing
            value: marketing
        multiple: true
        chips: true

      - type: combobox
        props:
          id: city-search
          placeholder: Search for a city...
        options:
          - label: New York
            value: new-york
          - label: London
            value: london
          - label: Paris
            value: paris

      - type: select
        props:
          id: sort-order
          placeholder: Sort by
        options:
          - label: Newest First
            value: newest
          - label: Oldest First
            value: oldest
          - label: Name A-Z
            value: name-asc

      - type: checkbox
        props:
          id: terms-agreement
          aria-label: Accept terms
          label: I agree to the Terms of Service
        checked: false

      - type: checkbox
        props:
          id: select-all
          label: Select all items
        indeterminate: true

      - type: radio-group
        props:
          id: plan-selection
          aria-label: Select a plan
        options:
          - label: Free
            value: free
          - label: Pro
            value: pro
            icon: star
          - label: Enterprise
            value: enterprise
            disabled: true
        defaultValue: pro
        orientation: vertical

      - type: slider
        props:
          id: brightness
          aria-label: Brightness
        min: 0
        max: 100
        step: 5
        defaultValue: 75
        showValue: true

      - type: switch
        props:
          id: dark-mode-toggle
          aria-label: Toggle dark mode
          label: Dark Mode
        checked: false

      - type: toggle
        props:
          id: bold-toggle
          aria-label: Toggle bold
          icon: bold
        pressed: false

      - type: toggle-group
        props:
          id: text-align
          aria-label: Text alignment
        toggleType: single
        options:
          - value: left
            icon: align-left
          - value: center
            icon: align-center
          - value: right
            icon: align-right
          - value: justify
            icon: align-justify

      - type: textarea
        props:
          id: bio
          placeholder: Tell us about yourself...
          className: min-h-[120px]
        rows: 4
        maxLength: 500
        autoResize: true

      - type: date-picker
        props:
          id: event-date
          placeholder: Pick a date
        datePickerMode: single
        dateFormat: YYYY-MM-DD
        minDate: '2025-01-01'
        maxDate: '2025-12-31'

      - type: date-picker
        props:
          id: booking-range
          placeholder: Select date range
        datePickerMode: range
```

---

## US-PAGES-FORM-CONTROLS-001: Checkbox

**As a** developer,
**I want to** add a checkbox component to a page,
**so that** users can toggle a boolean value on or off with an optional indeterminate state.

### Configuration

```yaml
pages:
  - name: settings
    path: /settings
    components:
      - type: checkbox
        props:
          id: accept-terms
          aria-label: Accept terms and conditions
          label: I agree to the Terms of Service
        checked: true

      - type: checkbox
        props:
          id: select-all
          className: text-primary
          label: Select all items
        indeterminate: true

      - type: checkbox
        props:
          id: newsletter
          disabled: true
          label: Subscribe to newsletter
```

### Acceptance Criteria

| Spec ID                         | Criterion                                                            | Status |
| ------------------------------- | -------------------------------------------------------------------- | ------ |
| APP-PAGES-CHECKBOX-001          | `type: 'checkbox'` renders a clickable checkbox input                | ✅     |
| APP-PAGES-CHECKBOX-002          | `checked: true` renders the checkbox in a checked state              | ✅     |
| APP-PAGES-CHECKBOX-003          | `indeterminate: true` renders the checkbox with a dash indicator     | ✅     |
| APP-PAGES-CHECKBOX-004          | `disabled` checkbox cannot be toggled by user interaction            | ✅     |
| APP-PAGES-CHECKBOX-005          | Clicking an unchecked checkbox toggles it to checked                 | ✅     |
| APP-PAGES-CHECKBOX-006          | A checkbox stays where it is drawn when it is ticked                 | ✅     |
| APP-PAGES-CHECKBOX-REGRESSION-2 | A reader ticks a box and the row it sits in does not move under them | 🔴     |

> **Anatomy (shadcn/ui Checkbox on Base UI).** The box is `[role="checkbox"][data-slot="checkbox"]`, its mark `data-slot="checkbox-indicator"` (a check, or a minus when indeterminate), inside a wrapping label (`data-slot="label"`). A checked box fills with the primary role. One departure from shadcn's recipe is deliberate: shadcn edges an UNCHECKED box in the input role, which measures about 1.2:1 against the page; Sovrium edges it in the muted-foreground role so the outline keeps the 3:1 non-text contrast `APP-PAGES-SWITCH-005` asserts (WCAG 2.2 SC 1.4.11).

> **A checkbox holds still when it is ticked (`-006`).** The room for the mark is reserved whether the box is ticked or not, so the row it sits in does not move.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `checked`, `indeterminate`

---

## US-PAGES-FORM-CONTROLS-002: Radio Group

**As a** developer,
**I want to** add a radio group to a page,
**so that** users can select exactly one option from a set of mutually exclusive choices.

### Configuration

```yaml
pages:
  - name: survey
    path: /survey
    components:
      - type: radio-group
        props:
          id: experience-level
          aria-label: Experience level
        options:
          - label: Beginner
            value: beginner
          - label: Intermediate
            value: intermediate
          - label: Advanced
            value: advanced
            icon: star
          - label: Expert
            value: expert
            disabled: true
        defaultValue: intermediate
        orientation: vertical
```

### Acceptance Criteria

| Spec ID             | Criterion                                                              | Status |
| ------------------- | ---------------------------------------------------------------------- | ------ |
| APP-PAGES-RADIO-001 | `type: 'radio-group'` renders labeled radio options from options array | ✅     |
| APP-PAGES-RADIO-002 | `defaultValue` pre-selects the matching radio option                   | ✅     |
| APP-PAGES-RADIO-003 | Clicking a different option deselects the current one                  | ✅     |
| APP-PAGES-RADIO-004 | Disabled option is visible but cannot be selected                      | ✅     |

> **Anatomy (shadcn/ui Radio Group on Base UI).** The group is `data-slot="radio-group"` with its legend `data-slot="field-legend"`; each option is `[role="radio"][data-slot="radio-group-item"]`, and the selected one fills with the primary role and shows a primary-foreground dot (`data-slot="radio-group-indicator"`). The unchecked edge takes the 3:1 departure described under Checkbox.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `options`, `defaultValue`, `orientation`
- **Schema**: `src/domain/models/app/pages/components/shared-schemas.ts` → `OptionItemSchema`

---

## US-PAGES-FORM-CONTROLS-003: Switch

**As a** developer,
**I want to** add a switch component to a page,
**so that** users can toggle a setting on or off with a visual slide indicator.

### Configuration

```yaml
pages:
  - name: preferences
    path: /preferences
    components:
      - type: switch
        props:
          id: dark-mode
          aria-label: Enable dark mode
          label: Dark Mode
        checked: false
```

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                       | Status |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-SWITCH-001          | `type: 'switch'` renders a toggle switch with accessible role                                                                                                                                   | ✅     |
| APP-PAGES-SWITCH-002          | `checked: true` renders the switch in the on position                                                                                                                                           | ✅     |
| APP-PAGES-SWITCH-003          | Clicking the switch toggles between on and off states                                                                                                                                           | ✅     |
| APP-PAGES-SWITCH-004          | Disabled switch cannot be toggled                                                                                                                                                               | ✅     |
| APP-PAGES-SWITCH-005          | An unchecked switch, checkbox and radio show an outline of at least 3:1 contrast against their surface, in light and dark schemes                                                               | ✅     |
| APP-PAGES-SWITCH-006          | A switch is named by a translated `aria-label` among its props, or by a separate label whose `for` names the switch's `id` among its props, and clicking that label toggles the switch it names | ✅     |
| APP-PAGES-SWITCH-REGRESSION-2 | A reader can see where an unchecked switch, checkbox and radio sit, in either scheme                                                                                                            | 🔴     |

> **Anatomy (shadcn/ui Switch on Base UI).** The track is `[role="switch"][data-slot="switch"]` carrying `data-size`, 18.4 by 32 px at the default size, its knob `data-slot="switch-thumb"`; a checked track fills with the primary role. The unchecked track keeps the 3:1 edge `APP-PAGES-SWITCH-005` asserts, the departure from shadcn's recipe described under Checkbox.

> **An unchecked control has no other edge.** A switch that is off, a checkbox that is empty and a radio that is not chosen are identified only by their outline, so that outline is held to the 3:1 non-text contrast floor of WCAG 1.4.11 — against the surface the control sits on, in the light scheme and in the dark one. The criterion measures all four drawings that ship: the `switch` component, the `control: switch` of an endpoint form (a native input, so it works before any script runs), the `checkbox` and the `radio-group`.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `checked`, `size`

---

## US-PAGES-FORM-CONTROLS-004: Select

**As a** developer,
**I want to** add a select dropdown to a page,
**so that** users can choose one or more options from a collapsible list.

### Configuration

```yaml
pages:
  - name: filters
    path: /filters
    components:
      - type: combobox
        props:
          id: country-select
          placeholder: Choose a country
        options:
          - label: United States
            value: us
            icon: flag
          - label: United Kingdom
            value: uk
          - label: France
            value: fr
          - label: Germany
            value: de
        defaultValue: us

      - type: select
        props:
          id: tags-select
          placeholder: Select tags
        options:
          - label: Design
            value: design
          - label: Development
            value: development
          - label: Marketing
            value: marketing
        multiple: true
```

> **Note**: Type-ahead is its own type, `combobox` (US-PAGES-FORM-CONTROLS-006), and the browser's own control is `native-select`; `searchable`, `searchPlaceholder`, `allowCustomValue` and `native` on a `select` are refused, each naming its type.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                             | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-SELECT-001              | `type: 'select'` renders a dropdown trigger showing the selected value                                                                | ✅     |
| APP-PAGES-SELECT-002              | Clicking the trigger opens the options dropdown                                                                                       | ✅     |
| APP-PAGES-SELECT-003              | Selecting an option updates the displayed value                                                                                       | ✅     |
| APP-PAGES-SELECT-004              | Placeholder text is shown when no default value is set                                                                                | ✅     |
| APP-PAGES-SELECT-005              | The type-ahead select is `type: combobox`, filtering options as the reader types                                                      | ✅     |
| APP-PAGES-SELECT-006              | An open select popup sits below its trigger and leaves the page scrollable                                                            | ✅     |
| APP-PAGES-SELECT-007              | An open select popup takes the width of its own field and draws options that are easy to hit                                          | ✅     |
| APP-PAGES-SELECT-008              | A combobox draws one border and pins its popup to the left edge, as the select does                                                   | ✅     |
| APP-PAGES-SELECT-009              | `multiple: true` names every chosen option in the closed trigger                                                                      | ✅     |
| APP-PAGES-SELECT-010              | `chips` on a `select` is refused at boot, naming `type: combobox`                                                                     | ✅     |
| APP-PAGES-SELECT-011              | The trigger publishes its open state while the chevron stays a still glyph                                                            | ✅     |
| APP-PAGES-SELECT-REGRESSION-2     | A reader opens a select, keeps the field and the page, and sees every choice they made                                                | 🔴     |
| APP-PAGES-SELECT-REGRESSION-3     | An author is told at boot when a key asks for a control nothing renders                                                               | 🔴     |
| APP-PAGES-SELECT-012              | Options sharing a `group` are listed together under that group label, which is not itself an option                                   | ✅     |
| APP-PAGES-SELECT-013              | Only consecutive options with the same `group` form one group, so a group interrupted by another is drawn twice, in the order written | ✅     |
| APP-PAGES-SELECT-014              | A select draws a clear control once a value is chosen, which returns it to its placeholder, unless its field is required              | ✅     |
| APP-PAGES-SELECT-015              | `clearable` on a select is refused at boot, naming the rule that now decides                                                          | ✅     |
| APP-PAGES-SELECT-GROUP-REGRESSION | A warehouse clerk picks a carrier from grouped options, then clears the choice                                                        | [ ]    |
| APP-PAGES-SELECT-016              | One select's trigger is made compact through its own `classes.parts.trigger`, and the other selects of the page keep their height     | ✅     |

> **The open list.** The popup sits below its trigger, never over it, pinned to its left edge and at least as wide as its field; it is non-modal, so the page scrolls under it (`-006`, `-007`). `multiple: true` lets the reader choose several options, all of them named in the closed trigger (`-009`). A key the control cannot honour is refused when the config is read rather than dropped: `chips` draws a set inside an input, which a `select` does not have, so it is refused naming `type: combobox` (`-010`).

> **Anatomy (shadcn/ui Select on Base UI).** The select is a `SelectTrigger` (`data-slot="select-trigger"`, `data-size="default"`, a transparent field edged in the input role), a `SelectValue`, and a `SelectContent` popup (`data-slot="select-content"`, the popover-role surface) around the `listbox` of `SelectItem` rows (`data-slot="select-item"`, the check pinned to the row end, the highlighted row in the accent role). Each option row is at least the 24 px WCAG 2.2 target minimum (SC 2.5.8) high (`-007`). The combobox trigger keeps a 1 px transparent border for its focus ring to draw on; the one visible frame is the `InputGroup` (`-008`). The chevron is still in both states: the open state is on the trigger (`aria-expanded`, and `data-popup-open` for styling) and in the popup itself (`-011`).

### A compact trigger is styling (`APP-PAGES-SELECT-016`, DEC-1822)

A select has no `size` key. How tall one trigger is, is a class: `classes.parts.trigger` on that select makes it compact, and `design.components.select.parts.trigger` sets the height of every select.

```yaml
- type: select
  classes: { parts: { trigger: h-7 text-xs } }
  options: [{ label: Open, value: open }, { label: Closed, value: closed }]
  props: { name: status, label: Status }
```

### Option groups and a clear control

Reference: shadcn/ui Select

shadcn/ui's Select groups its options under labels (SelectGroup, SelectLabel): an option takes a `group`, and consecutive options with an equal `group` form one group headed by that label; the options keep the order they were written in, so a group interrupted by another is drawn twice rather than reordered (`-013`). `group` is inert on `radio-group` and `toggle-group`, which share the option schema. A select draws its clear control once a value is chosen, unless the field it belongs to is required (`-014`); there is no key for it (DEC-1624).

A fragment of a page's `components`:

```yaml
- type: select
  props: { id: carrier-select, label: Carrier, placeholder: Choose a carrier }
  options:
    - { label: La Poste Colissimo, value: colissimo, group: Domestic }
    - { label: Chronopost, value: chronopost, group: Domestic }
    - { label: DHL Express, value: dhl, group: International }
```

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `options`, `defaultValue`, `multiple`, `searchable`, `allowCustomValue`

---

## US-PAGES-FORM-CONTROLS-005: Textarea

**As a** developer,
**I want to** add a textarea component to a page,
**so that** users can enter multi-line text with optional character limits and auto-resize.

### Configuration

```yaml
pages:
  - name: feedback
    path: /feedback
    components:
      - type: textarea
        props:
          id: feedback-text
          placeholder: Share your thoughts...
          className: min-h-[100px]
        rows: 4
        maxLength: 500
        autoResize: true
```

### Acceptance Criteria

| Spec ID                | Criterion                                                       | Status |
| ---------------------- | --------------------------------------------------------------- | ------ |
| APP-PAGES-TEXTAREA-001 | `type: 'textarea'` renders a multi-line text input              | ✅     |
| APP-PAGES-TEXTAREA-002 | `rows` property sets the visible number of text lines           | ✅     |
| APP-PAGES-TEXTAREA-003 | `maxLength` prevents input beyond character limit               | ✅     |
| APP-PAGES-TEXTAREA-004 | `autoResize: true` expands the textarea height as content grows | ✅     |

> **Anatomy (shadcn/ui Textarea).** The control is `textarea[data-slot="textarea"]`, drawn with shadcn's Textarea recipe: a transparent field edged in the input role, the ring role on focus, the destructive role while `aria-invalid`. It shares the Input recipe's states, so a textarea and an input in the same form read as one family.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `rows`, `maxLength`, `autoResize`

---

## US-PAGES-FORM-CONTROLS-006: Combobox

**As a** developer,
**I want to** add a combobox component to a page,
**so that** users can search and select from a filtered list of options.

> **Note**: `combobox` is its own type, the name shadcn/ui gives the type-ahead picker. It holds one value by default; `multiple: true` lets the reader choose several, and `chips: true` (only with `multiple`) draws each chosen value as a removable chip inside the input. Use `allowCustomValue: true` to let users enter values not in the options list. The old spelling, `type: select` with `searchable: true`, is refused naming `type: combobox` (`-009`).

### Configuration

```yaml
pages:
  - name: form-page
    path: /form
    components:
      - type: combobox
        allowCustomValue: true
        props:
          id: framework-picker
          label: Framework
        searchPlaceholder: Search frameworks...
        options:
          - label: React
            value: react
            icon: atom
          - label: Vue
            value: vue
          - label: Angular
            value: angular
          - label: Svelte
            value: svelte
          - label: SolidJS
            value: solid
```

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                      | Status |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-COMBOBOX-001          | `type: combobox` renders a searchable autocomplete input                                                                                       | ✅     |
| APP-PAGES-COMBOBOX-002          | Typing in the search input filters options in real time                                                                                        | ✅     |
| APP-PAGES-COMBOBOX-003          | `allowCustomValue: true` lets user enter a value not in options                                                                                | ✅     |
| APP-PAGES-COMBOBOX-004          | No matching options displays an empty state message                                                                                            | ✅     |
| APP-PAGES-COMBOBOX-005          | `type: combobox` opens a search field and narrows its list as the reader types, with no `searchable` key                                       | ✅     |
| APP-PAGES-COMBOBOX-006          | `type: combobox` with `allowCustomValue: true` keeps a typed value that matches no option                                                      | ✅     |
| APP-PAGES-COMBOBOX-007          | `searchable` on a `combobox` is refused at boot, saying a `combobox` is always searchable                                                      | ✅     |
| APP-PAGES-COMBOBOX-008          | `native` on a `combobox` is refused at boot, naming `type: native-select`                                                                      | ✅     |
| APP-PAGES-COMBOBOX-009          | The type-ahead keys on a `select` are refused at boot, each naming `type: combobox`                                                            | ✅     |
| APP-PAGES-COMBOBOX-010          | `multiple: true` lets the reader choose several options by typing, and the field submits every one of them                                     | ✅     |
| APP-PAGES-COMBOBOX-011          | `chips: true` draws each chosen value as a chip inside the input, removed by its own "Remove" button or by Backspace in the empty input        | ✅     |
| APP-PAGES-COMBOBOX-012          | `chips` without `multiple: true` is refused at boot, naming `multiple`                                                                         | ✅     |
| APP-PAGES-COMBOBOX-013          | The combobox's text input is named by its visible caption and takes focus when the caption is clicked, in single and chips mode                | ✅     |
| APP-PAGES-COMBOBOX-014          | With `multiple: true`, a list as `defaultValue` opens with each of its options chosen, drawn as chips, and the field submits every one of them | ✅     |
| APP-PAGES-COMBOBOX-015          | A list as `defaultValue` on a combobox or a record-picker without `multiple: true` is refused at boot, naming `multiple`                       | ✅     |
| APP-PAGES-COMBOBOX-REGRESSION-3 | A support agent tags a ticket with several labels, sees each as a chip, and takes back the ones they did not mean                              | ✅     |

> **Anatomy (shadcn/ui Combobox on Base UI).** The control is ONE input group: `[role="group"][data-slot="input-group"]` draws the only visible border, around the text input (`data-slot="input-group-control"`) and an inline-end addon holding the trigger button (`data-slot="combobox-trigger"`, shadcn's ghost `InputGroupButton`, whose 1 px border is transparent). The open list is `data-slot="combobox-content"` around `combobox-list`, with rows `combobox-item` and the no-match message `combobox-empty`.

### Promotion: `type: combobox`

shadcn/ui names the type-ahead picker a **combobox**, and Sovrium takes the same name. `type:
combobox` takes the `select` keys that make sense for a list you type into — `options` or
`dataSource`, `publishes`, `emptyOption`, `defaultValue`, `searchPlaceholder` and
`allowCustomValue`, plus `multiple` and `chips` — and refuses the two that ask for something it does
not draw. `searchable` is refused because a combobox is always searchable, `native` is refused
because the browser's own control is its own type, `native-select`, and each refusal says what to
write instead. `multiple: true` lets the reader choose several options, each found by typing, and
the field submits every chosen value under its name (`APP-PAGES-COMBOBOX-010`). `chips: true` draws
that set the way shadcn/ui's Combobox does with multiple selection — one removable chip per chosen
value, inside the input (`-011`) — and is refused without `multiple: true`, since it draws a set the
control would not hold (`-012`). `allowCustomValue` keeps a typed value of a single-value combobox
only: with `multiple: true` the reader chooses among the listed options, and a typed value that
matches none of them is not added to the set. A `select` has no input to draw chips in: `chips` on
it is refused naming `type: combobox` (`APP-PAGES-SELECT-010`).

```yaml
- type: combobox
  allowCustomValue: true
  props:
    id: framework-picker
    label: Framework
  searchPlaceholder: Search frameworks...
  options:
    - { label: React, value: react }
    - { label: Vue, value: vue }
    - { label: Svelte, value: svelte }
```

`type: select` with `searchable`, `searchPlaceholder` or `allowCustomValue` is refused, each key
naming `type: combobox` (`-009`).

### A list is a starting set (`APP-PAGES-COMBOBOX-014`, `-015`, DEC-1822)

A combobox that holds several values starts from several: with `multiple: true`, `defaultValue` takes a list of option values, drawn and submitted exactly as if the reader had picked each one (`-014`). A list on a combobox or a record-picker without `multiple: true` is refused at boot with a sentence naming `multiple` (`-015`). A comma-joined string is one value.

```yaml
- type: combobox
  multiple: true
  chips: true
  defaultValue: [billing, urgent]
  options:
    - { label: Billing, value: billing }
    - { label: Urgent, value: urgent }
    - { label: Bug, value: bug }
  props: { name: tags, label: Tags }
```

### The caption labels the input (`APP-PAGES-COMBOBOX-013`)

The field a reader types into is the input, so the input, not the trigger beside it, is labelled by the caption the reader sees: named by it, and focused when the caption is clicked — in single mode and in chips mode.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `searchable`, `allowCustomValue`, `searchPlaceholder`, `options`
- **E2E Spec**: `specs/pages/form-controls/combobox.spec.ts`

---

## US-PAGES-FORM-CONTROLS-007: Date Picker

**As a** developer,
**I want to** add a date picker to a page,
**so that** users can select a single date or a date range from a calendar popup.

### Configuration

```yaml
pages:
  - name: booking
    path: /booking
    components:
      - type: date-picker
        props:
          id: start-date
          placeholder: Pick a date
        datePickerMode: single
        dateFormat: YYYY-MM-DD
        minDate: '2025-01-01'
        maxDate: '2025-12-31'

      - type: date-picker
        props:
          id: date-range
          placeholder: Select date range
        datePickerMode: range
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                   | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATEPICKER-001          | `type: 'date-picker'` renders a date input with calendar popup trigger                                                                                                                      | ✅     |
| APP-PAGES-DATEPICKER-002          | Clicking the trigger opens a calendar popup for date selection                                                                                                                              | ✅     |
| APP-PAGES-DATEPICKER-003          | `datePickerMode: 'range'` allows selecting a start and end date                                                                                                                             | ✅     |
| APP-PAGES-DATEPICKER-004          | `minDate` and `maxDate` constrain the selectable date range                                                                                                                                 | ✅     |
| APP-PAGES-DATEPICKER-005          | An open calendar closes when the reader clicks away from it                                                                                                                                 | ✅     |
| APP-PAGES-DATEPICKER-006          | A date control fills the width its container gives the inputs beside it                                                                                                                     | ✅     |
| APP-PAGES-DATEPICKER-007          | An open calendar names each day with the number it shows, in the page language, and its open state passes the accessibility scan                                                            | ✅     |
| APP-PAGES-DATEPICKER-008          | The trigger reads the chosen date alone, else the `placeholder` alone, else its own words in the page language; a `label` names the control and is never prefixed to what the trigger shows | ✅     |
| APP-PAGES-DATEPICKER-009          | An empty `placeholder` counts as none: the trigger reads its own words ("Pick a date") before its script runs and after                                                                     | ✅     |
| APP-PAGES-DATEPICKER-010          | On a page whose language starts the week on Monday, the open picker starts on Monday, as a `calendar` on the same page does                                                                 | ✅     |
| APP-PAGES-DATEPICKER-011          | `weekStartsOn: 1` starts the open picker on Monday in single and range mode on an English page; a picker without it keeps the page language's Sunday                                        | ✅     |
| APP-PAGES-DATEPICKER-012          | With `weekStartsOn: 1`, Home and End move the focused day to the Monday and the Sunday of its week                                                                                          | ✅     |
| APP-PAGES-DATEPICKER-013          | A `weekStartsOn` outside 0 to 6 is refused when the config is read, naming the key                                                                                                          | ✅     |
| APP-PAGES-DATEPICKER-014          | Inside a drawer, Escape closes the open calendar alone and returns the focus to the picker; the next Escape closes the drawer                                                               | ✅     |
| APP-PAGES-DATEPICKER-REGRESSION-2 | A reader opens a date control that fills its column and dismisses it by looking elsewhere                                                                                                   | 🔴     |

> **The first day of the week (DEC-1841).** The picker draws the `calendar`'s day grid and follows its rule: the page language decides where the week starts, and `weekStartsOn` (the `calendar`'s key, same values) overrides it, in both modes. The date-range picker follows the same rule (its own story).

> **Closing and width (`-005`, `-006`).** A click outside the open calendar closes it, as a second click on its button does. The date control fills the width as the other inputs do, so the fields of a form share one rhythm.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `datePickerMode`, `dateFormat`, `minDate`, `maxDate`
- **Schema**: `src/domain/models/app/pages/components/form-controls.ts` → `DatePickerModeSchema`

---

## US-PAGES-FORM-CONTROLS-008: Label

**As a** developer,
**I want to** add a label component to a page,
**so that** form controls have accessible, clickable text labels that focus their associated input.

> **Note**: Labels are rendered using `type: 'text'` with `tag: 'label'` and `htmlFor` pointing to the target input ID.

### Configuration

```yaml
pages:
  - name: form-page
    path: /form
    components:
      - type: text
        element: label
        props:
          htmlFor: email-input
        content: Email address
        required: true
      - type: input
        props:
          id: email-input
          placeholder: you@example.com
        inputType: email
```

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                      | Status |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-LABEL-001          | `type: label` renders text associated with a form control via htmlFor                                                                                          | ✅     |
| APP-PAGES-LABEL-002          | `required: true` shows a required indicator on the label                                                                                                       | ✅     |
| APP-PAGES-LABEL-003          | Label renders as a `<label>` HTML element for accessibility                                                                                                    | ✅     |
| APP-PAGES-LABEL-004          | A `label` component whose `for` names a control's `props.id` on the same page renders a `<label for>` that focuses the control when clicked                    | ✅     |
| APP-PAGES-LABEL-005          | A `label` whose `for` names no component of its own page is refused at validation, naming the label and the missing id, even when another page carries that id | ✅     |
| APP-PAGES-LABEL-006          | `required: true` on a `label` draws the required mark inside the label, and the control's accessible name stays the label text                                 | ✅     |
| APP-PAGES-LABEL-REGRESSION-2 | An author names the controls of a sign-up form with `label` components, and a reader clicks each name to reach its control                                     | ✅     |

### `label` as a type of its own

Reference: shadcn/ui Label

Criteria 001–003 hold on any label, including a `text` with `element: label` and an `htmlFor` prop. The `label` type is the checked form, with three keys: `text` (required, `$t:` accepted), `for` (the `props.id` of a component **on the same page**) and `required` (default `false`, draws the required mark). A `for` that names no component of its page is refused at validation, the same way a `formRef` naming no form is refused (`-005`); the check is per page because a `<label for>` can only reach an element of its own document.

A fragment of a page's `components`:

```yaml
- type: label
  text: Work email
  for: signup-email
  required: true
- type: input
  inputType: email
  props:
    id: signup-email
    placeholder: you@company.example
```

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/form-controls/label.ts` → the `label` type; `src/domain/models/app/pages/components/index.ts` → `tag`, `htmlFor`, `required` on a `text`
- **E2E Spec**: `specs/pages/form-controls/label.spec.ts`

---

## US-PAGES-FORM-CONTROLS-009: Field

**As a** developer,
**I want to** add a composed field component to a page,
**so that** I can group a label, input control, description, and error message into a single accessible unit.

### Configuration

```yaml
pages:
  - name: profile
    path: /profile
    components:
      - type: field
        props:
          id: name-field
        fieldLabel: Display name
        fieldDescription: This name will be visible to other users.
        required: true
        children:
          - type: input
            props:
              id: name-input
              placeholder: Enter your name
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                              | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-FIELD-001                | `type: field` renders a composed form field with label and input control                                                                               | ✅     |
| APP-PAGES-FIELD-002                | `required: true` shows required indicator on the field label                                                                                           | ✅     |
| APP-PAGES-FIELD-003                | `fieldError` displays an error message below the control                                                                                               | ✅     |
| APP-PAGES-FIELD-004                | Field label click focuses the nested input control                                                                                                     | ✅     |
| APP-PAGES-FIELD-005                | `orientation: horizontal` puts the label beside its control, `vertical` (the default) keeps it above, and `responsive` switches by the width available | ✅     |
| APP-PAGES-FIELD-006                | `errors` draws each message as an item of one error list and marks the control invalid                                                                 | ✅     |
| APP-PAGES-FIELD-007                | `legend` renders the field as a fieldset named by its legend, grouping the controls inside it                                                          | ✅     |
| APP-PAGES-FIELD-008                | `fieldTitle` titles the content beside a choice control, above its description, and names the control                                                  | ✅     |
| APP-PAGES-FIELD-ANATOMY-REGRESSION | A member fills a profile form laid out with horizontal fields, a fieldset, a titled switch and an error list                                           | [ ]    |

> **Anatomy (shadcn/ui Field).** The field is `[role="group"][data-slot="field"][data-orientation="vertical"]`, carrying `data-invalid="true"` while `fieldError` is set. Its label is `data-slot="field-label"`, its help text `data-slot="field-description"`, and its error a `role="alert"` block (`data-slot="field-error"`) painted in the destructive role.

### Orientation, errors, fieldsets and titles

Reference: shadcn/ui Field

shadcn/ui's Field composes a label, a control, a description and its errors, and lays them out vertically, horizontally, or by the width available. `field` takes `orientation: vertical | horizontal | responsive` (default `vertical`); `errors`, a list beside the single `fieldError`, drawn as one error list; `legend`, which renders the field as a `fieldset` whose children form a FieldGroup; and `fieldTitle`, which titles the FieldContent beside a checkbox or switch. shadcn's FieldSeparator is a `separator` with a `label`.

A fragment of a page's `components`:

```yaml
- type: field
  orientation: horizontal
  fieldTitle: Weekly digest
  fieldDescription: A summary of the week every Monday morning.
  children:
    - { type: switch, props: { id: digest-switch, name: digest } }
- type: field
  legend: Shipping address
  children:
    - { type: input, props: { id: street, name: street, placeholder: Street } }
    - { type: input, props: { id: city, name: city, placeholder: City } }
```

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `fieldLabel`, `fieldDescription`, `fieldError`, `required`
- **E2E Spec**: `specs/pages/form-controls/field.spec.ts`

---

## US-PAGES-FORM-CONTROLS-010: Slider

**As a** developer,
**I want to** add a slider component to a page,
**so that** users can select a numeric value within a defined range.

### Configuration

```yaml
pages:
  - name: settings
    path: /settings
    components:
      - type: slider
        props:
          id: volume-slider
          aria-label: Volume
        min: 0
        max: 100
        step: 5
        defaultValue: 50
        showValue: true
```

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                                                                                      | Status |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-SLIDER-001 | `type: 'slider'` renders a draggable range input                                                                                                                                                               | ✅     |
| APP-PAGES-SLIDER-002 | `step` configuration constrains slider increments                                                                                                                                                              | ✅     |
| APP-PAGES-SLIDER-003 | `showValue: true` displays the current value as a label                                                                                                                                                        | ✅     |
| APP-PAGES-SLIDER-004 | Disabled slider cannot be adjusted by user interaction                                                                                                                                                         | ✅     |
| APP-PAGES-SLIDER-005 | A slider takes one number: a default that reaches it as a pair starts the thumb at the pair's first number, with a visible fill of non-negative width                                                          | ✅     |
| APP-PAGES-SLIDER-006 | Before its script loads, a slider is drawn at its value: the fill and the thumb sit at the value's place on the track, a default outside the range at its nearest end, and nothing moves when the script loads | ✅     |
| APP-PAGES-SLIDER-007 | A slider whose `defaultValue` is a pair `[low, high]` draws two thumbs at its two ends, each named by the slider's label and the end it holds, with the fill between them                                      | ✅     |
| APP-PAGES-SLIDER-008 | The two thumbs never cross: moved past the other from the keyboard, a thumb stops at the other's value                                                                                                         | ✅     |
| APP-PAGES-SLIDER-009 | A slider named through `props.name` writes its value into a form field of that name, and the field follows the reader                                                                                          | ✅     |
| APP-PAGES-SLIDER-010 | A named two-thumb slider writes both ends under its name, low first, and both follow the reader                                                                                                                | ✅     |
| APP-PAGES-SLIDER-011 | A pair whose low end is above its high end, or a two-thumb slider given a one-value publisher, is refused when the config is read, naming the key                                                              | ✅     |
| APP-PAGES-SLIDER-012 | A one-thumb slider given the range publisher `{ bindTo, field }` is refused when the config is read, naming `publishes`                                                                                        | ✅     |
| APP-PAGES-SLIDER-013 | A named slider with no default submits the start of its range before its script loads and after                                                                                                                | ✅     |
| APP-PAGES-SLIDER-014 | Each thumb of a range is named in the page language for its end, and its spoken value is the number alone                                                                                                      | ✅     |
| APP-PAGES-SLIDER-015 | Each thumb of a range states the bounds it can reach: the low one up to the high one's value, the high one down to the low one's                                                                               | ✅     |

> **A range slider (DEC-1841).** The pair `[low, high]` given as `defaultValue` is the statement: no second key says the slider picks a band. Two thumbs that never cross, each named by the label and its end in the page language; a slider named through `props.name` submits its value under that name (one field, or two, low first); `publishes` takes the range form a period picker takes (`{ bindTo, field }` both ends included, or `{ bindTo, params: { from, to } }`), and a one-value publisher on a pair is refused, as is a pair written backwards. A pair passed through the open `props` record keeps the one-thumb fallback of -005.

> **Anatomy (shadcn/ui Slider on Base UI).** The slider is `data-slot="slider"`, its rail `slider-track`, the filled part `slider-range` (the primary role) and each handle `slider-thumb`; thumbs align to the rail's edges (`thumbAlignment="edge"`), so the minimum and maximum sit flush with its ends.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `min`, `max`, `step`, `defaultValue`, `showValue`, `size`

---

## Regression Tests

| Spec ID                         | Workflow                              | Status |
| ------------------------------- | ------------------------------------- | ------ |
| `APP-PAGES-FORMCTRL-REGRESSION` | All form controls render and function | `[ ]`  |

---

## US-PAGES-FORM-CONTROLS-SELECT-OPTION-SOURCE: Select option source

**As a** developer,
**I want to** resolve a choice control's options from a system read endpoint,
**so that** a picker can offer the operator's own live values instead of a list I hardcoded.

### Configuration

The values a control most often needs to offer are not rows of a table. The roles a caller may assign are `assignableRoleNames(app)` — the built-ins, the admin tier names, and every name declared in `app.auth.roles[]` — computed from the auth config and stored in no table at all. An app's automation names, agent names and table names are the same shape: facts ABOUT the operator's configuration, served by a read endpoint. A control reads them with `dataSource.system`:

```yaml
# A standalone select
- type: select
  props: { id: role-filter, label: Filter by role }
  dataSource:
    system:
      endpoint: /api/admin/roles
      rowsKey: roles
    valueKey: name # defaults to the envelope's own idKey
    labelKey: name # required — guessing renders blank rows
```

```yaml
# An inline row editor, where `options` and `optionsSource` are exclusive
components:
  - type: table
    dataSource:
      table: members
    columns:
      - field: role
      - type: actions
        actions:
          - label: Change role
            action:
              type: fetch
              method: POST
              url: /api/auth/admin/set-role
            editSelect:
              field: role
              label: Role
              optionsSource:
                system:
                  endpoint: /api/admin/roles
                  rowsKey: roles
                valueKey: name
                labelKey: name
```

`system` is the shared rows envelope, so `rowsKey` / `idKey` / static `query` / route-parameter substitution are described once for every consumer that reads rows. The projection to a choice list is two keys, `valueKey` and `labelKey`.

Both members resolve server-side and are REPLACED with a concrete `options` array before render, so the endpoint never reaches the client bundle.

### Options from a table field

A third source answers a question neither binding does: "the choices this FIELD declares". A `status`, `single-select` or `multi-select` field carries its own `options[]`, which exist before the table holds a row; the table binding reads rows, and the system binding reads one top-level array of an endpoint's reply, where a field's options are nested out of reach. `optionsFrom` names the field instead, so the facet above a grid cannot drift from the grid's own cells.

```yaml
# A facet over the table the address names, on /records/:table
type: select
props: { id: status-facet, label: Status }
emptyOption: { label: Any status }
optionsFrom: { table: $param.table, field: status }
```

The example is a component fragment, rooted at `type:`.

The options come in the field's declared order, each labelled as the field labels it (its value when it has no label). `table` takes a declared table or `$param.<segment>`; an address naming no declared table answers 404, as a route-bound grid does. The reader's read rules apply. Any two of `options`, `dataSource` and `optionsFrom` are refused at load, and so is a field the table does not declare or a field of another type. It is a sibling key rather than a third `dataSource` member because that binding's contract is rows, `limit`, `sort` and `filter`, none of which a declared option list has.

A select's `placeholder` is one of its words, so a translation key in it reads in the page language, as its `label`, its `aria-label` and its option labels do (`-015`).

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                       | Status |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-SELECT-OPTION-SOURCE-001 | A select resolves its options from the endpoint rows                                                                                                            | ✅     |
| APP-PAGES-SELECT-OPTION-SOURCE-002 | The operator's own declared role is offered, which a built-in list could not reach                                                                              | ✅     |
| APP-PAGES-SELECT-OPTION-SOURCE-003 | The endpoint is resolved server-side and never reaches the browser                                                                                              | ✅     |
| APP-PAGES-SELECT-OPTION-SOURCE-004 | An inline row editor resolves the same source                                                                                                                   | ✅     |
| APP-PAGES-SELECT-OPTION-SOURCE-005 | An `editSelect` declaring both a literal list and a source is refused at boot                                                                                   | ✅     |
| APP-PAGES-SELECT-OPTION-SOURCE-006 | An `editSelect` declaring neither is refused at boot                                                                                                            | ✅     |
| APP-PAGES-SELECT-OPTION-SOURCE-007 | A select offers the options a table field declares, in declared order, with no row in the table                                                                 | ✅     |
| APP-PAGES-SELECT-OPTION-SOURCE-008 | A facet naming the table from the address offers that table field options, per URL                                                                              | ✅     |
| APP-PAGES-SELECT-OPTION-SOURCE-009 | An address naming no declared table answers 404, as a route-bound grid does                                                                                     | ✅     |
| APP-PAGES-SELECT-OPTION-SOURCE-010 | The table and field names are resolved server-side and never reach the browser                                                                                  | ✅     |
| APP-PAGES-SELECT-OPTION-SOURCE-011 | A reader who may not read the field is offered none of its options                                                                                              | ✅     |
| APP-PAGES-SELECT-OPTION-SOURCE-012 | A select declaring optionsFrom beside options or dataSource is refused at boot                                                                                  | ✅     |
| APP-PAGES-SELECT-OPTION-SOURCE-013 | optionsFrom naming a field that is not a choice field, or no field at all, is refused at boot                                                                   | ✅     |
| APP-PAGES-SELECT-OPTION-SOURCE-014 | A native-select fed by an endpoint names each code through `valueLabels` in the page language, still submits the code, and shows a code with no entry as itself | ✅     |
| APP-PAGES-SELECT-OPTION-SOURCE-015 | A select whose placeholder is a translation key prompts in the page language, in every language the app speaks                                                  | ✅     |

### Implementation Notes

- `editSelect` declares exactly one of `options` and `optionsSource`. Neither is a dropdown with nothing in it; both is two answers to one question with no defensible precedence.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/form-controls/select-option-source.ts` → `SelectSystemOptionSourceSchema`, `SelectOptionSourceBindingSchema`
- **Schema**: `src/domain/models/app/pages/components/component-types/data/table/columns.ts` → `EditSelectSchema.optionsSource`
- **Schema**: `src/domain/models/app/pages/components/component-types/form-controls/select-options-from.ts` → `SelectOptionsFromSchema` (`select.optionsFrom`)
- **Validation**: `src/domain/models/app/pages/select-option-source-validation.ts`, `src/domain/models/app/pages/page-binding-validation.ts`
- **E2E Spec**: `specs/pages/form-controls/select-option-source.spec.ts`

### Regression Test

| Spec ID                                       | Workflow                                                                                                                         | Status |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-SELECT-OPTION-SOURCE-REGRESSION`   | A role picker offers the operator's declared roles, keeps the endpoint server-side, and refuses an incoherent option declaration | `[ ]`  |
| `APP-PAGES-SELECT-OPTION-SOURCE-REGRESSION-2` | A facet offers a table field's options, follows the table the address names, and refuses an incoherent declaration               | `[ ]`  |

---

## US-PAGES-FORM-CONTROLS-SELECT-NATIVE: Native select

**As a** developer,
**I want to** ask a `select` to render the browser's own control,
**so that** a dense operator surface gets the platform's dropdown — driveable, accessible and free — instead of a themed one it does not need.

### Configuration

```yaml
- type: native-select
  props: { id: status-filter, label: Filter by status }
  options:
    - { label: All, value: '' }
    - { label: Failed, value: failed }
    - { label: Succeeded, value: succeeded }
```

### What the platform control buys, and for whom

|                      | `select`               | `native-select`   |
| -------------------- | ---------------------- | ----------------- |
| Client code          | one hydrated island    | none              |
| No-JavaScript reader | an inert, disabled box | a working control |
| Phone                | a portalled list       | the OS picker     |
| Addressed by         | a role                 | the element       |

The platform control is an element a test driver's "choose this option" verb, a password manager, a translation extension and form autofill all address directly. The server renders it with its options filled, and no island replaces it. The themed listbox suits a surface themed end to end, with a per-option `icon`; the choice belongs to the config author, page by page.

A `native-select` refuses the keys the platform control does not honour — `searchable`, `searchPlaceholder`, `allowCustomValue` and a per-option `icon` — because an unhonoured key would disappear in silence. The rule is in `select-native-validation.ts`.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                  | Status |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-SELECT-NATIVE-001 | A native select answers the driver's choose-an-option verb and reads back                                                  | ✅     |
| APP-PAGES-SELECT-NATIVE-002 | It mounts no island: only the themed sibling on the same page does                                                         | ✅     |
| APP-PAGES-SELECT-NATIVE-003 | The first response carries an ENABLED control with its choices                                                             | ✅     |
| APP-PAGES-SELECT-NATIVE-004 | It resolves a system option source, and the endpoint stays server-side                                                     | ✅     |
| APP-PAGES-SELECT-NATIVE-005 | The default select is unchanged: it still hydrates the themed listbox                                                      | ✅     |
| APP-PAGES-SELECT-NATIVE-006 | `native: true` on a `select` is refused at boot, naming `type: native-select`                                              | ✅     |
| APP-PAGES-SELECT-NATIVE-007 | `native` with a per-option `icon` is refused at boot, the icon alone is not                                                | ✅     |
| APP-PAGES-SELECT-NATIVE-008 | A native select publishes its selection on its shared-filter channel                                                       | ✅     |
| APP-PAGES-SELECT-NATIVE-009 | `type: native-select` answers a test driver's choose-an-option verb, its empty option first, and reads back                | ✅     |
| APP-PAGES-SELECT-NATIVE-010 | `type: native-select` arrives enabled in the first response and mounts no island                                           | ✅     |
| APP-PAGES-SELECT-NATIVE-011 | `native` on a `native-select` is refused at boot, saying to drop the key                                                   | ✅     |
| APP-PAGES-SELECT-NATIVE-012 | `searchable`, `searchPlaceholder` and `allowCustomValue` on a `native-select` are refused at boot, naming `type: combobox` | ✅     |
| APP-PAGES-SELECT-NATIVE-013 | A per-option `icon` on a `native-select` is refused at boot, as it is on a native `select`                                 | ✅     |

> **Anatomy (shadcn/ui Native Select).** A `data-slot="native-select-wrapper"` (with `data-size`) holds the browser's own `select[data-slot="native-select"]`, drawn without the platform arrow (`appearance-none`), and a chevron glyph (`data-slot="native-select-icon"`); options are `data-slot="native-select-option"`. The recipe's class list names `disabled:` variants, which style a disabled control and disable nothing, so the criteria that require an enabled first response read the `disabled` ATTRIBUTE, never the word inside `class`.

### Promotion: `type: native-select`

shadcn/ui ships the browser's own dropdown as its own component, **Native Select**, and Sovrium
takes the same name. `type: native-select` takes `options` or `dataSource`, `publishes`,
`emptyOption`, `defaultValue` and `multiple`. It refuses `native`, which it always is, and the three
type-ahead keys — `searchable`, `searchPlaceholder`, `allowCustomValue` — whose control is `type:
combobox`. A per-option `icon` is refused because an `option` element cannot paint one.

```yaml
- type: native-select
  props: { id: status-filter, label: Filter by status }
  emptyOption: { label: All }
  options:
    - { label: Failed, value: failed }
    - { label: Succeeded, value: succeeded }
```

`type: select` with `native: true` is refused naming `type: native-select` (`-006`).

### Implementation Notes

- `-005` is the control: the default `select` keeps its themed listbox.
- **`multiple` is allowed.** A multi-select is a real platform control; whether it suits a page is the author's judgement.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/form-controls/native-select.ts`
- **Validation**: `src/domain/models/app/pages/select-native-validation.ts` → `validateAllNativeSelects`
- **Renderer**: `src/presentation/render/registry/island-form-components.tsx` → the `select` entry
- **E2E Spec**: `specs/pages/form-controls/native-select.spec.ts`

### Regression Test

| Spec ID                                | Workflow                                                                                                                      | Status |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-SELECT-NATIVE-REGRESSION`   | An operator filter bar is driveable and code-free, and the themed control beside it is untouched                              | `[ ]`  |
| `APP-PAGES-SELECT-NATIVE-REGRESSION-2` | A filter bar declared as `type: native-select` is driveable and code-free, and the keys that name another control are refused | `[ ]`  |

---

## US-PAGES-FORM-CONTROLS-SELECT-EMPTY-OPTION: Select empty option

**As a** developer,
**I want to** give a `select` an "All" row that submits nothing,
**so that** a filter bar whose choices come from a read endpoint opens on everything instead of on whichever row sorted first.

### Configuration

The control, as one entry of a page's `components:` list:

```yaml
type: native-select
props: { id: automation-filter, label: Filter by automation }
emptyOption: { label: All automations }
dataSource:
  system: { endpoint: /api/admin/automations, rowsKey: automations }
  valueKey: name
  labelKey: name
publishes: { bindTo: runs, param: automationName }
```

The example is a component fragment, rooted at `type:`.

### Why it exists

A dynamic `dataSource` REPLACES the option list outright, and `options` beside `dataSource` is refused at decode, so a sourced control needs its own way to carry an "everything" row. `placeholder` is not that row: it submits nothing because it is not a choice at all.

`emptyOption` is a property of the CONTROL rather than of where its choices come from, so a statically-authored list and a sourced one spell it the same way.

### Why the value is fixed

The empty string IS the unset state, everywhere it lands. A shared-filter publisher publishes `''` for a cleared selection, and the fetch layer drops an empty value from the URL — so "All" needs no special case. A configurable value would be an ordinary option, which an author declares in `options`.

### One list, both controls

The row is folded into the resolved option list BEFORE either renderer sees it, so the platform `<select>` and the themed listbox receive the same array.

With no `defaultValue` declared, document order leaves the unset row selected — which is the whole point on a filter bar, whose resting state is "everything".

### Two refusals

| Declared beside                  | Why it is refused                                                                                                                                  |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `multiple: true`                 | A multi-select expresses "none" by selecting nothing. An option submitting `''` JOINS the selection instead of clearing it                         |
| a static option with `value: ''` | Two choices with one value cannot be told apart when the selection is read back — the browser reports `''` and nothing says which line was clicked |

Both are refused rather than degraded: a key this control cannot honour would disappear in silence. The rules live in `select-empty-option-validation.ts`.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                                                                   | Status |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-SELECT-EMPTY-OPTION-001 | A system-sourced filter opens on the unset choice, ahead of the resolved rows                                                                                                                                                                               | ✅     |
| APP-PAGES-SELECT-EMPTY-OPTION-002 | Choosing it clears the shared filter it publishes                                                                                                                                                                                                           | ✅     |
| APP-PAGES-SELECT-EMPTY-OPTION-003 | The themed control receives the identical first option                                                                                                                                                                                                      | ✅     |
| APP-PAGES-SELECT-EMPTY-OPTION-004 | A statically-authored list gets the same row                                                                                                                                                                                                                | ✅     |
| APP-PAGES-SELECT-EMPTY-OPTION-005 | An `emptyOption` on a `multiple` select is refused at boot                                                                                                                                                                                                  | ✅     |
| APP-PAGES-SELECT-EMPTY-OPTION-006 | An `emptyOption` beside an already-empty option is refused at boot                                                                                                                                                                                          | ✅     |
| APP-PAGES-SELECT-EMPTY-OPTION-007 | A control without one still shows its placeholder                                                                                                                                                                                                           | ✅     |
| APP-PAGES-SELECT-EMPTY-OPTION-008 | A themed control with an `emptyOption` and no `defaultValue` opens on that row: its trigger reads the row's label and the row is the selected option; a declared `defaultValue` still wins                                                                  | ✅     |
| APP-PAGES-SELECT-EMPTY-OPTION-009 | A `combobox` (the type-ahead control) with an `emptyOption` and no `defaultValue` rests on that row: its field reads the row's label and the row is the selected option; a declared `defaultValue` still wins, and a search matching no option lists no row | ✅     |

### Implementation Notes

- **`-003` holds the themed control to the same list**: the hydrated listbox keeps its "All" row.
- **`-007` is the control**: a select declaring no `emptyOption` whose source resolves nothing shows its `placeholder`.
- **`-008` is the themed control's resting state.** It opens on the row, as the native control does, and a declared `defaultValue` beats it.
- **`-009` is the same rule on the type-ahead control.** The combobox rests on its empty row once the server resolves an absent `defaultValue` to the row's `''`, the same resolution the themed select reads. Its empty row is a choice, not a search match: a search that matches no option lists no row.
- **`-006` refuses the COLLISION, not the empty value itself**: the same list WITHOUT `emptyOption` decodes and renders its empty-valued row.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/form-controls/select.ts` → `emptyOption`
- **Validation**: `src/domain/models/app/pages/select-empty-option-validation.ts` → `validateAllSelectEmptyOptions`
- **Projection**: `src/domain/models/app/pages/select-empty-option.ts` → `withEmptyOption`
- **Renderer**: `src/presentation/render/registry/island-form-components.tsx` → `buildSelectProps`
- **E2E Spec**: `specs/pages/form-controls/select-empty-option.spec.ts`

### Regression Test

| Spec ID                                    | Workflow                                                | Status |
| ------------------------------------------ | ------------------------------------------------------- | ------ |
| `APP-PAGES-SELECT-EMPTY-OPTION-REGRESSION` | A sourced filter bar opens unfiltered and returns to it | `[ ]`  |

---

## US-PAGES-FORM-CONTROLS-ONE-TIME-CODE: One-time code input

**As a** developer whose app mails a verification code,
**I want to** declare the box that code is typed back into,
**so that** the reader's phone can offer the code it just received, instead of
them reading six digits off a notification and typing them into a text field.

The email OTP sign-in mails a code whenever `auth.emailTemplates.emailOtp` is configured. `input-otp` is the control to type it back.

### Configuration

```yaml
- type: input-otp
  props: { label: Verification code }
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                       | Status |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-ONETIMECODE-001          | A labelled code entry accepts the mailed code and holds it as ONE value                                         | ✅     |
| APP-PAGES-ONETIMECODE-002          | The field carries the attributes a device keys its autofill on: the one-time-code hint and a numeric inputmode  | ✅     |
| APP-PAGES-ONETIMECODE-003          | `type: input-otp` is a labelled code entry that accepts the mailed code and holds it as ONE value               | ✅     |
| APP-PAGES-ONETIMECODE-004          | `type: input-otp` carries the one-time-code autofill hint and a numeric inputmode, with no `inputType` declared | ✅     |
| APP-PAGES-ONETIMECODE-005          | `inputType` on an `input-otp` is refused at boot, saying an `input-otp` is always a one-time code               | ✅     |
| APP-PAGES-ONETIMECODE-006          | `inputType: one-time-code` on an `input` is refused at boot, naming `type: input-otp`                           | ✅     |
| APP-PAGES-ONETIMECODE-REGRESSION   | A reader receives a code, types it, and the field holds it whole                                                | ✅     |
| APP-PAGES-ONETIMECODE-REGRESSION-2 | A reader types the code into a box declared as `type: input-otp`, and the field holds it whole                  | ✅     |

### E2E spec ID → file mapping

| Spec IDs                                                       | File                                                    |
| -------------------------------------------------------------- | ------------------------------------------------------- |
| APP-PAGES-ONETIMECODE-001 .. -006 + -REGRESSION, -REGRESSION-2 | `specs/pages/form-controls/one-time-code-input.spec.ts` |

### Promotion: `type: input-otp`

shadcn/ui names the code box **Input OTP**, and Sovrium takes the same name. `type: input-otp` takes
the `input` keys minus `inputType`, and refuses `inputType` because the box is always a one-time
code. It carries the one-time-code autofill hint and a numeric keyboard (`-003`, `-004`).

```yaml
- type: input-otp
  props: { label: Verification code }
```

`type: input` with `inputType: one-time-code` is refused naming `type: input-otp` (`-006`).

### The attributes a device keys its autofill on (`-002`)

The phone that receives a code offers it only to a field that asks for it.
`autocomplete="one-time-code"` plus a numeric `inputmode` is what platforms key their autofill on,
so those attributes are asserted rather than treated as styling.

`-002` also asserts the element does NOT carry `type="one-time-code"`: that is not an HTML input
type, and a browser meeting it falls back to `text` and discards the numeric keyboard.

### One value (`-001`)

Whether the control draws six boxes or one is a rendering choice; `-001` asserts that the VALUE is
one string.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/form-controls.ts` → `InputTypeSchema`, which is where the `type` this control may carry is constrained
- **Renderer**: `src/presentation/render/registry/interactive-components.ts` (`input` → `renderInput`) — the autocomplete and inputmode attributes are server-rendered, so the control is autofillable before any hydration

---

## US-PAGES-FORM-CONTROLS-CONTROL-LABEL: Control label

**As a** developer declaring a toggle, a checkbox or a switch,
**I want to** name it with `props.label`,
**so that** the word I wrote is the word that renders — including before the
JavaScript lands.

`label` is what a form control is CALLED, and what an author reaches for first. The server-rendered
control and its island read it the same way.

**Both spellings are read.** `content` is what every other control in the catalogue reads. `label`
wins when both are present: the more specific name beats the generic slot.

### Configuration

```yaml
- type: toggle
  props: { label: Bold }
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                | Status |
| --------------------------------- | ---------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CONTROLLABEL-001        | A toggle renders `props.label`, and still renders `props.content`                        | ✅     |
| APP-PAGES-CONTROLLABEL-002        | A checkbox and a switch carry their label in the SERVED markup, not only after hydration | ✅     |
| APP-PAGES-CONTROLLABEL-003        | A control's test id addresses exactly one element after hydration                        | ✅     |
| APP-PAGES-CONTROLLABEL-REGRESSION | An author names three controls and reads those names back on the page                    | ✅     |

### E2E spec ID → file mapping

| Spec IDs                                         | File                                              |
| ------------------------------------------------ | ------------------------------------------------- |
| APP-PAGES-CONTROLLABEL-001 .. -003 + -REGRESSION | `specs/pages/form-controls/control-label.spec.ts` |

### The served markup carries the label (`-002`)

`-002` reads the SERVED markup: the server-rendered control already carries its name, so it reads
the same before and after hydration.

### One element per control (`-003`)

The test id resolves to exactly one node after hydration.

### Implementation References

- **Renderers**: the toggle, checkbox and switch renderers in `src/presentation/render/registry/island-form-components.tsx`, which emit the server-rendered control and its label
- **Islands**: the matching islands under `src/presentation/islands/`, which hydrate onto that markup rather than replace it

---

## Coverage Summary

| User Story                                  | Title                | Spec Count              | Status   |
| ------------------------------------------- | -------------------- | ----------------------- | -------- |
| US-PAGES-FORM-CONTROLS-001                  | Checkbox             | 6                       | Complete |
| US-PAGES-FORM-CONTROLS-002                  | Radio Group          | 4                       | Complete |
| US-PAGES-FORM-CONTROLS-003                  | Switch               | 6                       | Complete |
| US-PAGES-FORM-CONTROLS-004                  | Select               | 16                      | Complete |
| US-PAGES-FORM-CONTROLS-005                  | Textarea             | 4                       | Complete |
| US-PAGES-FORM-CONTROLS-006                  | Combobox             | 15                      | Complete |
| US-PAGES-FORM-CONTROLS-007                  | Date Picker          | 14                      | Complete |
| US-PAGES-FORM-CONTROLS-008                  | Label                | 6                       | Complete |
| US-PAGES-FORM-CONTROLS-009                  | Field                | 8                       | Complete |
| US-PAGES-FORM-CONTROLS-010                  | Slider               | 15                      | Complete |
| US-PAGES-FORM-CONTROLS-SELECT-OPTION-SOURCE | Select option source | 15                      | Complete |
| US-PAGES-FORM-CONTROLS-SELECT-NATIVE        | Native select        | 13                      | Complete |
| US-PAGES-FORM-CONTROLS-SELECT-EMPTY-OPTION  | Select empty option  | 9                       | Complete |
| US-PAGES-FORM-CONTROLS-ONE-TIME-CODE        | One-time code input  | 6 + 2 regression        | Complete |
| US-PAGES-FORM-CONTROLS-CONTROL-LABEL        | Control label        | 3 + 1 regression        | Complete |
| **Total**                                   |                      | **140 + 18 regression** |          |
