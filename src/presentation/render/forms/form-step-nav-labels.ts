/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import type { OneQuestionLabels } from './form-one-question-screens'
import type { FormProgress } from '@/domain/models/app/forms/display'
import type { Languages } from '@/domain/models/app/languages'

/** The words of a multi-step form's navigation, in the page language. */
export interface StepNavLabels {
  readonly previous: string
  readonly next: string
  /**
   * `Step {current} of {total}`, or `{percent}% done` for a form counting in
   * percent, filled here for the step served and by the runtime after.
   */
  readonly stepOf: string
  /** The progress line's accessible name. */
  readonly stepProgress: string
  /** A progress bar under the line (`display.progress.bar`). */
  readonly bar?: true
  /** The words of the box asking for a copy of the answers (`answerCopy`), drawn on the last step. */
  readonly answerCopy?: string
}

/** The progress line's words: the count, or the share of the path passed in percent. */
const progressWords = (
  lang: string | undefined,
  languages: Languages | undefined,
  progress: FormProgress | undefined,
  countKey: string
): string =>
  resolveInterpreterString(
    progress?.format === 'percent' ? 'form.percentDone' : countKey,
    lang,
    languages
  )

/** The step navigation's words for `lang`, renamed by the app's own translations. */
export const resolveStepNavLabels = (
  lang: string | undefined,
  languages: Languages | undefined,
  progress?: FormProgress
): StepNavLabels => ({
  previous: resolveInterpreterString('form.previous', lang, languages),
  next: resolveInterpreterString('form.next', lang, languages),
  stepOf: progressWords(lang, languages, progress, 'form.stepOf'),
  stepProgress: resolveInterpreterString('form.stepProgress', lang, languages),
  ...(progress?.bar === true ? { bar: true as const } : {}),
})

/** A one-question form's words for `lang`: Previous, and the progress bar's name and value. */
export const resolveOneQuestionLabels = (
  lang: string | undefined,
  languages: Languages | undefined,
  progress?: FormProgress
): OneQuestionLabels => ({
  previous: resolveInterpreterString('form.previous', lang, languages),
  progress: resolveInterpreterString('form.progress', lang, languages),
  questionOf: progressWords(lang, languages, progress, 'form.questionOf'),
})

/** The English words of the one-question chrome, when a caller resolves none. */
export const ENGLISH_ONE_QUESTION_LABELS: OneQuestionLabels = {
  previous: 'Previous',
  progress: 'Progress',
  questionOf: 'Question {current} of {total}',
}

/**
 * A form body's progress words: a stepped form's navigation, else a
 * one-question form's chrome, each counting as `display.progress` says and
 * carrying the words of the copy box when the form offers one.
 */
export const progressLabelsOf = (
  form: Readonly<{
    readonly steps?: unknown
    readonly display?: { readonly progress?: FormProgress }
    readonly answerCopy?: unknown
  }>,
  lang: string | undefined,
  languages: Languages | undefined
): { readonly stepNav: StepNavLabels } | { readonly oneQuestionLabels: OneQuestionLabels } => {
  const progress = form.display?.progress
  const copy =
    form.answerCopy !== true
      ? {}
      : { answerCopy: resolveInterpreterString('form.answerCopyOffer', lang, languages) }
  return form.steps !== undefined
    ? { stepNav: { ...resolveStepNavLabels(lang, languages, progress), ...copy } }
    : { oneQuestionLabels: { ...resolveOneQuestionLabels(lang, languages, progress), ...copy } }
}
