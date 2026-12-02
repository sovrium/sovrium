# Questionnaire

> The `questionnaire` component is a questionnaire: one question per screen, answered by choosing, with a count of how many remain.

A `questionnaire` asks one question per screen, with "Question 2 of 5" above it. It sends the answers once, at the end, through one of the app's forms, which keeps its validation, storage and permissions. Reference: shadcn/ui Questionnaire.

```yaml
forms:
  - id: 1
    name: onboarding-quiz
    title: Onboarding quiz
    submitTo:
      table: onboarding_answers
    fields:
      - kind: table-field
        column: team_size
      - kind: table-field
        column: budget_note
pages:
  - name: Onboarding
    path: /onboarding
    components:
      - type: questionnaire
        formRef: onboarding-quiz
        submitLabel: Finish
        items:
          - name: team_size # the form field that stores the answer
            prompt: How many people will use the workspace?
            choices:
              - value: 1-5
                label: 1 to 5
              - value: 6-20
                label: 6 to 20
          - name: budget_note
            prompt: Anything we should know about your budget?
            required: false # offers Skip, and stores an empty answer
            input:
              label: Budget note
```

Each item is one screen. `choices` offers answers, or `input` asks for a typed one. A single choice moves on at once. `multiple: true` keeps several and waits for **Next**. `shortcuts: true` lets the number keys pick a choice.

:::details When a questionnaire is refused

`sovrium validate` refuses these. Fix the config as each line says.

- A `formRef` naming no form of the app. Name a form under `forms`.
- An item whose `name` is not a field of that form. Add the field to the form, or rename the item.
- An item with neither `choices` nor `input`. Give it one of them.

:::

<!-- sovrium:options type:questionnaire -->
