# Design System — `questionnaire`

> **Feature Area**: Design System — the data primitive that asks one question per screen and submits the answers once
> **Schema**: `src/domain/models/app/pages/components/component-types/data/questionnaire.ts`
> **E2E Spec**: `specs/design-system/component-types/data/questionnaire.spec.ts`
> **Decision**: [ADR-045](../../../../../architecture/decisions/045-shadcn-as-the-design-system.md) — shadcn/ui is the design system

Reference: shadcn/ui Questionnaire

---

## Overview

An onboarding quiz, an intake survey, a "which plan fits you" flow: one question at a time, answered by choosing, with a count of what is left. Sovrium has two neighbours and neither is this. `stepper` walks through arbitrary bodies and writes nothing; a `form` in wizard mode walks through groups of record fields and is data entry. `questionnaire` is the third shape — one prompt with its choices per screen, auto-advancing on a single choice, skippable when optional — and it writes through the form it names, once, at the end.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-DATA-QUESTIONNAIRE: one question per screen, one submission

**As a** schema author,
**I want to** ask a series of questions one per screen, answered by choosing, and store the answers through one of my app's forms when the last question is answered,
**so that** a visitor finishes a survey without facing a long form, and I collect one complete record per visitor with the validation and permissions my form already declares.

### It writes through a form, never on its own

`formRef` is required and names a top-level `app.forms[]` form: that form owns validation, storage and permissions, so the questionnaire adds no second write path. Each item's `name` is a field of that form. A `formRef` naming no form is refused at validation, as `dialog.formRef` is (`-007`), and so is an item whose `name` is not one of the form's fields (`-008`).

### One screen per question, and nothing written before the end

The visitor sees one prompt at a time with "Question N of M" while `showProgress` is on (the default) (`-001`). Answers are held in the island and submitted once, when the last question is answered: until then nothing reaches the table, and afterwards exactly one record holds every answer (`-005`). A visitor who closes the tab halfway has written nothing.

### Choosing moves the visitor on

A single-choice item advances as soon as a choice is picked (`-002`). An item with `multiple: true` takes several choices and waits for Next (`-003`). Previous returns to an earlier question with its answer still chosen (`-006`). An item with `required: false` offers Skip, and a skipped answer is stored empty (`-004`); `required` defaults to `true`.

### Configuration

The form it submits through, at the app root:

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
        column: tools
      - kind: table-field
        column: budget_note
```

The questionnaire, as a fragment of a page's `components`:

```yaml
type: questionnaire
formRef: onboarding-quiz
submitLabel: Finish
items:
  - name: team_size
    prompt: How many people will use the workspace?
    choices:
      - { value: '1-5', label: '1 to 5' }
      - { value: '6-20', label: '6 to 20' }
      - { value: '21+', label: 'More than 20', description: 'We will suggest a team plan' }
  - name: tools
    prompt: Which tools do you use today?
    multiple: true
    choices:
      - { value: spreadsheet, label: Spreadsheets }
      - { value: crm, label: A CRM }
      - { value: email, label: Email threads }
  - name: budget_note
    prompt: Anything we should know about your budget?
    required: false
    input:
      label: Budget note
      placeholder: Optional
```

### Acceptance Criteria

| Spec ID                                              | Criterion                                                                                                                         | Status |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-001        | One question is shown at a time, with "Question 1 of 3" while `showProgress` is on                                                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-002        | Picking the answer of a single-choice item moves the visitor to the next question                                                 | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-003        | A `multiple: true` item keeps several choices checked and moves on only on Next                                                   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-004        | An item with `required: false` offers Skip, and a required item does not                                                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-005        | No record is written before the last question; finishing writes exactly one record holding every answer, a skipped one left empty | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-006        | Previous returns to the earlier question with its answer still chosen                                                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-007        | A `formRef` naming no form of the app is refused at validation, and the message names the form                                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-008        | An item whose `name` is not a field of the named form is refused at validation, and the message names the item                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-REGRESSION | A new customer answers the onboarding quiz, goes back once, skips the optional question, and one complete record is stored        | ✅     |

### Implementation Notes

- **Excluded from the console catalogue.** It renders a live submit control, so it joins `EXCLUDED_TYPES` with a refusal sentence distinct from `form`'s.
- **Not specified in v1's criteria:** `shortcuts` (number keys pick a choice) and the `input` item's own validation. The input item appears in the regression as the optional third question.
- **Dependency.** The island uses `@shadcn/react`.

### Implementation References

- **Related**: the `form` wizard mode and `dialog.formRef`, whose submit path this type reuses
