# Quiz Results & Practice

> Show each respondent her own graded result, explain the right answers, offer a practice mode, or lock a quiz to the full screen.

Use when the person asks: "let trainees see their results after I review them", "show the right answers they missed", "a practice quiz with a Check answer button", "count when they leave full screen during the test".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: safety_check
    fields:
      - { id: 1, name: exit_route, type: single-select, options: [stairs, lift] }
      - { id: 2, name: score, type: integer }
      - { id: 3, name: exit_points, type: integer }
      - { id: 4, name: released, type: checkbox }
      - { id: 5, name: trainer_note, type: long-text }
      - { id: 6, name: times_left, type: integer }
forms:
  - id: 12
    name: fire-safety-check
    title: Fire safety check
    submitTo: { table: safety_check }
    fields: [{ kind: table-field, column: exit_route }]
    quiz:
      questions:
        - {
            name: exit_route,
            correct: stairs,
            points: 2,
            pointsColumn: exit_points,
            feedback: { incorrect: Lifts stop during a fire alarm. },
          }
      scoreColumn: score
      release:
        {
          when: review,
          releasedColumn: released,
          feedbackColumn: trainer_note,
          correctAnswers: true,
        }
      lockdown: { fullscreen: true, leftColumn: times_left }
```

## Constraints on releases

- `release` shows her result on a private page linked from her confirmation: at once (`submit`), or once a reviewer ticks `releasedColumn` (`review`). It lists each graded question, her answer, points, `feedback`, the reviewer's note, and with `correctAnswers` the right answers she missed.
- The link is the key: anyone holding it reads the result. A wrong token answers as an unknown form.
- `review` does not make the score secret: it is in her row from sending, visible to table readers and her export. A grade that must stay unknown needs no `release` and a table respondents cannot read.
- Every column the page shows must be readable by everyone the form admits.
- Refused: `editAfterSubmit` beside a release or practice; a release with `storeSubmission: false`; beside a `review` release or `editAfterSubmit`, a message printing `{{$score}}`, `{{$maxScore}}` or `{{$outcome}}`, or an ending testing `$score` or `$outcome`; a `review` release without a checkbox `releasedColumn`; a non-text `feedbackColumn`.

## Constraints on explanations, practice and lockdown

- `explanations: { table, questionColumn, textColumn, keptColumn }` reads one row per question, shown once its kept box is ticked. Give each quiz its own table; index the question column when large. Refused: the form's own or an unknown table; a non-single-line-text question, non-text text or non-checkbox kept column; a write-only, masked or row-read table; one another quiz reads; a quiz neither released nor practised.
- `practice: true` adds « Check answer » to each graded question; the key is public, so it writes no score. Single-page forms only. Refused: practice with a score, points column or `review` release.
- A `results` summary may show « Answered correctly: 25% » only when its `audience` is a role list; otherwise refused.
- `lockdown.fullscreen` counts departures into a number `leftColumn`; it records, never prevents. `secureAssessment` adds a Windows Take a Test link and needs `BASE_URL`. Refused: `leftColumn` without `fullscreen`; `lockdown` on a multi-step or one-question form.

## Prove it live

Answer lift, then tick `released` on the row: her result page shows 0 points and "Lifts stop during a fire alarm."
