# One Question at a Time

> **Feature Area**: Forms — Layout: one-question
> **Schema**: `src/domain/models/app/forms/index.ts` (planned, `layout` field)

## US-FORMS-ONE-QUESTION-AT-A-TIME: Typeform-Style One-Question Layout

**As a** developer,
**I want to** flip a single config flag to render a form Typeform-style — one field per screen with auto-advance on select/radio, keyboard navigation (Enter to advance, Up/Down to choose options), and a percent-complete progress bar — without writing any custom React,
**so that** I can match the conversational form experience that drives Typeform's higher completion rates compared to traditional one-page forms, while keeping all my validation, conditional logic, and persistence rules unchanged.

### Overview

Setting `layout: one-question` switches the renderer to display exactly one field at a time, full-screen, with Enter advancing to the next field. This is orthogonal to step grouping — `layout: one-question` walks the form's flat `fields[]` in order, applying conditional `visibleWhen` rules to skip hidden fields. (For one-question rendering with explicit step grouping, combine with `layout: multi-step` is NOT supported; the layouts are mutually exclusive.)

The renderer's contract:

- Each visible field is rendered on its own screen.
- For single-choice inputs (`select`, `radio`), choosing an option auto-advances to the next field after a short delay (~250ms) so the user sees their choice highlighted before moving on.
- For text/email/number inputs, pressing Enter advances; pressing Shift+Enter inserts a newline (only meaningful for `long-text` fields).
- Up/Down arrow keys navigate options on `radio` and `select` fields.
- The current field's `visibleWhen` is re-evaluated on every navigation. If `visibleWhen` returns false, the renderer skips the field forward (or backward, on Previous).
- A progress bar at the top of the screen shows `completed / total visible fields` as a percentage.
- The final field is followed by a confirm-and-submit screen (mini-summary). The submit button respects all the same validation rules.

Hidden-by-default fields (`hidden: true`) are NOT rendered as their own screen but their `defaultValue` is still included in the submission, matching the convention from [fields.md](./fields.md).

### Configuration

```yaml
forms:
  - id: 1
    name: nps-survey
    title: How are we doing?
    path: /survey
    layout: one-question
    submitTo:
      automation: post-nps-to-slack
      storeSubmission: true

    fields:
      - kind: standalone
        name: rating
        inputType: rating
        label: How likely are you to recommend us to a friend?
        required: true

      - kind: standalone
        name: reason
        inputType: long-text
        label: What is the main reason for your score?
        required: true
        visibleWhen: { field: rating, operator: notEmpty }

      - kind: standalone
        name: contact_ok
        inputType: radio
        label: May we follow up with you?
        options: [Yes, No]
        required: true

      - kind: standalone
        name: email
        inputType: email
        label: What is your email?
        required: true
        visibleWhen: { field: contact_ok, operator: eq, value: Yes }
```

### Acceptance Criteria

| Spec ID       | Criterion                                                                                                                                                                                                                 | Status |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-045 | `layout: one-question` renders exactly one visible field per screen, in `fields[]` order, with the rest hidden behind navigation                                                                                          | ✅     |
| APP-FORMS-046 | Pressing Enter on the active field advances to the next visible field after the field's validation passes; failing validation surfaces an inline error and blocks advancement                                             | ✅     |
| APP-FORMS-047 | Selecting an option on a `radio` or `select` field auto-advances to the next visible field within ~250ms (long enough to see the choice highlight, short enough to feel snappy)                                           | ✅     |
| APP-FORMS-048 | Up and Down arrow keys move the highlighted option on `radio` and `select` fields; Enter confirms the highlighted option                                                                                                  | ✅     |
| APP-FORMS-049 | A Previous button navigates to the previous visible field; previously entered values are preserved when the user returns                                                                                                  | ✅     |
| APP-FORMS-050 | The progress bar at the top of the screen shows percent-complete computed from visible fields (fields hidden by `visibleWhen` are excluded from both numerator and denominator)                                           | ✅     |
| APP-FORMS-051 | After the last visible field a confirm-and-submit screen renders a read-only summary of the answers; clicking Submit triggers the same validation+submission path as the single-page layout                               | ✅     |
| APP-FORMS-416 | A text, a number and a checkbox question each carry an OK button that moves on to the next visible question exactly as Enter does, refusing an invalid answer the same way; ticking a checkbox does not move on by itself | ✅     |
| APP-FORMS-417 | A multi-select column is asked as several choices, one checkbox per option, and every choice ticked is filed                                                                                                              | ✅     |
| APP-FORMS-543 | OK and Previous are the design's buttons, at least 24 pixels tall, and the progress bar is visible, named and valued by question in the page language                                                                     | ✅     |
| APP-FORMS-572 | On the first question shown, Previous is disabled, announced unavailable and skipped by Tab, down to 320 pixels wide; it turns on once the respondent moves on                                                            | ✅     |
| APP-FORMS-625 | A file picked on a one-question form is filed with the other answers when the summary is sent, stored in its bucket under the name it was picked with                                                                     | ✅     |
| APP-FORMS-626 | An answer the server refuses is shown again under its own question, kept, marked invalid and focused, with the reason announced; nothing is filed until it is corrected and sent again                                    | ✅     |

### Layout Mutual Exclusion

`layout: one-question` and `layout: multi-step` are mutually exclusive — the schema is a `Schema.Literal('single-page', 'multi-step', 'one-question')`. A form that combines step grouping with one-question rendering is not supported.

### Implementation References

- **Schema**: `src/domain/models/app/forms/index.ts` — `layout` field
- **Related**: [multi-step.md](./multi-step.md) — alternative layout
- **Related**: [conditional-logic.md](./conditional-logic.md) — `visibleWhen` drives field-skip in one-question mode
- **Related**: [fields.md](./fields.md) — `inputType: rating` and other one-question-friendly inputs
