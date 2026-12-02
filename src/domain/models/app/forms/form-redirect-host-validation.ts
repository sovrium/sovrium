/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { quotesAnswerInHost } from './form-redirect-address-service'

/** One warning about a form success address: an answer in its host name, or credentials. */
export interface RedirectHostWarning {
  readonly path: string
  readonly message: string
}

/** The addresses a success fills with answers: a redirect's, and each success-page button's that navigates. */
const addressesOf = (
  success: unknown,
  path: string
): readonly { readonly path: string; readonly url: string }[] => {
  if (!isRecord(success)) return []
  if (success['type'] === 'redirect' && typeof success['url'] === 'string') {
    return [{ path: `${path}.url`, url: success['url'] }]
  }
  const actions = Array.isArray(success['actions']) ? success['actions'] : []
  return actions.flatMap((action: unknown, k) =>
    isRecord(action) && action['action'] === 'navigate' && typeof action['url'] === 'string'
      ? [{ path: `${path}.actions[${k}].url`, url: action['url'] }]
      : []
  )
}

/** The successes of one form: its own, then each ending's, with where each sits. */
const successesOf = (
  form: Readonly<Record<string, unknown>>,
  path: string
): readonly { readonly path: string; readonly success: unknown }[] => [
  { path: `${path}.onSuccess`, success: form['onSuccess'] },
  ...(Array.isArray(form['endings']) ? form['endings'] : []).map((ending: unknown, j) => ({
    path: `${path}.endings[${j}].onSuccess`,
    success: isRecord(ending) ? ending['onSuccess'] : undefined,
  })),
]

/** An absolute address written with a user name or password before its host. */
const carriesCredentials = (url: string): boolean => /^https?:\/\/[^/?#]*@/i.test(url)

/** The problems of one address as written, or of one translation of it. */
const problemsOf = (url: string): readonly string[] => [
  ...(quotesAnswerInHost(url)
    ? [
        "quotes an answer in its host name: the visitor is sent to this site's home page instead. Put the answer after the first slash, in the path or the query.",
      ]
    : []),
  ...(carriesCredentials(url)
    ? [
        "carries a user name or password: an address a visitor is sent to may not carry a user name or password, and she is sent to this site's home page instead.",
      ]
    : []),
]

/** Each language's translation of a `$t:` address, else the address itself. */
const readingsOf = (
  url: string,
  translations: Readonly<Record<string, unknown>>
): readonly { readonly language: string | undefined; readonly url: string }[] => {
  if (!url.startsWith('$t:')) return [{ language: undefined, url }]
  const key = url.slice(3)
  return Object.entries(translations).flatMap(([language, dictionary]) =>
    isRecord(dictionary) && typeof dictionary[key] === 'string'
      ? [{ language, url: dictionary[key] }]
      : []
  )
}

/** The app's translations by language, read off the raw config. */
const translationsOf = (
  config: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const { languages } = config
  const translations = isRecord(languages) ? languages['translations'] : undefined
  return isRecord(translations) ? translations : {}
}

/**
 * One warning per form success address (a redirect's, or a success-page
 * button's that navigates) that quotes an answer before the first slash after
 * the host name (`https://partner.example$form.team/thanks`), or that carries a
 * user name or password. A `$t:` address is read in every language, as the
 * address check reads it, and the warning names the language. The visitor is
 * never sent to a site its author did not write, but such an address is read
 * for a refusal in a later release.
 */
export const collectRedirectHostWarnings = (config: unknown): readonly RedirectHostWarning[] => {
  if (!isRecord(config) || !Array.isArray(config['forms'])) return []
  const translations = translationsOf(config)
  return config['forms'].flatMap((form: unknown, i) => {
    if (!isRecord(form)) return []
    const name = typeof form['name'] === 'string' ? form['name'] : `forms[${i}]`
    return successesOf(form, `forms[${i}]`).flatMap(({ path, success }) =>
      addressesOf(success, path).flatMap(({ path: at, url: written }) =>
        readingsOf(written, translations).flatMap(({ language, url }) =>
          problemsOf(url).map((problem) => ({
            path: at,
            message: `Form "${name}" (${at}) ${language === undefined ? '' : `in its "${language}" translation `}has the address "${url}", which ${problem}`,
          }))
        )
      )
    )
  })
}
