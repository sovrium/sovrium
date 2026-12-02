/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

const columnName = (description: string) =>
  Schema.String.annotate({ description }).pipe(Schema.check(Schema.isMinLength(1)))

/**
 * What the respondent is told after answering one quiz question: a sentence
 * when her answer is right and another when it is wrong. Written as text.
 */
export const FormQuizFeedbackSchema = Schema.Struct({
  correct: Schema.optional(
    Schema.String.annotate({
      description:
        'Shown beside the question when the answer is right. Markdown, as a description.',
    }).pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(2000)))
  ),
  incorrect: Schema.optional(
    Schema.String.annotate({
      description:
        'Shown beside the question when the answer is wrong or missing. Markdown, as a description.',
    }).pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(2000)))
  ),
}).annotate({
  identifier: 'FormQuizFeedback',
  title: 'Form Quiz Feedback',
  description: 'The sentences shown beside one question once the answers are released.',
})

/** @public */
export type FormQuizFeedback = Schema.Schema.Type<typeof FormQuizFeedbackSchema>

/**
 * One question the quiz grades or sorts into an outcome: its right answer and
 * the points it is worth, or the outcome each of its options counts towards.
 */
export const FormQuizQuestionSchema = Schema.Struct({
  name: Schema.String.annotate({
    description:
      'The question graded: a field name of this form. A choice, a multiple choice, a short text or a number question.',
    examples: ['capital_of_portugal'],
  }).pipe(Schema.check(Schema.isMinLength(1))),
  correct: Schema.optional(
    Schema.Union([Schema.String, Schema.Finite, Schema.Array(Schema.String)]).annotate({
      description:
        'The right answer. A choice question names the option value; a multiple choice lists every option value of the right set, all of which, and nothing else, must be chosen; a short text lists one or more accepted answers, compared without surrounding spaces and letter case; a number question gives the number.',
      examples: ['lisbon', ['2', '3', '5']],
    })
  ),
  points: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        description:
          'The points a right answer is worth, from 0 to 1000. A wrong or missing answer is worth 0.',
        defaultNote: '1',
      }),
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(0),
        Schema.isLessThanOrEqualTo(1000)
      )
    )
  ),
  outcomes: Schema.optional(
    Schema.Record(Schema.String, Schema.String).annotate({
      description:
        'For an outcome quiz: each option value of this question and the outcome name it counts one point towards. Options left out count towards none.',
      examples: [{ yoga: 'calm', running: 'active' }],
    })
  ),
  pointsColumn: Schema.optional(
    columnName(
      "A number column of the form's table receiving the points this answer earned, so a reviewer can grade the question down the table's grid. Written by the server; a value the browser sends for it is ignored."
    )
  ),
  feedback: Schema.optional(FormQuizFeedbackSchema),
}).annotate({
  identifier: 'FormQuizQuestion',
  title: 'Form Quiz Question',
  description:
    'One question of a quiz: its right answer and points, or the outcome each option counts towards.',
})

/** @public */
export type FormQuizQuestion = Schema.Schema.Type<typeof FormQuizQuestionSchema>

/** One outcome an outcome quiz can end on. */
export const FormQuizOutcomeSchema = Schema.Struct({
  name: Schema.String.annotate({
    description: 'The outcome name the questions count towards, and `$outcome` holds.',
  }).pipe(Schema.check(Schema.isPattern(/^[a-z][a-z0-9_-]{0,62}$/))),
  label: Schema.optional(
    Schema.String.annotate({ description: 'The outcome as shown to the respondent.' }).pipe(
      Schema.check(Schema.isMinLength(1), Schema.isMaxLength(200))
    )
  ),
}).annotate({
  identifier: 'FormQuizOutcome',
  title: 'Form Quiz Outcome',
  description: 'One outcome of an outcome quiz.',
})

/** @public */
export type FormQuizOutcome = Schema.Schema.Type<typeof FormQuizOutcomeSchema>

/**
 * When the respondent may see her score, the right answers and the feedback:
 * on the confirmation as soon as she submits, or on her own result page once a
 * reviewer ticks the release column.
 */
export const FormQuizReleaseSchema = Schema.Struct({
  when: Schema.Literals(['submit', 'review']).annotate({
    description:
      '`submit` shows the result on the confirmation and on her result page at once; `review` shows her result page only once the `releasedColumn` of her row is ticked.',
  }),
  correctAnswers: Schema.optional(
    Schema.Boolean.annotate({
      description: 'Also shows the right answer of each question she missed.',
      defaultNote: 'false',
    })
  ),
  releasedColumn: Schema.optional(
    columnName(
      "A checkbox column of the form's table a reviewer ticks to release one respondent's result. Required with `when: review`."
    )
  ),
  feedbackColumn: Schema.optional(
    columnName(
      "A text column of the form's table whose content, written by a reviewer, is shown to that respondent on her result page."
    )
  ),
}).annotate({
  identifier: 'FormQuizRelease',
  title: 'Form Quiz Release',
  description:
    'Shows each respondent her own score, and optionally the right answers, the per-question feedback and a reviewer’s note, on a private result page linked from her confirmation.',
})

/** @public */
export type FormQuizRelease = Schema.Schema.Type<typeof FormQuizReleaseSchema>

/**
 * A locked mode: the quiz asks for the full screen, counts each time the
 * respondent leaves it or the tab, and can be opened in the Windows
 * secure-assessment app, which locks the device.
 */
export const FormQuizLockdownSchema = Schema.Struct({
  fullscreen: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'Asks for the full screen when the respondent starts, and counts each time she leaves the full screen or the tab. It flags; it cannot prevent.',
      defaultNote: 'false',
    })
  ),
  leftColumn: Schema.optional(
    columnName(
      "A number column of the form's table receiving how many times the respondent left the quiz, as her browser counted it."
    )
  ),
  secureAssessment: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'Offers a link that opens the quiz in the Windows Take a Test app, which locks the device until the quiz is closed. The link is built on the configured site address.',
      defaultNote: 'false',
    })
  ),
}).annotate({
  identifier: 'FormQuizLockdown',
  title: 'Form Quiz Lockdown',
  description:
    'A locked mode for a quiz: full screen with leaving counted, and a secure-assessment launch link.',
})

/** @public */
export type FormQuizLockdown = Schema.Schema.Type<typeof FormQuizLockdownSchema>

/**
 * Where a quiz's answer explanations are kept: a table of the app holding one
 * row per explained question, its text and a box a reviewer ticks to keep it.
 * An AI step may fill the text; a row left unticked is a draft no respondent
 * sees. The explanations live in the table, never in the configuration.
 */
export const FormQuizExplanationsSchema = Schema.Struct({
  table: Schema.String.annotate({
    description:
      "The table of the app holding the explanations, one row per explained question. Never the form's own `submitTo.table`.",
    examples: ['quiz_explanations'],
  }).pipe(Schema.check(Schema.isMinLength(1))),
  questionColumn: columnName(
    'A single-line text column of that table naming the graded question a row explains, as `quiz.questions[].name` names it.'
  ),
  textColumn: columnName(
    'A single-line or long text column of that table holding the explanation, shown to the respondent as text.'
  ),
  keptColumn: columnName(
    'A checkbox column of that table a reviewer ticks to keep the explanation. A row left unticked is a draft: no respondent sees it.'
  ),
}).annotate({
  identifier: 'FormQuizExplanations',
  title: 'Form Quiz Explanations',
  description:
    'Explanations of the right answers, read from a table: shown under each graded question on the released result page and in a practice quiz’s check, only once a reviewer keeps them. An automation may draft them with an AI step.',
})

/** @public */
export type FormQuizExplanations = Schema.Schema.Type<typeof FormQuizExplanationsSchema>

/**
 * A form graded as a quiz: an answer key and points per question, a score the
 * server computes from the stored answers, endings chosen by `$score` or
 * `$outcome`, and optionally a released result and a locked mode.
 */
export const FormQuizSchema = Schema.Struct({
  questions: Schema.Array(FormQuizQuestionSchema)
    .annotate({
      description:
        'The questions graded or sorted, from 1 to 200. Each names a field of the form once, with `correct` or with `outcomes`.',
    })
    .pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(200))),
  outcomes: Schema.optional(
    Schema.Array(FormQuizOutcomeSchema)
      .annotate({
        description:
          'The outcomes of an outcome quiz, from 2 to 20. The outcome with the most points is `$outcome`; a tie goes to the one listed first.',
      })
      .pipe(Schema.check(Schema.isMinLength(2), Schema.isMaxLength(20)))
  ),
  scoreColumn: Schema.optional(
    columnName(
      "A number column of the form's table receiving the total score. Written by the server; a value the browser sends for it is ignored."
    )
  ),
  outcomeColumn: Schema.optional(
    columnName("A text column of the form's table receiving the outcome's name.")
  ),
  release: Schema.optional(FormQuizReleaseSchema),
  practice: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'A practice quiz: each question can be checked before submitting, and the check shows whether the answer is right and the right answer. The answer key is therefore public; a practice quiz writes no score column.',
      defaultNote: 'false',
    })
  ),
  lockdown: Schema.optional(FormQuizLockdownSchema),
  explanations: Schema.optional(FormQuizExplanationsSchema),
}).annotate({
  identifier: 'FormQuiz',
  title: 'Form Quiz',
  description:
    'Grades the form as a quiz: points per right answer or an outcome per option, a score computed by the server from the stored answers, and endings chosen by `$score` or `$outcome`. The answer key never reaches the browser before submission, except on a practice quiz.',
})

/** @public */
export type FormQuiz = Schema.Schema.Type<typeof FormQuizSchema>
