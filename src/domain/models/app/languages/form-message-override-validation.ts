/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { editDistance } from '@/domain/kernel/config-parsing/key-suggestion'
import { ENGINE_KEY_PREFIX, INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'
import type { Languages } from './language'

/**
 * An app rewords a form's engine message for every form under
 * `sovrium.form.<key>` in `languages.translations.<lang>`. Two mistakes would
 * otherwise pass in silence, the engine keeping its own words:
 *
 * - a key the engine does not know (a misspelling), refused naming the
 *   language, the key and the nearest known key;
 * - an override naming a placeholder its message does not take, which would
 *   print as written, refused naming the key and the placeholder.
 *
 * An override may leave any of its message's placeholders out. Other
 * `sovrium.` prefixes are not judged here.
 */

/** The prefix of the overrides this rule reads. */
const FORM_OVERRIDE_PREFIX = `${ENGINE_KEY_PREFIX}form.`

/** The `{name}` placeholders a text names, in order. */
const placeholdersOf = (text: string): readonly string[] =>
  [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? '')

/** Every `form.` engine key, and the placeholders any of its languages names. */
const FORM_MESSAGE_PLACEHOLDERS: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  Object.entries(INTERPRETER_UI_STRINGS)
    .filter(([key]) => key.startsWith('form.'))
    .map(([key, catalog]) => [
      key,
      new Set(Object.values(catalog).flatMap((text) => placeholdersOf(text))),
    ])
)

/** The known `form.` key nearest to `key` by edit distance. */
const nearestKey = (key: string): string =>
  [...FORM_MESSAGE_PLACEHOLDERS.keys()].reduce(
    (best, candidate) =>
      editDistance(key, candidate) < editDistance(key, best) ? candidate : best,
    'form.required'
  )

/** The refusal of one override, or nothing when it is a known key using its own placeholders. */
const refusalOf = (code: string, override: string, text: unknown): readonly string[] => {
  const key = override.slice(ENGINE_KEY_PREFIX.length)
  const placeholders = FORM_MESSAGE_PLACEHOLDERS.get(key)
  if (placeholders === undefined) {
    return [
      `languages.translations.${code}: '${override}' names no form message the engine writes; the nearest is '${ENGINE_KEY_PREFIX}${nearestKey(key)}'`,
    ]
  }
  if (typeof text !== 'string') return []
  return placeholdersOf(text)
    .filter((name) => !placeholders.has(name))
    .map(
      (name) =>
        `languages.translations.${code}: '${override}' uses the placeholder {${name}}, which its message does not take${placeholders.size === 0 ? '' : ` (it takes ${[...placeholders].map((known) => `{${known}}`).join(', ')})`}`
    )
}

/**
 * Every refusal of a `sovrium.form.` override in the config's translations,
 * in declaration order; empty when every one is a known key keeping to its
 * message's placeholders.
 *
 * @param languages - The config's `languages` block
 */
export const validateFormMessageOverrides = (languages: Languages | undefined): readonly string[] =>
  Object.entries(languages?.translations ?? {}).flatMap(([code, dictionary]) =>
    Object.entries(dictionary)
      .filter(([key]) => key.startsWith(FORM_OVERRIDE_PREFIX))
      .flatMap(([key, text]) => refusalOf(code, key, text))
  )
