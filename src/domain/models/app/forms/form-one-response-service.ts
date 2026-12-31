/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One answer per browser (`availability.oneResponsePer: browser`): the name of
 * the marker cookie a browser receives after an accepted answer.
 *
 * The marker carries no answer and no identifier of the respondent; its name
 * says which form it belongs to, and its value is a constant. It is a courtesy,
 * not a rule: clearing the browser's data removes it.
 */

/** The constant value of an answered marker: it names nothing. */
export const ANSWERED_MARKER_VALUE = '1'

/** The marker cookie of `formName`, scoped to that form by its name. */
export const answeredMarkerCookieName = (formName: string): string =>
  `sovrium_answered_${formName.replace(/[^A-Za-z0-9_-]/g, '_')}`

/** Whether a form takes one accepted answer per signed-in account. */
export const takesOneAnswerPerAccount = (form: {
  readonly availability?: { readonly oneResponsePer?: 'account' | 'browser' }
}): boolean => form.availability?.oneResponsePer === 'account'

/** Whether a form takes one answer per browser. */
export const takesOneAnswerPerBrowser = (form: {
  readonly availability?: { readonly oneResponsePer?: 'account' | 'browser' }
}): boolean => form.availability?.oneResponsePer === 'browser'

/** Whether the request's cookies carry `formName`'s answered marker. */
export const carriesAnsweredMarker = (
  cookies: Readonly<Record<string, string>> | undefined,
  formName: string
): boolean => cookies?.[answeredMarkerCookieName(formName)] === ANSWERED_MARKER_VALUE

/**
 * The forms taking one answer per browser whose marker the request carries:
 * what a page embedding them reads to draw the "already answered" notice in
 * their place.
 */
export const answeredFormNamesIn = (
  forms:
    | readonly {
        readonly name: string
        readonly availability?: { readonly oneResponsePer?: 'account' | 'browser' }
      }[]
    | undefined,
  cookies: Readonly<Record<string, string>> | undefined
): ReadonlySet<string> =>
  new Set(
    (forms ?? [])
      .filter((form) => takesOneAnswerPerBrowser(form) && carriesAnsweredMarker(cookies, form.name))
      .map((form) => form.name)
  )
