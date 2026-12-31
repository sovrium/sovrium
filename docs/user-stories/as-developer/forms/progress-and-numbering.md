# Progress and Question Numbers

> **Feature Area**: Forms — How far along a respondent is, and what each question is called
> **Schema**: `src/domain/models/app/forms/display.ts`
> **E2E Specs**: `specs/forms/progress-and-numbering.spec.ts`

## US-FORMS-PROGRESS-AND-NUMBERING: Show Progress as a Percentage, a Duration, and Question Numbers

**As a** developer who publishes long surveys,
**I want to** show a respondent how far along she is as a percentage, how long the form takes, and a number before each question,
**so that** she knows what is left before she starts and while she answers, and a question can be referred to by its number.

### Overview

Three display keys, each off by default ([DEC-1442](../../decisions.md), [DEC-1443](../../decisions.md)):

- **`display.progress`** on a multi-step or one-question form: `format: count` is the line
  (« Step 2 of 4 »); `format: percent` reads « 25% done » (« 25 % effectué »), the share of the
  steps (or questions) of the respondent's path already passed, rounded down, 100% on the review
  page. `bar: true` draws a bar under the line on a multi-step form; a one-question form always has
  one. The bar's value is the percentage and its text the line's words. On a single-page form it is
  refused.
- **`display.timeToComplete: '3m'`**, whole minutes from 1 to 120, prints « Takes about 3 minutes »
  (« Environ 3 minutes ») under the form's title and on its welcome screen. It is the author's
  estimate. Beside `availability.timeLimit` it is refused.
- **`display.questionNumbers: true`** prints « 1. » before each question's label: table fields,
  standalone questions and signatures, never a section, a hidden field, a calculation or media. The
  numbers follow the order drawn and the questions shown, across steps, renumbered when a condition
  shows or hides a question. Read-only fields are not numbered. Messages, the review page and
  stored answers name a question by its label alone.

**Unit contract** (no E2E id; [DEC-1451](../../decisions.md) point 10): the percentage is one formula.
The server's `percentPassed` and the runtime's `writeProgress` are pinned against one table of cases
(first step, a branch that skips steps, the review page, the last question) and must give the same
figure for each.

No form offers to send another answer unless its config asks for it with a `reset` success or a
success page's `reset` action, and that is refused beside `availability.oneResponsePer`.

### Configuration

```yaml
forms:
  - id: 3
    name: staff-survey
    title: Staff survey
    layout: multi-step
    submitTo: { table: staff_answers }
    display:
      questionNumbers: true
      progress: { format: percent, bar: true }
      timeToComplete: 6m
    steps:
      - { id: you, title: About you, fields: [team, years] }
      - { id: work, title: Your work, fields: [workload, tools] }
      - { id: ideas, title: Ideas, fields: [idea] }
```

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                                                              | Status |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-PROGRESS-AND-NUMBERING-001        | A multi-step form with `progress.format: percent` reads « 0% done » on its first step and « 33% done » on its second of three, announced as a status, and « 33 % effectué » on a French page                           | ✅     |
| APP-FORMS-PROGRESS-AND-NUMBERING-002        | With `progress.bar`, a multi-step form draws a progress bar whose value is the percentage and whose text is the line's words, and a branch that shortens the path recomputes it                                        | ✅     |
| APP-FORMS-PROGRESS-AND-NUMBERING-003        | `display.timeToComplete` prints « Takes about 6 minutes » under the form's title, on its welcome screen and without JavaScript, and « Environ 6 minutes » on a French page                                             | ✅     |
| APP-FORMS-PROGRESS-AND-NUMBERING-004        | `display.progress` on a single-page form, `timeToComplete` beside a time limit, and a `timeToComplete` outside 1 to 120 minutes or not written in minutes are refused when the config is read, naming the form         | ✅     |
| APP-FORMS-PROGRESS-AND-NUMBERING-005        | With `display.questionNumbers`, each question's label and accessible name begin with its number, a section, a hidden field and a calculation are not numbered, and a refused field's error names it by its label alone | ✅     |
| APP-FORMS-PROGRESS-AND-NUMBERING-006        | Numbers run on across the steps of a multi-step form, and a question a condition hides takes no number, the questions after it renumbering when it appears                                                             | ✅     |
| APP-FORMS-PROGRESS-AND-NUMBERING-007        | A `reset` success, or a success page's `reset` action, beside `availability.oneResponsePer` is refused when the config is read, while a success page and a message offer no way to send another answer                 | ✅     |
| APP-FORMS-PROGRESS-AND-NUMBERING-REGRESSION | A staff survey tells its respondent how long it takes, numbers its questions and counts her progress in percent                                                                                                        | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/forms/display.ts` — `FormDisplaySchema`'s `progress` (`FormProgressSchema`), `timeToComplete` and `questionNumbers`
- **Renderer**: `src/presentation/render/forms/form-renderer-multi-step.tsx` (`FormStepProgress`, the line) and `form-one-question-screens.tsx` (the bar a one-question form draws)
- **Related**: [display.md](./display.md) — the other display keys, and the welcome screen the duration is printed on
- **Related**: [multi-step.md](./multi-step.md) — the path a branch shortens, and the review page
- **Related**: [availability.md](./availability.md) — the time limit a duration may not sit beside, and `oneResponsePer`
