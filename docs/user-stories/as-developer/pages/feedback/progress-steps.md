# Step-Rail Progress

> **Feature Area**: Pages - Feedback Components
> **Schema**: The `progress` type with `progressVariant: 'steps'` and `steps[]`
> **E2E Specs**: `specs/pages/feedback/progress-steps.spec.ts`
> **Decision**: [DEC-139](../../../decisions.md) — a stepper is a third rendering of
> `progress`, not a component type of its own

---

## Overview

A step rail draws a named sequence and says which stage the reader is at:
_Account · **Company** · Billing · Review_. It is `progress` with
`progressVariant: 'steps'`, and it takes a `steps[]` array of labels.

`form.wizard` splits a form into steps and draws this rail for it: an `<ol data-wizard-progress>` of
`<li data-wizard-step-label>` with `aria-current="step"`. This variant declares the same rail over
content that is NOT a form: an onboarding sequence, a checkout, anything paged by something other
than a form.

It is a rendering of `progress`, the type that owns "how far through", rather than a `stepper` type
of its own.

### Component Types Covered

| Component | Schema Type                             | Purpose                                        |
| --------- | --------------------------------------- | ---------------------------------------------- |
| Step rail | `progress` + `progressVariant: 'steps'` | A named sequence with the current stage marked |

---

## US-PAGES-FEEDBACK-PROGRESS-STEPS: Step-Rail Progress

**As a** developer building a multi-stage page that is not a form, **I want to** draw the same step
rail the form wizard draws, **so that** a reader knows how many stages there are, what each is
called, and which one they are on — without me building a rail of my own.

### Configuration

```yaml
- type: progress
  progressVariant: steps
  steps: [Account, Company, Billing, Review]
  progressValue: 2 # the 1-based CURRENT step, not a percentage
```

`progressValue` is a position under this variant: `2` of four steps is the second, not 2%. A bar and
a circle plot a ratio; a rail plots a position.

`steps` requires at least two entries. One step is not a sequence, and a rail
with no labels at all is four anonymous dots — the labels ARE the rail.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                      | Status |
| ---------------------------------- | ------------------------------------------------------------------------------ | ------ |
| APP-PAGES-PROGRESSSTEPS-001        | One list item per step, in the authored order, each named by its label         | ✅     |
| APP-PAGES-PROGRESSSTEPS-002        | Exactly one step is marked current, and it is the authored position            | ✅     |
| APP-PAGES-PROGRESSSTEPS-003        | It emits the form wizard's own rail markup rather than a second rail beside it | ✅     |
| APP-PAGES-PROGRESSSTEPS-REGRESSION | A reader sees where they are in a four-step sequence                           | ✅     |

### E2E spec ID → file mapping

| Spec IDs                                          | File                                          |
| ------------------------------------------------- | --------------------------------------------- |
| APP-PAGES-PROGRESSSTEPS-001 .. -003 + -REGRESSION | `specs/pages/feedback/progress-steps.spec.ts` |

### One rail, drawn once (`-003`)

The standalone rail and the wizard's are the same markup, `[data-wizard-progress]` with
`[data-wizard-step-label]` children, so a screen reader hears one vocabulary for one idea and a fix
to one reaches both.

### Not specified here

**Navigation.** The rail reports position; it does not move the reader between
stages. Whatever pages the content — a wizard form, links, an island — owns that,
and a rail that could also navigate would be a second control wearing the same
markup.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/shared-schemas.ts` →
  `ProgressVariantSchema`; `component-types/feedback/progress.ts` → `steps`
- **Markup**: `src/presentation/design/step-rail.tsx` → `StepRail`
