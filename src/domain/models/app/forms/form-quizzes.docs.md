# Form Quizzes

> Grade a form as a quiz: an answer key with points, or an outcome per option, a score the server computes, and endings chosen by that score.

`quiz` grades a form against an answer key. Name each question with its right answer and its points. The server computes the score and can pick an ending by it.

```yaml
forms:
  - id: 12
    name: fire-safety-check
    title: Fire safety check
    submitTo: { table: safety_check }
    fields:
      - { kind: table-field, column: full_name }
      - { kind: table-field, column: exit_route, label: How do you leave the building? }
      - {
          kind: table-field,
          column: extinguishers,
          label: Which extinguishers suit an electrical fire?,
        }
      - { kind: table-field, column: assembly_point, label: Where is the assembly point? }
    quiz:
      questions:
        - { name: exit_route, correct: stairs, points: 2 }
        - { name: extinguishers, correct: [co2, sand], points: 3 }
        - { name: assembly_point, correct: [car park, the car park] }
      scoreColumn: score
    endings:
      - when: { field: $score, operator: gte, value: 4 }
        onSuccess: { type: message, message: 'Passed: {{$score}} out of {{$maxScore}}.' }
    onSuccess: { type: message, message: 'Not yet: {{$score}} out of {{$maxScore}}.' }
```

## Properties

<!-- sovrium:options FormQuizSchema -->

## How a quiz is graded

The server grades every submission and every edit, never a saved draft. It writes the score into `scoreColumn` and each question's points into its `pointsColumn`. A reviewer may change them afterwards.

| Question                                                    | Right when                                                                |
| ----------------------------------------------------------- | ------------------------------------------------------------------------- |
| A single choice (`radio`, `select`, a single-select column) | its value equals `correct`                                                |
| A multiple choice (`multi-select`, a multi-select column)   | exactly the listed options are chosen, no more and no fewer               |
| A short text (`short-text`, a single-line text column)      | without surrounding spaces and letter case, it equals one accepted answer |
| A number (`number`, an integer or decimal column)           | it equals the number                                                      |

A wrong, missing or hidden answer is worth 0, with no partial credit. A short text ignores surrounding spaces, letter case and accents.

An outcome quiz lists 2 to 20 `outcomes` and, per question, the outcome each option counts towards. `$outcome` is the outcome with the most points, written into `outcomeColumn`. A tie goes to the one listed first.

## Endings by score

An ending's `when` may test `$score`, `$maxScore` and `$outcome`. A success message may print `{{$score}}`, `{{$maxScore}}` and `{{$outcome}}`. The answer key never reaches the browser, except through a practice quiz's « Check answer » button.

## Releasing each respondent's result

`release` shows each respondent her own result on a private page linked from her confirmation. `when: submit` shows it at once. `when: review` waits until a reviewer ticks the row's `releasedColumn`.

```yaml
quiz:
  questions:
    - name: exit_route
      correct: stairs
      points: 2
      pointsColumn: exit_points
      feedback: { incorrect: Lifts stop during a fire alarm. }
  scoreColumn: score
  release:
    { when: review, releasedColumn: released, feedbackColumn: trainer_note, correctAnswers: true }
```

The page lists each graded question, her answer, the points and its `feedback`. `correctAnswers: true` adds the right answers she missed. A reviewer's note in `feedbackColumn` shows too.

:::details What to know before releasing results

- The result link is the key: anyone holding it can read the result.
- `review` does not make the score secret. It is in her row from the moment she sends, so readers of the table and her account export see it. A grade that must stay unknown belongs on a quiz without `release`, in a table respondents cannot read.
- Every column the page shows must be readable by everyone the form admits.
- A wrong or unknown token gets the same answer as an unknown form.

:::

## Explanations

`explanations` reads the explanation of each right answer from a table, one row per question. A row shows only once its kept column is ticked, on the result page and in a practice check. Give each quiz its own table, and index its question column when it grows large.

```yaml
quiz:
  release: { when: submit, correctAnswers: true }
  explanations:
    {
      table: quiz_explanations,
      questionColumn: question,
      textColumn: explanation,
      keptColumn: kept,
    }
```

## Practice quizzes

`practice: true` adds a « Check answer » button to each graded question. Its key is therefore public, so it writes no score. A practice check covers single-page forms.

A results summary (`results`) may show « Answered correctly: 25% » for a graded question when its `audience` is a list of roles.

## A locked mode

`lockdown.fullscreen` asks for the full screen and counts each time the respondent leaves it, into `leftColumn`. The count comes from her browser, so it records a departure and cannot stop one. `lockdown.secureAssessment` adds a link that opens the quiz in the Windows Take a Test app. It needs `BASE_URL`.

```yaml
quiz:
  questions:
    - { name: exit_route, correct: stairs }
  lockdown: { fullscreen: true, leftColumn: times_left, secureAssessment: true }
```

:::details Refused when the configuration is read

Each refusal names the form and the question or column:

- `$score`, `$maxScore` or `$outcome` on a form without `quiz`, in a message or any of its translations;
- a question that is not a question of the form, named twice, or that cannot be graded (a rating, a file, a matrix…);
- a `correct` its question does not offer, `correct` beside `outcomes`, or an outcome `quiz.outcomes` does not declare;
- a `scoreColumn` or `pointsColumn` that is not a number column of the form's table, or is also a question of the form; an `outcomeColumn` that is not a text column, or on a quiz without `outcomes`; any column on a form without `submitTo.table`;
- a question of the form, bound directly or written through `submitTo.mapping`, that writes `scoreColumn`, a `pointsColumn`, `releasedColumn`, `feedbackColumn`, `outcomeColumn` or `leftColumn`: only the server and a reviewer write them;
- `editAfterSubmit` beside a `release` or a practice quiz, and a `release` on a form whose `submitTo.storeSubmission` is `false`;
- beside a `review` release, a success or ending message printing `{{$score}}`, `{{$maxScore}}` or `{{$outcome}}`, or an ending testing `$score` or `$outcome`;
- beside `editAfterSubmit`, a success or ending message printing `{{$score}}`, `{{$maxScore}}` or `{{$outcome}}`, or an ending testing `$score` or `$outcome`;
- a `review` release without a checkbox `releasedColumn`, a `feedbackColumn` that is not a text column, and a practice quiz with a `scoreColumn`, a `pointsColumn` or a `review` release;
- a `lockdown.leftColumn` without `fullscreen`, or naming a column that is not a number column;
- `lockdown` on a `multi-step` or `one-question` form;
- a results summary naming a graded question for anyone but a list of roles, since the share of right answers would give the key away;
- `explanations` naming a table that is not a table of the app, or the form's own; a `questionColumn` that is not a single-line text column, a `textColumn` that is not a text column, a `keptColumn` that is not a checkbox column, or a column the table does not have; one of them write-only or masked, or a table read row by row; a table another form's quiz already reads; and explanations on a quiz neither released nor practised.

:::
