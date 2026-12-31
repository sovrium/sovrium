# Multi-Step Forms

> **Feature Area**: Forms — Layout: multi-step
> **Schema**: `src/domain/models/app/forms/steps.ts`

## US-FORMS-MULTI-STEP: Multi-Step Forms with Branching

**As a** developer,
**I want to** group a long form's fields into named steps with prev/next navigation, per-step validation, a progress indicator, and conditional branching (`goToWhen`),
**so that** I can build long-form workflows — job applications, support intake, onboarding wizards — that match Typeform's and Tally's multi-step layouts and ship at MVP without forcing users to reach for a second tool.

### Overview

Setting `layout: multi-step` on a form switches the renderer from "all fields on one screen" to "one step per screen with navigation buttons". The form's `fields[]` array remains the single source of truth for field definitions; the new `steps[]` array references those fields by `name` and groups them into step pages.

Each step renders only the fields it lists. Validation runs on Next-button click for the current step's visible+required fields; the user cannot advance to the next step while validation fails. Submit happens only on the final step's submit button. Browser-back navigation between steps preserves answers (typing into step 1, advancing to step 2, then clicking Back returns to step 1 with the same values prefilled).

Submitting is the one place a multi-step form differs structurally from a single-page one. Because each step REPLACES the previous step in the DOM rather than hiding it, the browser's final submit carries only the last step's inputs; the earlier answers are recovered from the accumulated step draft, with the submitted body winning on any key the two share. A caller that posts a complete payload straight to the submissions endpoint is unaffected, which is why the behaviour needs a spec that drives an actual browser. An accepted submission forgets the step draft it used, whether the form's script or the draft cookie named it, so the next submission from the same browser starts from nothing; a draft nobody finishes is forgotten 30 minutes after its last step, at the next read or write of any draft.

Next asks the server to check the step before the next one appears, so it shows the same in-flight state as a submit ([display.md](./display.md)): disabled, busy, a spinner and the built-in word "Sending…" until the answer is in, with a second press ignored. The final submit uses `display.pendingLabel` when one is declared.

`goToWhen` lets a step branch to a non-default next step based on field values — the workhorse of "wizard" forms. The `visibleWhen` rule on a step skips the entire step when false. A skipped step's fields are not collected and not validated. The progress indicator computes the completion percentage from visited (non-skipped) steps.

This story does NOT cover one-question-at-a-time rendering ([one-question-at-a-time.md](./one-question-at-a-time.md)) or the progress UI of save-and-resume. It covers strictly the multi-step navigation and validation contract.

### Configuration

A three-step support intake with a branch:

```yaml
forms:
  - id: 1
    name: support
    title: Support Request
    path: /support
    layout: multi-step
    submitTo: { table: support_tickets }

    fields:
      - { kind: table-field, column: email, required: true }
      - {
          kind: standalone,
          name: severity,
          inputType: select,
          options: [Low, Medium, High, Outage],
          required: true,
        }
      - { kind: table-field, column: subject, required: true }
      - { kind: table-field, column: body, required: true }
      - { kind: standalone, name: outage_started_at, inputType: datetime }
      - { kind: standalone, name: phone_for_callback, inputType: phone }

    steps:
      - id: identify
        title: Who are you?
        description: We will email you when we have an update.
        fields: [email]
        # First step — no goToWhen needed

      - id: classify
        title: How serious is this?
        fields: [severity]
        goToWhen:
          # Outage path branches to outage-details
          - when: { field: severity, operator: eq, value: Outage }
            goTo: outage-details

      - id: describe
        title: Tell us what happened
        fields: [subject, body]
        # Default next is the last step (submit), which here is the same step
        # because outage-details handles the Outage path separately.

      - id: outage-details
        title: Outage Details
        fields: [subject, body, outage_started_at, phone_for_callback]

      - id: callback-prefs
        title: Callback Preferences
        fields: [phone_for_callback]
        # Whole step is skipped (not rendered, not validated, not submitted)
        # when the user did not declare an outage. AC APP-FORMS-042.
        visibleWhen:
          field: severity
          operator: eq
          value: Outage
```

### Step Schema (sketch)

```typescript
FormStepSchema = Schema.Struct({
  id: Schema.String, // unique within the form
  title: Schema.optional(Schema.String), // shown above the step
  description: Schema.optional(Schema.String),
  fields: Schema.Array(Schema.String).pipe(Schema.minItems(1)),
  visibleWhen: Schema.optional(VisibleWhenSchema), // skip whole step
  goToWhen: Schema.optional(Schema.Array(GoToRuleSchema)),
})

GoToRuleSchema = Schema.Struct({
  when: VisibleWhenSchema,
  goTo: Schema.String, // target step id
})
```

### The navigation row (AC320, AC321)

Previous and Next — or Previous and the final submit on the last step — sit in
one row below the step's fields, the way back on the left and the way on at the
right edge, with a 16 to 24 px gap above them. A first step shows its way on
alone at the right edge. The form takes the same field spacing as a single-page
hosted form. The words are the engine's and follow the page language
(`US-FORMS-I18N`).

### What a step checks (AC345)

A step is checked against the fields the form offers its reader, exactly as the
final submission is (`US-FORMS-EMBEDDED-IN-PAGES`, AC343): a field of the step
the form marks `required` but never offers her does not stop her moving on.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                                                                          | Status |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-036                           | `layout: multi-step` requires `steps[]` to be non-empty; missing or empty `steps[]` fails validation with a clear error                                                                                                                                                                            | ✅     |
| APP-FORMS-037                           | Each step's `fields[]` lists field names that exist in the form's top-level `fields[]`; unknown names fail validation with an error naming the step id and the missing field                                                                                                                       | ✅     |
| APP-FORMS-038                           | Step ids must be unique within `steps[]`; duplicate ids fail validation with an error naming the duplicate id and both occurrences                                                                                                                                                                 | ✅     |
| APP-FORMS-039                           | The renderer displays one step at a time with a progress indicator showing current step / total visible steps; Next and Previous buttons navigate between steps                                                                                                                                    | ✅     |
| APP-FORMS-040                           | Next-button click validates the current step's required+visible fields; failing validation blocks advancement and surfaces inline errors on the current step                                                                                                                                       | ✅     |
| APP-FORMS-041                           | Previous-button click navigates back without re-running validation and preserves all previously entered values when the user returns to that step                                                                                                                                                  | ✅     |
| APP-FORMS-042                           | A step with `visibleWhen` evaluating false is skipped entirely: it is not rendered, its fields are not validated, and its values are not submitted (treated as if the step did not exist)                                                                                                          | ✅     |
| APP-FORMS-043                           | `goToWhen` rules are evaluated in order on Next-click; the first matching rule's `goTo` step is the next step. When no rule matches, the next step in `steps[]` order is used                                                                                                                      | ✅     |
| APP-FORMS-044                           | A `goToWhen.goTo` that references a step id NOT present in `steps[]` fails validation; a forward-or-self-reference is allowed (self-reference yields a no-op, common in skip patterns)                                                                                                             | ✅     |
| APP-FORMS-181                           | A multi-step form completed in a real browser stores every step's answer, not only the last step's: the visible step replaces the previous one in the DOM, so the earlier answers are recovered from the accumulated step draft, and an answer corrected on the way back is the version that lands | ✅     |
| APP-FORMS-611                           | A multi-step form forgets the answers of its earlier steps once it is submitted, whatever carried its step draft (the form's script or the draft cookie), so a second submission from the same browser inherits none of them and is refused for the first required answer it lacks                 | ✅     |
| APP-FORMS-305                           | While a step is being checked after Next, Next is disabled, marked busy, draws a spinner and reads "Sending…"; a second press sends nothing more, so exactly one check of that step reaches the server, and the next step then appears                                                             | ✅     |
| APP-FORMS-306                           | The final submit of a multi-step form shows the same in-flight state with `display.pendingLabel`, and a second press sends exactly one submission                                                                                                                                                  | ✅     |
| APP-FORMS-310                           | Enter in a field of a step that is not the last moves on as Next does and never sends the form; while that step is being checked, Enter sends nothing at all                                                                                                                                       | ✅     |
| APP-FORMS-MULTI-STEP-PENDING-REGRESSION | A visitor walks a multi-step form on a slow connection, pressing Next and the final submit twice each                                                                                                                                                                                              | [ ]    |
| APP-FORMS-320                           | On a middle step of a hosted multi-step form, Previous and Next sit on one row 16 to 24 px below the last field, Previous on the left and Next at the right edge, and the fields of the step are spaced apart                                                                                      | ✅     |
| APP-FORMS-321                           | On the last step, Previous and the final submit sit on one row with the submit at the right edge; on the first step, Next alone sits at the right edge                                                                                                                                             | ✅     |
| APP-FORMS-345                           | Moving on from a step checks only the fields the form offers its reader: a required field of that step she is never offered lets her move on and file the form, and stays required of a reader it is offered to                                                                                    | ✅     |
| APP-FORMS-398                           | A multi-select answered on a step that is not the last files every option chosen, not only the last one                                                                                                                                                                                            | ✅     |
| APP-FORMS-399                           | A radio left unchecked on a step that is not the last is not sent when the step moves on, and a required radio left unchecked refuses the step                                                                                                                                                     | ✅     |
| APP-FORMS-400                           | Answers given on a step survive Previous and the way back to that step, and are the ones filed                                                                                                                                                                                                     | ✅     |
| APP-FORMS-401                           | A required select left empty refuses the step with the message of the page language under the field, on the control its label names, which is marked invalid and points at it; the column name never reaches the visitor                                                                           | ✅     |
| APP-FORMS-413                           | When no visible step follows the current one, the step's advance answers that none follows, so a Next pressed before the page saw the answer files the form as the final submit does; when a step follows, the advance names it                                                                    | ✅     |
| APP-FORMS-622                           | A step after which no visible step follows offers the send button, not Next, judged on the answers so far and as she answers the step                                                                                                                                                              | ✅     |
| APP-FORMS-414                           | A file input on a step after the first is wired as its step arrives (its file shows as attached there), and the form is sent as multipart whenever any step holds a file, so the file is stored with the submission                                                                                | ✅     |
| APP-FORMS-415                           | The progress line counts the steps on the path the answers take, recomputed on every Next and Previous from `visibleWhen` and `goToWhen`, and is removed once the form is sent                                                                                                                     | ✅     |
| APP-FORMS-421                           | A file a signed-out visitor picks on the first step of a multi-step form is sent with the final submit, after the step that held it has left the page, and is stored with the submission                                                                                                           | ✅     |
| APP-FORMS-MULTI-STEP-NAV-REGRESSION     | The step navigation of a three-step form is one row on every step                                                                                                                                                                                                                                  | [ ]    |
| APP-FORMS-REVIEW-001                    | With `review.enabled`, the last step's button reads Review answers and opens a page headed Review your answers, focused, listing each question on the path by its label with a choice's label, never its stored value, and Not answered for an empty optional one; Send files every answer         | ✅     |
| APP-FORMS-REVIEW-002                    | Each answer's Change button, named after its question, reopens its step with every answer kept; Back to review there checks the step and returns to the review with the new answer, and the review then sends that answer                                                                          | ✅     |
| APP-FORMS-REVIEW-003                    | A refusal from the server after Send reopens the step holding the refused field, the field marked invalid and described by the reason shown once, with the focus on it, and nothing is filed                                                                                                       | ✅     |
| APP-FORMS-REVIEW-004                    | The review works wherever the form is drawn: at `?embed=true` and on a page placing it with `formRef`; in French its words read « Vérifier mes réponses », « Modifier » and « Sans réponse », and at 320 px the page has no sideways scroll and every button is at least 24 px tall                | ✅     |
| APP-FORMS-REVIEW-005                    | `review` on a single-page form is refused when the config is read, naming the form, while the same review on a multi-step form validates                                                                                                                                                           | ✅     |
| APP-FORMS-REVIEW-006                    | A signature reads on the review as signed: a drawn one « Signed », a typed one « Signed as » the typed name, in French « Signé » and « Signé par », never a file name or Not answered                                                                                                              | ✅     |
| APP-FORMS-REVIEW-007                    | When a Change button's step cannot be fetched, the review stays on screen with the focus on that button and a status says why: the connection, time being up, or the form no longer available, in English and in French with « vous »                                                              | ✅     |
| APP-FORMS-REVIEW-008                    | When a changed answer opens a step with an unanswered required question, Back to review shows that step instead of the review, and the review then lists its answer                                                                                                                                | ✅     |
| APP-FORMS-629                           | On a multi-step form, $form names an answer given on any step, in a success page, a toast and a redirect address                                                                                                                                                                                   | ✅     |

### Validation Errors (illustrative messages)

- `forms[0] "support": layout "multi-step" requires steps[] to be non-empty`
- `forms[0] "support" steps[1] "classify" fields[0]: unknown field "severeity" — did you mean "severity"?`
- `forms[0] "support" steps[2] "describe" goToWhen[0].goTo "outagedetails" does not match any step id`
- `forms[0] "support" steps: duplicate step id "identify" at steps[0] and steps[3]`

### Implementation References

- **Schema**: `src/domain/models/app/forms/steps.ts` — `FormStepSchema`, `GoToRuleSchema`
- **Schema**: `src/domain/models/app/forms/index.ts` — `layout` field with `Schema.Literal('single-page', 'multi-step', 'one-question')` and cross-validation for steps-vs-fields
- **Related**: [one-question-at-a-time.md](./one-question-at-a-time.md) — alternative layout that also uses fields from the form
- **Related**: [conditional-logic.md](./conditional-logic.md) — `visibleWhen` shape reused for step-skip and `goToWhen.when`
- **Related**: [fields.md](./fields.md) — the field name registry that step `fields[]` references

### Review Before Sending (REVIEW-001 to REVIEW-008)

A long application or an order is easier to send when the respondent sees every answer first. `review.enabled` ends a multi-step form on a review page:

```yaml
forms:
  - id: 7
    name: grant-application
    title: Grant application
    layout: multi-step
    submitTo: { table: applications }
    review:
      enabled: true
      title: Check your application
    steps:
      - { id: about, title: About you, fields: [full_name, email] }
      - { id: project, title: Your project, fields: [category, budget] }
    fields:
      - { kind: table-field, column: full_name, required: true }
      - { kind: table-field, column: email, required: true }
      - { kind: table-field, column: category }
      - { kind: table-field, column: budget }
```

- **The last step moves on to the review**, checked as Next checks a step. The review lists the questions on the path the answers took, by label, with each answer as the respondent read it: a choice by its label, several choices joined by commas, a file by its name, an optional question left empty as Not answered.
- **Change** reopens a question's step with every answer kept; **Back to review** checks it and returns, unless the new answer opens a step with an unanswered required question, which is shown instead.
- **Send is on the review page.** A refusal from the server reopens the step holding the refused field, with its error on the field.
- **A signature reads as signed**: « Signed », or « Signed as » the typed name.
- **A step that cannot be reopened leaves the review on screen**, with a status saying why.
- A one-question form keeps the summary it always ends on; its Change buttons, and a resumed draft reopening on the review, are deferred (DEC-1420 point 20). Without JavaScript a multi-step form is one page.
