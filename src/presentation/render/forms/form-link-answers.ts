/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { saveForLaterOffer } from './form-save-for-later-labels'
import type { FormLinkState } from './form-prefill-resolver'
import type { MatrixPrefill, PrefillValue } from './form-resolved-field'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/** A list of texts: a set of choices, a ranking's order, a statement's columns. */
const isTextList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string')

/** A stored matrix answer: each statement's column, or its columns. */
const isMatrixAnswer = (value: unknown): value is MatrixPrefill =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every((entry) => typeof entry === 'string' || isTextList(entry))

/** One row of a repeating group: its answers, by column. */
const isMatrixAnswerOrRow = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A stored answer as an input's starting value; anything else is left out. */
const asPrefillValue = (value: unknown): PrefillValue | undefined => {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value
  }
  if (isTextList(value) || isMatrixAnswer(value)) return value
  // A repeating group's rows: each row's answers.
  if (Array.isArray(value) && value.every(isMatrixAnswerOrRow)) return value
  return undefined
}

/** The starting values, overlaid by the answers a resume or edit link restores. */
export function withLinkAnswers(
  starting: Readonly<Record<string, PrefillValue>> | undefined,
  link: FormLinkState | undefined
): Readonly<Record<string, PrefillValue>> | undefined {
  if (link?.answers === undefined) return starting
  const restored = Object.entries(link.answers).flatMap(([key, value]) => {
    const prefill = asPrefillValue(value)
    return prefill === undefined ? [] : [[key, prefill] as const]
  })
  return { ...starting, ...Object.fromEntries(restored) }
}

/** What a resume or edit link changes on the standalone page it opens. */
export interface FormBodyLink {
  readonly action?: string
  readonly editing?: boolean
  /** A resume link that found nothing: the page says so, never why. */
  readonly unavailable?: boolean
  /** The step (or question) a resumed draft reopens at. */
  readonly step?: string
  /** The earlier submission the page starts from (`?from=`), posted back with the answers. */
  readonly from?: string
}

/** What a private link, and the save-for-later offer, change on a body. */
export function bodyLinkOverrides(
  form: Form,
  where: {
    readonly embed: boolean
    readonly embedded: boolean
    readonly link: FormBodyLink | undefined
    readonly lang: string | undefined
    readonly languages: App['languages']
  }
) {
  const { link } = where
  return {
    // Where it posts, and the language its answers are filed under (an app
    // declaring languages): a translatable field's answer is the page's language.
    // A page started from an earlier submission names it again, so the server reads it back.
    post: {
      action: link?.action,
      lang: where.languages === undefined ? undefined : where.lang,
      from: link?.from,
    },
    offer: {
      ...saveForLaterOffer(form, {
        standalone: !where.embed && !where.embedded,
        editing: link?.editing === true,
        lang: where.lang,
        languages: where.languages,
      }),
      ...(link?.step === undefined ? {} : { resumeStep: link.step }),
    },
  }
}
