# Form Quizzes

> Grade a form as a quiz: an answer key with points, or an outcome per option, a score the server computes, and endings chosen by that score.

Use when the person asks: "turn the fire safety form into a test with a pass mark", "give 2 points for the right answer", "a personality quiz that says which type you are", "show the score at the end".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: safety_check
    fields:
      - { id: 1, name: exit_route, type: single-select, options: [stairs, lift] }
      - { id: 2, name: extinguishers, type: multi-select, options: [co2, sand, water] }
      - { id: 3, name: assembly_point, type: single-line-text }
      - { id: 4, name: score, type: integer }
forms:
  - id: 12
    name: fire-safety-check
    title: Fire safety check
    submitTo: { table: safety_check }
    fields:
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

<!-- sovrium:options FormQuizSchema -->

## Constraints

- The server grades every submission and edit, never a saved draft, writing `scoreColumn` and each question's `pointsColumn`; a reviewer may change them afterwards.
- Right when: a single choice equals `correct`; a multiple choice has exactly the listed options; a short text equals an accepted answer, ignoring surrounding spaces, case and accents; a number equals it.
- A wrong, missing or hidden answer is worth 0, with no partial credit.
- An outcome quiz lists 2 to 20 `outcomes` and, per question, the outcome each option counts towards. `$outcome`, the one with most points (a tie goes to the first listed), goes into `outcomeColumn`.
- An ending's `when` may test `$score`, `$maxScore`, `$outcome`; a success message may print them. The key never reaches the browser, except through a practice « Check answer ».
- Releases, explanations, practice and locked mode: **Quiz Results & Practice**.

## Constraints refused at load

Each names the form and the question or column:

- `$score`, `$maxScore` or `$outcome` on a form without `quiz`, in a message or a translation.
- A question not of the form, named twice, or ungradable (a rating, a file, a matrix…).
- A `correct` the question does not offer; `correct` beside `outcomes`; an undeclared outcome.
- `scoreColumn` or `pointsColumn` not a number column of the form's table, or also a question; `outcomeColumn` not a text column, or without `outcomes`; any column without `submitTo.table`.
- A question writing, bound or through `submitTo.mapping`, a score, points, released, feedback, outcome or left column: only the server and a reviewer write them.

## Prove it live

Answer stairs, co2 and sand, and car park: the confirmation says "Passed: 6 out of 6." and `score` is 6.
