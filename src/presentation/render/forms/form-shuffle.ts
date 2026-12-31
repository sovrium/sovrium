/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  shuffled,
  shuffleWithinSections,
  type RandomUnit,
} from '@/domain/models/app/forms/form-shuffle-service'
import type { ResolvedFormField } from './form-resolved-field'
import type { Form } from '@/domain/models/app/forms'

/** A number in `[0, 1)` from the platform's cryptographic source, drawn at each render. */
const drawUnit: RandomUnit = () => (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) / 2 ** 32

/**
 * A field that is not a question the respondent meets in order: a hidden
 * field, a calculation, or one the form names in `keepInPlace`.
 */
const keepsPlaceIn =
  (keepInPlace: ReadonlyArray<string>) =>
  (field: ResolvedFormField): boolean =>
    field.hidden || field.readOnly === true || keepInPlace.includes(field.name)

/**
 * The resolved fields in the order this visit draws (`display.shuffle`): the
 * questions shuffled within their section (and their step) when `questions` is set, and the
 * options of every field named in `options` shuffled. Without a `shuffle` the
 * fields are returned as written. Answers are stored by name and by value, so
 * the order drawn never reaches the submission.
 */
export function applyFormShuffle(
  fields: ReadonlyArray<ResolvedFormField>,
  shuffle: NonNullable<Form['display']>['shuffle'],
  random: RandomUnit = drawUnit,
  steps: Form['steps'] = undefined
): ReadonlyArray<ResolvedFormField> {
  if (shuffle === undefined) return fields
  const ordered =
    shuffle.questions === true
      ? shuffleWithinSections(
          fields,
          {
            isSection: (field) => field.inputElement === 'section',
            keepsPlace: keepsPlaceIn(shuffle.keepInPlace ?? []),
            // On a form in steps a question moves only among the places of its own step.
            groupOf: (field) => steps?.find((step) => step.fields.includes(field.name))?.id ?? '',
          },
          random
        )
      : fields
  const shuffledOptions = shuffle.options ?? []
  if (shuffledOptions.length === 0) return ordered
  return ordered.map((field) =>
    field.options !== undefined && shuffledOptions.includes(field.name)
      ? { ...field, options: shuffled(field.options, random) }
      : field
  )
}
