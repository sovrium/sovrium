/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Languages } from './language'

type DeclaredLanguage = Languages['supported'][number]

/** The primary subtag of a language tag, lower-cased (`fr` of `fr-CA`). */
const primarySubtag = (tag: string): string => (tag.split('-')[0] ?? tag).toLowerCase()

/**
 * The declared language a tag names: a declared `code` first, then a declared
 * `locale` (case-insensitive), then the primary subtag of either (`fr-CA`
 * reads as the language declared `fr` or `fr-FR`). `undefined` when no
 * declared language matches, or when the app declares none. Pure.
 */
export const matchDeclaredLanguage = (
  asked: string | undefined,
  languages: Languages | undefined
): DeclaredLanguage | undefined => {
  if (asked === undefined || asked === '' || languages === undefined) return undefined
  const { supported } = languages
  const lowered = asked.toLowerCase()
  const primary = primarySubtag(asked)
  return (
    supported.find((language) => language.code === asked) ??
    supported.find((language) => language.locale?.toLowerCase() === lowered) ??
    supported.find(
      (language) =>
        primarySubtag(language.code) === primary ||
        (language.locale !== undefined && primarySubtag(language.locale) === primary)
    )
  )
}
