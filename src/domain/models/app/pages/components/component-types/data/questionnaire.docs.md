# Questionnaire

> The `questionnaire` component is a questionnaire: one question per screen, answered by choosing, with a count of how many remain.

Use when the person asks: "ask new clients a few questions one at a time", "an onboarding quiz with multiple choice answers", "let people skip a question", "store the answers in my table".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: onboarding_answers
    fields:
      - { id: 1, name: team_size, type: single-line-text }
      - { id: 2, name: budget_note, type: long-text }
forms:
  - id: 1
    name: onboarding-quiz
    title: Onboarding quiz
    submitTo: { table: onboarding_answers }
    fields:
      - { kind: table-field, column: team_size }
      - { kind: table-field, column: budget_note }
pages:
  - name: onboarding
    path: /onboarding
    components:
      - type: questionnaire
        formRef: onboarding-quiz
        submitLabel: Finish
        items:
          - name: team_size # the form field that stores the answer
            prompt: How many people will use the workspace?
            choices: [{ value: 1-5, label: 1 to 5 }, { value: 6-20, label: 6 to 20 }]
          - name: budget_note
            prompt: Anything we should know about your budget?
            required: false # offers Skip, and stores an empty answer
            input: { label: Budget note }
```

<!-- sovrium:options type:questionnaire -->

## Constraints

- One question per screen, with "Question 2 of 5" above it. Reference: shadcn/ui Questionnaire.
- It sends the answers once, at the end, through one of the app's forms, which keeps its validation, storage and permissions.
- `choices` offers answers, or `input` asks for a typed one. A single choice moves on at once. `multiple: true` keeps several and waits for **Next**. `shortcuts: true` lets the number keys pick a choice.
- Refused by `sovrium validate`: a `formRef` naming no form of the app. Name a form under `forms`.
- Refused: an item whose `name` is not a field of that form. Add the field to the form, or rename the item.
- Refused: an item with neither `choices` nor `input`. Give it one of them.

## Prove it live

Answer both screens on `/onboarding` and press Finish: one new record appears in `onboarding_answers`.
