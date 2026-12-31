/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The values of a run a control names, and those values taken out of the run's
 * output: what the answer to a page press carries beside the run itself.
 *
 * A control names a value as the page reads it (`substituteResponse`,
 * `islands/runtime/fetch-action-substitution.ts`): `$response.output.<path>`,
 * alone or inside a longer text, each segment of letters, digits and `_`, a
 * list position (`items.0.name`) or a list's `length` included. What the page
 * would write for it is text, a number or a boolean; a path that ends on
 * anything else (an object, a list, nothing at all) reads as an empty string
 * there, so it takes nothing out of the output here. `$response.output` alone is such
 * a path: a run's output is always an object.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { resolveTranslationPattern } from '@/domain/models/app/languages/translation-resolver'
import type { Languages } from '@/domain/models/app/languages'

/** A value of a run's output, as the keys leading to it. */
export type OutputPath = readonly string[]

/** A reference to the output of the run, wherever it stands in a text, as the page reads it. */
const OUTPUT_REFERENCE = /\$response\.output\.(\w+(?:\.\w+)*)/g

/** `text` as each language of the app reads it: a `$t:` key translated, any other text as it is. */
const readingsOf = (text: string, languages: Languages | undefined): readonly string[] =>
  text.startsWith('$t:') && languages?.translations !== undefined
    ? Object.keys(languages.translations).map((lang) =>
        resolveTranslationPattern(text, lang, languages)
      )
    : [text]

/** Every value of the run's output that `value`, a text or anything holding texts, names. */
export const outputPathsNamedIn = (
  value: unknown,
  languages: Languages | undefined
): readonly OutputPath[] => {
  if (typeof value === 'string') {
    return readingsOf(value, languages).flatMap((text) =>
      [...text.matchAll(OUTPUT_REFERENCE)].map(([, path = '']) => path.split('.'))
    )
  }
  if (value === null || typeof value !== 'object') return []
  return Object.values(value).flatMap((held) => outputPathsNamedIn(held, languages))
}

/** `value` as the answer spells it: a date is sent as its text. */
const asSent = (value: unknown): unknown => (value instanceof Date ? value.toJSON() : value)

const valueAt = (output: unknown, path: OutputPath): unknown =>
  path.reduce<unknown>((held, key) => {
    if (typeof held !== 'object' || held === null || !Object.hasOwn(held, key)) return undefined
    return asSent((held as Readonly<Record<string, unknown>>)[key])
  }, output)

/** Whether the page writes `value` where a control names it. */
const isWritten = (value: unknown): boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

/** `tree` with `value` at `path`, beside what it already holds. */
const placedAt = (
  tree: Readonly<Record<string, unknown>>,
  [key = '', ...rest]: OutputPath,
  value: unknown
): Readonly<Record<string, unknown>> => {
  if (rest.length === 0) return { ...tree, [key]: value }
  const held = Object.hasOwn(tree, key) ? tree[key] : undefined
  return { ...tree, [key]: placedAt(isRecord(held) ? held : {}, rest, value) }
}

/**
 * The values of `output` at `paths`, each at the place its path gives it and
 * nothing beside it, or `undefined` when none of them is there. A position of a
 * list is a key like any other (`{ items: { 0: … } }`), which every path reads
 * back as it reads the list.
 */
export const outputValuesAt = (output: unknown, paths: readonly OutputPath[]): unknown => {
  const named = paths
    .map((path) => ({ path, value: valueAt(output, path) }))
    .filter(({ value }) => isWritten(value))
  return named.length === 0
    ? undefined
    : named.reduce<Readonly<Record<string, unknown>>>(
        (tree, { path, value }) => placedAt(tree, path, value),
        {}
      )
}
