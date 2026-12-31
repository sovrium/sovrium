/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { findDeclaredLanguage } from './language-detection'
import type { Languages } from './language'

/** The languages the built-in role words exist in, for an app that declares none. */
export const BUILT_IN_WORD_LANGUAGES: Languages = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-US', label: 'English' },
    { code: 'fr', locale: 'fr-FR', label: 'Français' },
  ],
}

/**
 * A person's saved language as every reader of it sees it — `$session.language`
 * and an automation run's `language` alike: the declared locale of the language
 * it names, whichever spelling was saved (a bare `fr` reads as `fr-FR`), so a
 * control offering locales lands on the option of that language. A value naming
 * no language the app (or the built-in words) knows is read back as it was
 * saved. What is stored is unchanged.
 */
export const readSavedLanguage = (languages: Languages | undefined, saved: string): string =>
  findDeclaredLanguage(languages, saved) ??
  findDeclaredLanguage(BUILT_IN_WORD_LANGUAGES, saved) ??
  saved

/**
 * The `language` key of a person as a run reads her: `{ language }` read by
 * {@link readSavedLanguage}, or nothing when no language is saved.
 */
export const savedLanguageEntry = (
  languages: Languages | undefined,
  saved: string | null | undefined
): { readonly language?: string } =>
  typeof saved === 'string' && saved !== '' ? { language: readSavedLanguage(languages, saved) } : {}

/**
 * A person read off her account, with the `language` she saved (as stored)
 * replaced by its reading: {@link savedLanguageEntry}.
 */
export const withSavedLanguage = <Person extends { readonly language?: string }>(
  languages: Languages | undefined,
  person: Person
): Omit<Person, 'language'> & { readonly language?: string } => {
  const { language, ...rest } = person
  return { ...rest, ...savedLanguageEntry(languages, language) }
}
