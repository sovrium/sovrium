/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { endingOfAddress, successOfEnding } from './form-endings-service'
import type { Form } from './form'

/**
 * Where a submission was made: on the form's own route (`/forms/<name>` or its
 * custom `path`), or through a `formRef` embed on an app page.
 */
export type SubmissionSurface = 'route' | 'embed'

/**
 * The query parameter an embedded form posts its surface under
 * (`/api/forms/<name>/submissions?surface=embed`). A submission without it was
 * made on the form's own route.
 */
export const SUBMISSION_SURFACE_PARAM = 'surface'

/**
 * The query parameter a form posted without JavaScript is sent back to its
 * page under (`?submitted=<form name>`): the page then draws the form's
 * success page in place of the form.
 */
export const FORM_ANSWERED_PARAM = 'submitted'

/**
 * Beside {@link FORM_ANSWERED_PARAM}, the position of the ending the server
 * chose for that post (`?submitted=<form>&ending=2`): the page draws that
 * ending's success page. It names one of the form's own endings, nothing else.
 */
export const FORM_ENDING_PARAM = 'ending'

/**
 * The query parameter a form drawn again after a refused post without
 * JavaScript posts the address of its page under
 * (`/api/forms/<name>/submissions?returnTo=/pulse`): the browser then stands on
 * the submission address, which a Referer would name instead of the page.
 */
export const FORM_RETURN_PARAM = 'returnTo'

/**
 * Whether a success answers a post with words the page draws in the form's
 * place: a success page, or a message. A redirect sends the post away instead.
 */
export const answersWithText = (
  success: Readonly<{ readonly type: string }> | undefined
): boolean => success?.type === 'successPage' || success?.type === 'message'

/**
 * Whether a page request with `query` comes back from a post of `form`, made
 * without JavaScript, that its success page or its message answers.
 */
export function answeredNatively(
  form: Readonly<Pick<Form, 'name' | 'onSuccess' | 'endings'>>,
  query: Readonly<Record<string, string>> | undefined
): boolean {
  return query?.[FORM_ANSWERED_PARAM] === form.name && answersWithText(nativeSuccessOf(form, query))
}

/**
 * The success a page drawn back after a post without JavaScript shows: the
 * ending its address names, when it is one the form has, else the form's own.
 */
export const nativeSuccessOf = (
  form: Readonly<Pick<Form, 'onSuccess' | 'endings'>>,
  query: Readonly<Record<string, string>> | undefined
): Form['onSuccess'] => successOfEnding(form, endingOfAddress(form, query?.[FORM_ENDING_PARAM]))

/** The submission surface a posted query names: `embed` only when it says so. */
export function submissionSurfaceOf(value: string | undefined): SubmissionSurface {
  return value === 'embed' ? 'embed' : 'route'
}

/**
 * A submission's query split into its surface and the rest — the surface and
 * the page to return to are the route's, never a `$query.*` value the form reads.
 */
export function splitSubmissionSurface(query: Readonly<Record<string, string>>): {
  readonly surface: SubmissionSurface
  readonly query: Readonly<Record<string, string>>
} {
  const { [SUBMISSION_SURFACE_PARAM]: marker, [FORM_RETURN_PARAM]: _page, ...rest } = query
  return { surface: submissionSurfaceOf(marker), query: rest }
}

/**
 * Whether a submission made on `surface` writes its row to the built-in
 * submission ledger (the console's Submissions inbox).
 *
 * `submitTo.storeSubmission` is one key read by surface: omitted, the form's
 * own route stores and an embed does not — an in-app "add a record" form is
 * not an intake to triage; `true` stores on both, `false` on neither. A form
 * capped by `availability.maxSubmissions` stores on every surface, because
 * the cap is counted by reserving that row.
 */
export function storesSubmission(
  form: Pick<Form, 'submitTo' | 'availability'>,
  surface: SubmissionSurface
): boolean {
  if (form.availability?.maxSubmissions !== undefined) return true
  const declared = form.submitTo.storeSubmission
  return declared === undefined ? surface === 'route' : declared
}
