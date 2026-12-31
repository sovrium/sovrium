/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A page's `languages` names languages the app declares, the default always
 * among them.
 *
 * Three refusals, each naming the page: a list in an app that declares no
 * languages, a language the app does not declare, and a list leaving out the
 * default language (a page is always published in its default language). An
 * empty list and a language listed twice are the schema's own refusals.
 *
 * Run by `validatePageAddresses`, which reads the same two properties, so the
 * `AppSchema` filter chain gains no link.
 */

/** The app shape this validation reads. */
export interface AppForPageLanguagesValidation {
  readonly pages?: ReadonlyArray<{
    readonly name: string
    readonly languages?: readonly string[] | undefined
  }>
  readonly languages?:
    | {
        readonly default?: string
        readonly supported: ReadonlyArray<{ readonly code: string }>
      }
    | undefined
}

/** The first refusal one page's list earns, or `undefined` when it is accepted. */
const refusalOf = (
  page: { readonly name: string; readonly languages?: readonly string[] | undefined },
  languages: AppForPageLanguagesValidation['languages']
): string | undefined => {
  const listed = page.languages
  if (listed === undefined) return undefined
  if (languages === undefined)
    return `Page "${page.name}" lists languages, but the app declares none: add a languages block, or remove the page's languages.`
  const codes = languages.supported.map((language) => language.code)
  const undeclared = listed.find((code) => !codes.includes(code))
  if (undeclared !== undefined)
    return `Page "${page.name}" lists "${undeclared}", which is not one of the app's languages (${codes.join(', ')}): add it to languages.supported, or remove it from the page.`
  if (languages.default !== undefined && !listed.includes(languages.default))
    return `Page "${page.name}" leaves out "${languages.default}", the app's default language: a page is always published in its default language, so list ${languages.default}, or remove the page's languages to publish it in every language.`
  return undefined
}

/** The first page whose `languages` is refused, named; `true` when every list is accepted. */
export const validatePageLanguages = (app: AppForPageLanguagesValidation): true | string =>
  (app.pages ?? [])
    .map((page) => refusalOf(page, app.languages))
    .find((error) => error !== undefined) ?? true
