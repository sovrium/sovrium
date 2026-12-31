# Number Input

> **Feature Area**: Pages - Form Control Components
> **Schema**: `src/domain/models/app/pages/components/index.ts#number-input`
> **E2E Specs**: `specs/pages/form-controls/`

---

## Overview

The number input component provides a numeric input field with optional stepper buttons (+/-) for incrementing and decrementing values. It supports configurable min/max boundaries, step amounts, and visual stepper controls. This component maps to Base UI's `NumberField` primitive and is ideal for quantity selectors, configuration values, and any form field requiring constrained numeric input.

### Component Types Covered

| Component    | Schema Type    | Purpose                                         |
| ------------ | -------------- | ----------------------------------------------- |
| Number Input | `number-input` | Numeric input with optional +/- stepper buttons |

---

## US-PAGES-FORM-CONTROLS-NUMBER-INPUT: Number Input with Stepper

**As a** developer,
**I want to** add a number input component with optional stepper buttons to a page,
**so that** users can enter or adjust a numeric value within a defined range.

### Configuration

```yaml
pages:
  - name: product-config
    path: /products/config
    components:
      - type: number-input
        props:
          id: quantity-input
          aria-label: Quantity
          placeholder: Enter quantity
        min: 0
        max: 100
        step: 5
        defaultValue: 50
        showStepper: true

      - type: number-input
        props:
          id: price-input
          aria-label: Price
          placeholder: '0.00'
        min: 0
        max: 99999
        step: 0.01
        showStepper: false
```

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                                        | Status |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-NUMINPUT-001 | `type: 'number-input'` renders a number input with stepper buttons that change the value                                                                                                         | ✅     |
| APP-PAGES-NUMINPUT-002 | `min` and `max` constrain the value range when user types out-of-bounds values                                                                                                                   | ✅     |
| APP-PAGES-NUMINPUT-003 | `step` controls increment amount via stepper buttons and keyboard arrows                                                                                                                         | ✅     |
| APP-PAGES-NUMINPUT-004 | The number input is drawn as a field whose label sits above one input group, with a decrement button, the number and an increment button, and a step button that would cross a bound is disabled | ✅     |

### On the shadcn/ui anatomy

Reference: shadcn/ui Field, Input Group, Button

`number-input` is drawn as shadcn/ui's Field around one Input Group (`-004`). The label is the field label (`field-label`) and sits above the control. The control is ONE input group (`input-group`), sized to its content: a ghost step button at each end (`input-group-button`, drawing a minus and a plus glyph, still named `decrement` and `increment`) around the number itself (`input-group-control`, still a spinbutton named by the label, centred, with tabular figures). The group's edge paints the input role. When the value already sits on `min`, the decrement button is disabled; on `max`, the increment button is — a button that can do nothing says so instead of clicking into the clamp. The arrow keys still step the value.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts#number-input`
- **Schema**: `src/domain/models/app/pages/components/index.ts` → `min`, `max`, `step`, `defaultValue`, `showStepper`

---

## Regression Tests

| Spec ID                         | Workflow                                                                       | Status |
| ------------------------------- | ------------------------------------------------------------------------------ | ------ |
| `APP-PAGES-NUMINPUT-REGRESSION` | Number input supports stepper clicks, value clamping, and keyboard interaction | `[ ]`  |

---

## Coverage Summary

| User Story                          | Title                     | Spec Count           | Status   |
| ----------------------------------- | ------------------------- | -------------------- | -------- |
| US-PAGES-FORM-CONTROLS-NUMBER-INPUT | Number Input with Stepper | 4                    | Complete |
| **Total**                           |                           | **4 + 1 regression** |          |
