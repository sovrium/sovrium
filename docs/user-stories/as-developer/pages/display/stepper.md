# Stepper

> **Feature Area**: Pages - Display Components
> **Schema**: `src/domain/models/app/pages/components/component-types/display/stepper.ts`
> **E2E Specs**: `specs/pages/display/stepper.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

`steps[i]` names the step that shows `children[i]`, as a tab set names its panels. With `linear` a step is left only once its body is valid. The current step is kept in the address as `?step=<id>`.

---

## US-PAGES-DISPLAY-STEPPER: Stepper

**As a** developer building a multi-step task,
**I want to** split one task into ordered steps whose bodies are any components, with progress, validation per step, an optional Skip and a finish action,
**so that** a long form or a setup flow reads as a sequence a reader can follow, resume after a reload and finish.

### Configuration

```yaml
pages:
  - name: new-project
    path: /projects/new
    components:
      - type: stepper
        steps:
          - { id: details, label: Project details }
          - { id: team, label: Team, optional: true }
          - { id: review, label: Review }
        finishLabel: Create project
        onFinish: { type: navigate, path: /projects }
        children:
          - { type: input, inputType: text, props: { label: Project name, name: name } }
          - { type: input, inputType: email, props: { label: Lead email, name: lead } }
          - { type: text, element: p, content: 'Check the details, then create the project.' }
```

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                           | Status |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-STEPPER-001          | Draw the steps as an ordered rail with the first step current and its body shown                                                                                                                    | ✅     |
| APP-PAGES-STEPPER-002          | Keep the reader on a step whose body is invalid and move on once it is valid                                                                                                                        | ✅     |
| APP-PAGES-STEPPER-003          | Offer Skip on an optional step and keep the current step in the address across a reload                                                                                                             | ✅     |
| APP-PAGES-STEPPER-004          | Label the last button with the finish label and run the finish action                                                                                                                               | ✅     |
| APP-PAGES-STEPPER-005          | Fill a done step and the current step in the primary colour, a check in the done one and the number in the current one, with no ring around either, and leave a step to come plain                  | ✅     |
| APP-PAGES-STEPPER-006          | Name the stepper's parts as shadcn/ui's anatomy does — the stepper, its list, each step with its state, the step's indicator, title, description and separator, each step's content and the actions | ✅     |
| APP-PAGES-STEPPER-007          | Paint the separator after a passed step in the primary colour and the one ahead in the border colour, and draw Back as an outline button and Continue as the default button                         | ✅     |
| APP-PAGES-STEPPER-REGRESSION-2 | A reader tells a done, the current and a step to come apart by sight                                                                                                                                | ⏳     |

### On the shadcn/ui anatomy

shadcn/ui ships no Stepper, so there is no counterpart to copy: the stepper is drawn in shadcn/ui's vocabulary — its colour roles, its Button and the `data-slot` naming — and each part is named on `data-slot` (`-006`):

- `stepper` on the root, beside `data-stepper` and `data-orientation`;
- `stepper-list` on the ordered rail, which stays a list named by the stepper's `aria-label`;
- `stepper-item` on each step of the rail, with its `data-state` (`done`, `current`, `todo`) and, on the current one, `aria-current="step"`;
- `stepper-indicator` on the step's disc, beside `data-stepper-number`;
- `stepper-title` and `stepper-description` on the step's name and its one-line ask;
- `stepper-separator` on the rule drawn between one step and the next, one fewer than the steps;
- `stepper-content` on each step's body, beside `data-stepper-panel`;
- `stepper-actions` on the row holding Back, Skip, Continue and the finish button, beside `data-stepper-footer`.

The indicator is a 24-pixel disc; a done step and the current step are both filled in the primary colour with the primary foreground, the done one showing a check and the current one its number, and neither is ringed (`-005`): the bold title and the check are what tell the current step from a done one. A step to come keeps a plain disc on the page background with its number in the muted foreground. The separator after a passed step is painted in the primary colour, the one ahead in the border colour (`-007`). Back and Skip are outline buttons and Continue and the finish button are default buttons (`-007`), each carrying `data-slot="button"` and its `data-variant`.

The rail is an ordered list, and past five steps it compacts to "Step n of m". An author's `design.components` parts (`rail`, `step`, `panel`, `footer`) reach the same elements.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/display/stepper.ts`
- **E2E Spec**: `specs/pages/display/stepper.spec.ts`

## Regression Tests

| Spec ID                        | Workflow                                                                   | Status |
| ------------------------------ | -------------------------------------------------------------------------- | ------ |
| `APP-PAGES-STEPPER-REGRESSION` | A reader walks a wizard step by step, skips the optional step and finishes | `[x]`  |

---

## Coverage Summary

| User Story               | Title   | Spec Count       | Status   |
| ------------------------ | ------- | ---------------- | -------- |
| US-PAGES-DISPLAY-STEPPER | Stepper | 7 + 2 regression | Complete |
