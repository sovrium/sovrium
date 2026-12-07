/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable react-refresh/only-export-components -- SSR-only quiz controls
   co-located with the helper wording them; never part of client-side HMR. */

import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { renderEnv } from '@/presentation/render/page/render-env'
import { questionWidthAttribute, type SharedRowWidth } from './form-question-width'
import { secureAssessmentHref } from './form-secure-assessment-link'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { ReactNode } from 'react'

/**
 * A quiz's controls on its page, none of which carries any part of the key:
 *
 * - a practice quiz's « Check answer » (`quiz.practice`): each graded question
 *   drawn as a group named by its label, with a button that asks the server
 *   whether the answer is right and a polite status saying so;
 * - a locked quiz (`quiz.lockdown`): « Start the quiz », which asks for the
 *   full screen and, with scripts running, shows the questions and the send
 *   button it hid until then (without scripts they are shown at once: the
 *   page draws them, the runtime hides them; either way they are in the page,
 *   so hiding deters and does not protect), « Return to full screen » once she
 *   left it — both buttons drawn hidden, shown only by the runtime, since
 *   without scripts they would do nothing —, the count of
 *   times she left in a polite status, and « Open in Take a Test », a link
 *   opening the quiz in the Windows secure-assessment app, built on the
 *   configured site address (`BASE_URL`), never on a request's `Host`, and
 *   not drawn without one.
 *
 * Every button and the link are keyboard operated, at least 24 pixels high.
 */

/** A practice quiz's questions and the button's word. */
interface QuizPracticeView {
  readonly names: readonly string[]
  readonly check: string
  /** How a kept explanation is said after the check (`{text}`), when the quiz keeps any. */
  readonly explanation?: string
}

/** A locked quiz's words, and its Take a Test address when one can be built. */
interface QuizLockdownView {
  readonly start: string
  readonly back: string
  readonly leftOne: string
  readonly leftMany: string
  readonly secureAssessment?: { readonly href: string; readonly label: string }
  /** With the full screen, the questions are hidden until « Start the quiz » when scripts run. */
  readonly gatesQuestions?: true
}

/** What a quiz draws on its form. */
export interface QuizControlsView {
  readonly practice?: QuizPracticeView
  readonly lockdown?: QuizLockdownView
}

type Word = (key: string) => string

const practiceOf = (form: Readonly<Form>, word: Word): QuizPracticeView | undefined =>
  form.quiz?.practice === true
    ? {
        names: form.quiz.questions
          .filter((question) => question.correct !== undefined)
          .map((question) => question.name),
        check: word('form.quizCheck'),
        ...(form.quiz.explanations === undefined
          ? {}
          : { explanation: word('form.quizExplanation') }),
      }
    : undefined

/** The Take a Test link: the form's address on the configured `BASE_URL`, or none. */
const secureAssessmentOf = (form: Readonly<Form>, word: Word) => {
  const href = secureAssessmentHref(renderEnv(), form)
  if (href === undefined || form.quiz?.lockdown?.secureAssessment !== true) return {}
  return { secureAssessment: { href, label: word('form.quizSecureAssessment') } }
}

const lockdownOf = (form: Readonly<Form>, word: Word): QuizLockdownView | undefined => {
  const lockdown = form.quiz?.lockdown
  if (lockdown?.fullscreen !== true && lockdown?.secureAssessment !== true) return undefined
  return {
    start: word('form.quizStart'),
    back: word('form.quizReturn'),
    leftOne: word('form.quizLeftCountOne'),
    leftMany: word('form.quizLeftCount'),
    ...secureAssessmentOf(form, word),
    ...(lockdown.fullscreen === true ? { gatesQuestions: true as const } : {}),
  }
}

/** The quiz controls of a form, worded; nothing for a form that is not a quiz. */
export const quizControlsOf = (
  form: Readonly<Form>,
  lang: string,
  languages: App['languages']
): { readonly quizControls?: QuizControlsView } => {
  if (form.quiz === undefined) return {}
  const word: Word = (key) => resolveInterpreterString(key, lang, languages)
  const practice = practiceOf(form, word)
  const lockdown = lockdownOf(form, word)
  return practice === undefined && lockdown === undefined
    ? {}
    : {
        quizControls: {
          ...(practice === undefined ? {} : { practice }),
          ...(lockdown === undefined ? {} : { lockdown }),
        },
      }
}

const BUTTON = 'mt-2 min-h-6 rounded-md border px-3 text-sm'

/**
 * One practice question: its field, a « Check answer » button and the status
 * the answer is said in.
 *
 * @cssPart form:quiz
 */
export function QuizPracticeGroup(props: {
  readonly name: string
  readonly label: string
  readonly check: string
  /** How a kept explanation is said after the check (`{text}`), when the quiz keeps any. */
  readonly explanation?: string | undefined
  /** The share of a row its question takes (`width`): the group takes it in the question's place. */
  readonly width?: SharedRowWidth
  readonly children: ReactNode
}): React.JSX.Element {
  return (
    <div
      role="group"
      aria-label={props.label}
      data-quiz-practice={props.name}
      {...questionWidthAttribute(props)}
    >
      {props.children}
      <button
        type="button"
        className={BUTTON}
        data-quiz-check={props.name}
      >
        {props.check}
      </button>
      <p
        role="status"
        data-quiz-check-status={props.name}
        data-quiz-explanation={props.explanation}
      />
    </div>
  )
}

/**
 * A locked quiz's start, return and Take a Test controls, and its left count.
 *
 * @cssPart form:quiz
 */
export function QuizLockdown(props: { readonly view: QuizLockdownView }): React.JSX.Element {
  const { view } = props
  return (
    <div
      data-quiz-lockdown=""
      data-left-one={view.leftOne}
      data-left-many={view.leftMany}
    >
      <button
        type="button"
        className={BUTTON}
        data-quiz-start=""
        hidden
      >
        {view.start}
      </button>
      <button
        type="button"
        className={BUTTON}
        data-quiz-return=""
        hidden
      >
        {view.back}
      </button>
      <p
        role="status"
        data-quiz-left=""
      />
      {view.secureAssessment !== undefined && (
        <a
          href={view.secureAssessment.href}
          className="inline-flex min-h-6 items-center underline"
        >
          {view.secureAssessment.label}
        </a>
      )}
    </div>
  )
}
