# Multi-Step Forms

> Splitting a form across screens: the three layout modes, step definitions, branching, and one question at a time.

Use when the person asks: "split the onboarding form into three screens", "skip the payment step for enterprise customers", "one question at a time like a survey".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
forms:
  - id: 1
    name: signup
    title: Choose your plan
    layout: multi-step # single-page (default, steps ignored), multi-step, or one-question
    submitTo: { storeSubmission: true }
    fields:
      - {
          kind: standalone,
          name: plan,
          inputType: radio,
          options: [{ value: team }, { value: enterprise }],
        }
      - { kind: standalone, name: card_number, inputType: short-text }
      - { kind: standalone, name: company, inputType: short-text }
    steps:
      - id: plan
        title: Choose a plan
        fields: [plan]
        goToWhen: [{ when: { field: plan, operator: eq, value: enterprise }, goTo: sales }] # first match wins
      - { id: billing, title: Payment, fields: [card_number] }
      - id: sales
        title: Talk to sales
        fields: [company]
        visibleWhen: { field: plan, operator: eq, value: enterprise } # off everyone else's path
```

<!-- sovrium:options FormStepSchema -->

<!-- sovrium:options GoToRuleSchema -->

## Constraints

- A step's `fields` names a standalone field's `name` or a table field's `column`. Next checks only that step's answers.
- The server keeps earlier steps' answers until the form is sent, and forgets an unfinished draft 30 minutes after its last step. Somebody working for several customer organisations has one draft in each.
- A step-level `visibleWhen` takes the step out of the sequence; without a matching `goToWhen` rule, the next step follows. When no visible step follows, the step shows the send button.
- Refused when the config is read: a `goTo` naming a step the form lacks.
- Every step's rules reach the browser with the values they compare: never put a secret in one; gate with `access` or `access.password`.
- `one-question`: one field per screen on the same step model and branching. A single choice moves on once picked; other questions wait for Enter or OK. A progress bar fills above.
- Covers, welcome screens, progress and numbering: **Form Display**. A last page listing every answer: **Review Before Sending**.

## Prove it live

Pick enterprise on `/forms/signup` and press Next: the form skips Payment and opens Talk to sales.
