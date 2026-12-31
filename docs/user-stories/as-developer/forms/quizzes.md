# Quizzes

> **Feature Area**: Forms — Grading a form as a quiz, releasing results, and a locked mode
> **Schema**: `src/domain/models/app/forms/quiz.ts` (`FormQuizSchema`, `FormQuizQuestionSchema`, `FormQuizReleaseSchema`, `FormQuizLockdownSchema`, `FormQuizExplanationsSchema`)
> **E2E Specs**: `specs/forms/quizzes.spec.ts`
> **Status**: `[x]` Complete

## US-FORMS-QUIZZES: Grade a Form as a Quiz, Release Each Respondent's Result, and Lock the Screen While It Is Taken

**As a** developer who builds a knowledge check, a training test or a personality quiz,
**I want to** give a form an answer key with points per question or an outcome per option, have the server compute the score from the stored answers, choose the ending by that score or outcome, show each respondent her own result when I decide, and ask for a locked screen while she answers,
**so that** a quiz built with Sovrium grades itself the way a Google Forms, Microsoft Forms, Typeform or Fillout quiz does, without a formula column added up by hand and without handing the answer key to the browser.

### Overview

One key, `quiz`, joins a form ([DEC-1475](../../decisions.md), [DEC-1476](../../decisions.md), [DEC-1477](../../decisions.md)).

**Grading** (`quiz.questions`, DEC-1475). Each entry names a question of the form once, with either `correct` and `points` (1 by default, 0 to 1000) or `outcomes`. Only a question whose answer can be compared is graded: a single choice (`radio`, `select`, a `single-select` column) right when its value equals `correct`; a multiple choice (`multi-select`, a `multi-select` column) right when the chosen set is exactly the listed set, with no partial credit; a short text right when, without surrounding spaces and letter case, it equals one of the accepted answers listed; a number right when it equals the number. Any other question is refused when the config is read. A wrong, missing or hidden answer is worth 0. The server computes the score from the answers it stores, after every other rule has accepted them, on every road that files or changes a submission: the form's page, a JSON client, the last step of a multi-step form, a resumed draft once sent, and an edit through the edit link, which grades again. A draft is not graded. The score is written into `scoreColumn` (a number column of the form's table) and each question's points into its `pointsColumn` if it names one; the browser cannot set either: a value sent for them is ignored. The submission ledger keeps the score with the answers.

**Outcomes** (`quiz.outcomes`, DEC-1475). An outcome quiz lists 2 to 20 outcomes and, per question, the outcome each option counts one point towards. `$outcome` is the outcome with the most points, the first listed on a tie, written into `outcomeColumn`.

**Endings by score.** An ending's `when` may test `$score`, `$maxScore` (the points of every graded question) and `$outcome` with the operators of any condition, and an ending's message may recall `{{$score}}`, `{{$maxScore}}` and `{{$outcome}}` (the outcome's `label`). Without `quiz`, naming one of them is refused when the config is read.

**The key stays on the server.** Before a submission is accepted, no address of the form (its page, its `path`, `?embed=true`, a page placing it with `formRef`, a step fragment, a draft, the launcher frame) carries which answer is right, any feedback sentence or any points, except on a practice quiz.

**Releasing results** (`quiz.release`, DEC-1476). `release.when: submit` shows « Your score: 7 out of 10 » on the confirmation and links « See your answers » to her own result page; `release.when: review` links the result page at once but shows « Your result will appear once your answers are reviewed » until a reviewer ticks the `releasedColumn` of her row. The result page lists each graded question with her answer, whether it was right, the points it earned and the `feedback` sentence for a right or a wrong answer; `correctAnswers: true` adds the right answer to each question she missed; `feedbackColumn` shows the note a reviewer wrote on her row. A reviewer grades in the form's table: by response, editing a row's `scoreColumn` and `feedbackColumn`, or by question, editing one `pointsColumn` down the grid. The page shows the score as her row holds it now.

- **Her page only, through the form's gate.** The result page lives at `/forms/<name>/result/<token>` and `<path>/result/<token>`; the token is minted at submit, at least 128 random bits, and only its digest is stored; a JSON client's answer carries the page's path as `resultUrl`. The form's own gate (sign-in, shared password, email domains, countries, role expiry) applies first. A wrong token, a token of another form, a deleted or erased submission and a refused visitor get exactly what an unknown form gets (status, content type, cache rule, body). The page is served `private, no-store`, with no tracker, and the per-address request limit covers it under the form's custom `path` too.
- **Within the table's rules.** The result page reads her row outside the records API, so a `scoreColumn`, `pointsColumn`, `releasedColumn` or `feedbackColumn`, and the column any graded question is written to, is refused when the config is read if it is write-only, masked for anyone the form admits, or has a `permissions.read` that does not admit everyone the form admits.
- **Escaped.** Her answers, the feedback sentences and the reviewer's note are written as text.
- **Practice** (`practice: true`): each graded question gets a « Check answer » button that says whether the answer is right and shows the right answer, through the form's gate and the per-address limit. A practice quiz's key is therefore public, so it writes no score column, takes no `release: review` and no `pointsColumn`, which is refused when the config is read.
- **For a reviewer, the questions most missed.** The form's results summary (`results`) may name a graded question when its `audience` is a list of roles; it then shows the share of answers that got it right. Naming one for `all` or `authenticated` is refused, since the shares would give the key away.

**Locked mode** (`quiz.lockdown`, DEC-1477). `fullscreen: true` draws a « Start the quiz » button that asks the browser for the full screen, and counts each time the respondent leaves the full screen or the tab, saying so on the page (« You left the quiz 1 time ») and offering « Return to full screen »; the count is sent with the answers as `$quizLeft` and written into `leftColumn`. It is the browser's count and flags; it cannot prevent anything, which the manual says. A count that is not a whole number from 0 to 1000 is stored as empty. `secureAssessment: true` draws an « Open in Take a Test » link, `ms-edu-secureassessment:<site address>/forms/<name>#enforceLockdown`, which opens the quiz in the Windows Take a Test app and locks the device until it is closed; the address is built on the configured site address (`BASE_URL`), never on the request's `Host`, and with no configured address the link is not drawn.

**Answer explanations** (`quiz.explanations`, [DEC-1546](../../decisions.md)). A quiz may read the explanation of each right answer from a table of the app: `table` names it, `questionColumn` (a single-line text column) names the graded question a row explains, `textColumn` (a single-line or long text column) holds the explanation, and `keptColumn` (a checkbox column) is the box a reviewer ticks to keep it. A row left unticked is a draft: no respondent sees it, on any road. Her released result page shows « Explanation: » and the kept text under the graded question it explains, as text; a practice quiz's « Check answer » adds it to its answer. Before her submission no address of the form carries an explanation, and on a quiz released after review her page shows none until her row is released. The explanations live in the table, never in the configuration: an automation may draft them with the `ai` step and write them with a `record` step, as any automation writes a row, and a reviewer keeps the ones she approves in the table's grid. When several kept rows name one question, the one changed last is shown. The table is read by the form's own authority outside the records API, so it may not be the form's own table and its three columns may not be write-only or masked. Ticking a row's kept column is the act that publishes its text to the quiz's respondents: the table's own `permissions` decide every other reader, so the table may stay closed to the respondents, its drafts with it. Each quiz reads a table of its own; two quizzes naming one explanations table are refused (« Form '{form}': quiz.explanations.table '{table}' is already read by form '{other}'; give each form a table of its own »). Explanations on a quiz with neither `release` nor `practice` would reach no one and are refused. The page reads one row per graded question, the kept row changed last.

**Words.** Every sentence the respondent reads or is refused with is keyed under `sovrium.form.quiz*`, in English and French, rewordable by the app.

### Configuration

```yaml
tables:
  - id: 7
    name: safety_check
    fields:
      - { id: 1, name: full_name, type: single-line-text, required: true }
      - { id: 2, name: exit_route, type: single-select, options: [stairs, lift, window] }
      - { id: 3, name: extinguishers, type: multi-select, options: [water, foam, co2, sand] }
      - { id: 4, name: assembly_point, type: single-line-text }
      - { id: 5, name: score, type: integer }
      - { id: 6, name: released, type: checkbox }
      - { id: 7, name: trainer_note, type: long-text }
      - { id: 8, name: times_left, type: integer }
  - id: 8
    name: quiz_explanations
    fields:
      - { id: 1, name: question, type: single-line-text, required: true }
      - { id: 2, name: explanation, type: long-text }
      - { id: 3, name: kept, type: checkbox }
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
        - name: exit_route
          correct: stairs
          points: 2
          feedback: { incorrect: Lifts stop during a fire alarm. }
        - { name: extinguishers, correct: [co2, sand], points: 3 }
        - { name: assembly_point, correct: [car park, the car park], points: 1 }
      scoreColumn: score
      release:
        {
          when: review,
          releasedColumn: released,
          feedbackColumn: trainer_note,
          correctAnswers: true,
        }
      lockdown: { fullscreen: true, leftColumn: times_left, secureAssessment: true }
      explanations:
        {
          table: quiz_explanations,
          questionColumn: question,
          textColumn: explanation,
          keptColumn: kept,
        }
    endings:
      - when: { field: $score, operator: gte, value: 5 }
        onSuccess: { message: 'Passed: {{$score}} out of {{$maxScore}}.' }
    onSuccess:
      { message: 'Not yet: {{$score}} out of {{$maxScore}}. Read the guide and try again.' }
```

An automation drafts each explanation with the AI when the trainer adds a row naming a question; the trainer reads it in the table's grid and ticks `kept` to show it:

```yaml
automations:
  - name: draft-explanation
    trigger: { type: record, table: quiz_explanations, events: [create] }
    actions:
      - name: draft
        type: ai
        operator: generate
        props:
          connection: trainer-ai
          prompt: Explain the right answer to the fire safety question {{trigger.data.record.question}} in one sentence.
      - name: write
        type: record
        operator: update
        props:
          table: quiz_explanations
          filter:
            { conditions: [{ field: id, operator: equals, value: '{{trigger.data.record.id}}' }] }
          data: { explanation: '{{steps.draft.text}}' }
```

An outcome quiz sorts the respondent instead of grading her:

```yaml
forms:
  - id: 13
    name: studio-style
    title: Which studio class suits you?
    submitTo: { table: style_answers }
    fields:
      - { kind: table-field, column: weekend }
      - { kind: table-field, column: pace }
    quiz:
      questions:
        - { name: weekend, outcomes: { hiking: active, reading: calm } }
        - { name: pace, outcomes: { fast: active, slow: calm } }
      outcomes:
        - { name: calm, label: The steady hand }
        - { name: active, label: The first responder }
      outcomeColumn: profile
```

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                                                                                                                                                                         | Status |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-QUIZ-001           | A respondent answers a quiz in a browser and its `scoreColumn` holds the sum of the points of her right answers: a single choice equal to `correct`, a multiple choice equal to the whole listed set, a short text equal to an accepted answer without surrounding spaces or letter case, a number equal to the number            | ✅     |
| APP-FORMS-QUIZ-002           | Each `pointsColumn` holds the points its question earned, and a score or points value the client sends is ignored: the stored score is the one the server computed                                                                                                                                                                | ✅     |
| APP-FORMS-QUIZ-003           | An ending whose `when` tests `$score` is shown to a respondent who reached it and its message prints `{{$score}}` and `{{$maxScore}}`; a respondent under it gets the form's `onSuccess`                                                                                                                                          | ✅     |
| APP-FORMS-QUIZ-004           | An outcome quiz writes the outcome with the most points into `outcomeColumn`, the first listed on a tie, and the ending testing `$outcome` prints the outcome's label                                                                                                                                                             | ✅     |
| APP-FORMS-QUIZ-005           | No address of a quiz that is not a practice quiz carries an accepted answer, a feedback sentence or a points value before submission: its page, `?embed=true`, a page placing it with `formRef` and its first step fragment                                                                                                       | ✅     |
| APP-FORMS-QUIZ-006           | A JSON client's submission is graded like the page's, and an edit through the edit link grades again and rewrites the score; a draft saved halfway writes no score                                                                                                                                                                | ✅     |
| APP-FORMS-QUIZ-007           | A quiz naming an unknown question, a question twice, a rating, file or matrix question, a `correct` its question does not offer, both `correct` and `outcomes`, an undeclared outcome, or a `scoreColumn` that is not a number column of the table is refused when the config is read, naming the form and the question or column | ✅     |
| APP-FORMS-QUIZ-008           | An ending or a message naming `$score` or `$outcome` on a form without `quiz` is refused when the config is read, naming the form                                                                                                                                                                                                 | ✅     |
| APP-FORMS-QUIZ-009           | With `release.when: submit`, the confirmation says « Your score: 5 out of 6 » and « See your answers » opens her result page listing each question, her answer, whether it was right, its points, its feedback sentence and, with `correctAnswers`, the right answer of each one she missed                                       | ✅     |
| APP-FORMS-QUIZ-010           | With `release.when: review`, her result page says her result awaits review until a reviewer ticks her row's `releasedColumn`; then it shows the score the reviewer set on the row and the note written in `feedbackColumn`                                                                                                        | ✅     |
| APP-FORMS-QUIZ-011           | A reviewer grades by question by editing one `pointsColumn` of a row, and the result page shows that question's points as edited                                                                                                                                                                                                  | ✅     |
| APP-FORMS-QUIZ-012           | A wrong result token, a token of another form, an erased submission's token and a visitor the form's password refuses get exactly what an unknown form returns (status, content type, cache rule, body); an admitted reader is served `private, no-store`, and the per-address limit answers 429 under the form's `path` too      | ✅     |
| APP-FORMS-QUIZ-013           | A reviewer's note holding markup and an answer holding markup are shown as text on the result page, and no element of them is created                                                                                                                                                                                             | ✅     |
| APP-FORMS-QUIZ-014           | A `release` or graded question reading a column that is write-only, masked or readable only by a role the form does not require, a `review` release without a checkbox `releasedColumn`, and a `feedbackColumn` that is not a text column are refused when the config is read, naming the form and the column                     | ✅     |
| APP-FORMS-QUIZ-015           | A practice quiz's « Check answer » button, pressed with the keyboard, says whether the answer is right and shows the right answer; a practice quiz with a `scoreColumn`, a `pointsColumn` or a `review` release is refused when the config is read                                                                                | ✅     |
| APP-FORMS-QUIZ-016           | A results summary for a list of roles shows the share of right answers of a graded question; the same summary for `all` is refused when the config is read, naming the form and the question                                                                                                                                      | ✅     |
| APP-FORMS-QUIZ-017           | In French, the confirmation says « Votre score : 5 sur 6 », the result page and its refusals are worded in French, and an app's `sovrium.form.quizScore` rewording replaces the English sentence                                                                                                                                  | ✅     |
| APP-FORMS-QUIZ-018           | With `lockdown.fullscreen`, « Start the quiz » asks for the full screen, leaving the tab twice says « You left the quiz 2 times », and `leftColumn` holds 2; a count sent that is not a whole number from 0 to 1000 is stored empty                                                                                               | ✅     |
| APP-FORMS-QUIZ-019           | With `lockdown.secureAssessment` and `BASE_URL` set, « Open in Take a Test » links to `ms-edu-secureassessment:` followed by the form's address on `BASE_URL` and `#enforceLockdown`, whatever `Host` the request names; without `BASE_URL` no link is drawn                                                                      | ✅     |
| APP-FORMS-QUIZ-020           | `leftColumn` without `fullscreen`, or naming a column that is not a number column, is refused when the config is read, naming the form and the column                                                                                                                                                                             | ✅     |
| APP-FORMS-QUIZ-021           | On a quiz taking one answer per account and released after review, her result page waits for the review, then shows her score once a reviewer ticks her row                                                                                                                                                                       | ✅     |
| APP-FORMS-QUIZ-022           | On a quiz with a submission cap, the stored submission keeps her score and its maximum, and an edit through the edit link writes the new score into `scoreColumn`                                                                                                                                                                 | ✅     |
| APP-FORMS-QUIZ-023           | `editAfterSubmit` beside `quiz.release`, either `when`, or beside `practice` is refused when the config is read, naming the form; a quiz with neither boots beside `editAfterSubmit`                                                                                                                                              | ✅     |
| APP-FORMS-QUIZ-024           | A question bound or mapped through `submitTo.mapping` to `scoreColumn`, a `pointsColumn`, `releasedColumn`, `feedbackColumn`, `outcomeColumn` or `leftColumn`, and an `outcomeColumn` on a quiz without `outcomes`, are refused when the config is read, naming the form and the column                                           | ✅     |
| APP-FORMS-QUIZ-025           | With `lockdown.fullscreen` and scripts running, no question of the quiz is shown until « Start the quiz » is pressed; without scripts every question is shown at once                                                                                                                                                             | ✅     |
| APP-FORMS-QUIZ-026           | Beside `release.when: review`, a success or ending message printing `{{$score}}`, `{{$maxScore}}` or `{{$outcome}}` and an ending testing `$score` or `$outcome` are refused when the config is read; on a form without `quiz`, a `$t:` message whose translation prints a quiz token is refused as the literal message is        | ✅     |
| APP-FORMS-QUIZ-027           | A success message given as a `$t:` translation key prints the respondent's score and its maximum where its text holds `{{$score}}` and `{{$maxScore}}`                                                                                                                                                                            | ✅     |
| APP-FORMS-QUIZ-028           | `quiz.release` on a form whose `submitTo.storeSubmission` is `false` is refused when the config is read, naming the form                                                                                                                                                                                                          | ✅     |
| APP-FORMS-QUIZ-029           | In an app without `auth`, reading a result page is counted by the per-address request limit, and the reading past the limit answers 429                                                                                                                                                                                           | ✅     |
| APP-FORMS-QUIZ-030           | A short-text answer typed with a decomposed accent is right against an accepted answer written with the composed accent, compared in one Unicode form after trimming and case folding                                                                                                                                             | ✅     |
| APP-FORMS-QUIZ-031           | An outcome quiz in which no answer counts towards an outcome has no outcome: `outcomeColumn` stays empty and an ending testing `$outcome` is not chosen                                                                                                                                                                           | ✅     |
| APP-FORMS-QUIZ-032           | Beside `editAfterSubmit`, a success or ending message printing `{{$score}}`, `{{$maxScore}}` or `{{$outcome}}`, literally or in any language of a `$t:` key, and an ending testing `$score` or `$outcome`, are refused when the config is read, naming the form and the edit link                                                 | ✅     |
| APP-FORMS-QUIZ-033           | With `lockdown.fullscreen` and no scripts, neither « Start the quiz » nor « Return to full screen » is shown, every question is shown and the quiz can be sent                                                                                                                                                                    | ✅     |
| APP-FORMS-QUIZ-034           | With `lockdown.fullscreen` and scripts running, the send button is hidden with the questions until « Start the quiz » is pressed, then shown                                                                                                                                                                                      | ✅     |
| APP-FORMS-QUIZ-035           | `quiz.lockdown` with `fullscreen` or `secureAssessment` on a `multi-step` or `one-question` form is refused when the config is read, naming the form and the layout                                                                                                                                                               | ✅     |
| APP-FORMS-QUIZ-036           | With `quiz.explanations`, her released result page shows under a graded question « Explanation: » and the text a reviewer kept for it, as written, and nothing for a question whose row is a draft or missing; a draft's text is nowhere on the page                                                                              | ✅     |
| APP-FORMS-QUIZ-037           | An automation on the explanations table whose `ai` step drafts a new row's text and whose `record` step writes it leaves the row unkept, so her result page does not show the draft until a reviewer ticks the row, then shows it as written                                                                                      | ✅     |
| APP-FORMS-QUIZ-038           | A practice quiz's check answers the explanation a reviewer kept for the question, in its JSON answer and on the page, and never a draft                                                                                                                                                                                           | ✅     |
| APP-FORMS-QUIZ-039           | No address of the quiz carries a kept explanation before her submission (its page, its `path`, `?embed=true`, a page placing it with `formRef`), and on a quiz released after review her result page shows none until her row is released                                                                                         | ✅     |
| APP-FORMS-QUIZ-040           | A kept explanation holding markup is shown as text on her result page, and no element of it is created or run                                                                                                                                                                                                                     | ✅     |
| APP-FORMS-QUIZ-041           | Explanations naming a missing table, the form's own table, a missing column or one of the wrong type, or a write-only column, and explanations on a quiz with neither `release` nor `practice`, are refused when the config is read, naming the form and the table or column                                                      | ✅     |
| APP-FORMS-QUIZ-042           | Ticking a row's kept column publishes its text to the quiz's respondents, so explanations kept in a table only the trainer may read are shown on her released result page while the table's drafts stay closed to her                                                                                                             | ✅     |
| APP-FORMS-QUIZ-043           | Two quizzes reading their explanations from one table are refused when the config is read, naming both forms and the table, and two quizzes each with a table of its own boot                                                                                                                                                     | ✅     |
| APP-FORMS-QUIZ-044           | A success page whose message prints the grade, written as a translation key or as plain text, shows her score and its maximum on the screen, with scripts and without                                                                                                                                                             | ✅     |
| APP-FORMS-QUIZ-045           | A one-question quiz prints her grade on its success page                                                                                                                                                                                                                                                                          | ✅     |
| APP-FORMS-QUIZ-046           | A multi-step quiz prints her grade on its success page                                                                                                                                                                                                                                                                            | ✅     |
| APP-FORMS-QUIZ-047           | A quiz placed in a page prints her grade on its success page                                                                                                                                                                                                                                                                      | ✅     |
| APP-FORMS-QUIZ-048           | The last screen of a one-question form sends with the label the form declares, never the default Submit                                                                                                                                                                                                                           | ✅     |
| APP-FORMS-QUIZZES-REGRESSION | A fire-safety check grades its answers, ends by score, releases each result after review and counts each time the screen was left                                                                                                                                                                                                 | ✅     |

**Unit contracts** (no E2E road reaches them):

- grading a submission of 200 graded questions, each a multiple choice of 50 options or a short text of 1,000 characters with 20 accepted answers, takes under 10 milliseconds and allocates nothing proportional to other submissions;
- every sentence a quiz shows or refuses with is a `sovrium.form.quiz*` key with English and French, and the walking unit test of the form keys covers them;
- the forms route-list unit test classifies the result page, the check endpoint and their `path` variants as served through `servedFormOf`.
- the « Open in Take a Test » address is built on the declared `BASE_URL`, through the same check of a printable address the QR code's address passes, never from the request's `Host` or the address the server is bound to; with no `BASE_URL` no link is drawn (unit test on the link builder);
- folding a short text for comparison applies Unicode NFC after trimming and the runtime's locale-free lower-casing, so a Turkish dotted capital I folds as any other I;
- an outcome quiz whose answers count no point towards any outcome grades with no outcome (unit test on the grader).
- the explanations are read in one query that selects only the kept rows naming a graded question and keeps one row per question (the latest `updated_at`, then the highest id), so it returns at most as many rows as the quiz grades questions, however many rows the table holds (unit test on the explanations reader);
- a practice check's status line joins the check's sentence and « Explanation: {text} » with a single space (unit test on the runtime fragment).

### Implementation References

- **Schema**: `src/domain/models/app/forms/quiz.ts`
- **Load-time rules**: a `form-quiz-validation.ts` beside `quiz.ts` (gradable question types, offered values, columns and their types, table rules, practice exclusions, `$score` names in endings and messages); `form-endings-validation.ts` and `form-answer-recall-validation.ts` learn `$score`, `$maxScore`, `$outcome`
- **Grading**: a pure `form-quiz-service.ts` beside `quiz.ts`, called by the submission and edit acceptance after every other rule
- **Result page and check endpoint**: `src/presentation/api/forms/`, served through `servedFormOf` and the per-address limit; the result token minted beside the edit token (`submission-link-tokens.ts`), its digest stored on the ledger row
- **Migrations**: the ledger's result-token digest column, on PostgreSQL and SQLite
- **Words**: `interpreter-ui-strings-form-quiz.ts`
- **Explanations**: read by the result page's and the check's use-cases (`read-quiz-result.ts`, `quiz-check-handler.ts`) with the form's own authority; load rules in `form-quiz-validation.ts`
- **E2E spec**: `specs/forms/quizzes.spec.ts`
- **Related**: [onsuccess-and-onerror.md](./onsuccess-and-onerror.md) (endings), [analytics-and-responses.md](./analytics-and-responses.md) (results summary), [edit-after-submit.md](./edit-after-submit.md)
