/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `languages.translation` names only languages the app declares.
 *
 * Two refusals: a glossary term given a translation in a language the app does
 * not declare, and a per-language formality naming one. Each names the term or
 * the language, the declared languages, and what to change.
 */

/** The app shape this validation reads. */
export interface AppForTranslationSettingsValidation {
  readonly languages?:
    | {
        readonly supported: ReadonlyArray<{ readonly code: string }>
        readonly translation?:
          | {
              readonly formality?: string | Readonly<Record<string, string>> | undefined
              readonly glossary?:
                | ReadonlyArray<{
                    readonly term: string
                    readonly translations: Readonly<Record<string, string>>
                  }>
                | undefined
            }
          | undefined
      }
    | undefined
}

/** The first glossary translation in an undeclared language, as its refusal. */
const glossaryRefusal = (
  glossary: NonNullable<
    NonNullable<NonNullable<AppForTranslationSettingsValidation['languages']>['translation']>
  >['glossary'],
  codes: readonly string[]
): string | undefined =>
  (glossary ?? [])
    .flatMap((entry) =>
      Object.keys(entry.translations)
        .filter((code) => !codes.includes(code))
        .map(
          (code) =>
            `languages.translation.glossary gives the term "${entry.term}" a translation in "${code}", which is not one of the app's languages (${codes.join(', ')}): add it to languages.supported, or remove that translation.`
        )
    )
    .at(0)

/** The first per-language formality naming an undeclared language, as its refusal. */
const formalityRefusal = (
  formality: string | Readonly<Record<string, string>> | undefined,
  codes: readonly string[]
): string | undefined => {
  if (formality === undefined || typeof formality === 'string') return undefined
  const undeclared = Object.keys(formality).find((code) => !codes.includes(code))
  return undeclared === undefined
    ? undefined
    : `languages.translation.formality names "${undeclared}", which is not one of the app's languages (${codes.join(', ')}): add it to languages.supported, or remove it.`
}

/** The first refusal `languages.translation` earns, or `true` when it names only declared languages. */
export const validateTranslationSettings = (
  app: AppForTranslationSettingsValidation
): true | string => {
  const { languages } = app
  const settings = languages?.translation
  if (languages === undefined || settings === undefined) return true
  const codes = languages.supported.map((language) => language.code)
  return (
    glossaryRefusal(settings.glossary, codes) ?? formalityRefusal(settings.formality, codes) ?? true
  )
}
