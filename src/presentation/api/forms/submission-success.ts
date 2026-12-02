/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { submissionResponseSchema } from '@/domain/models/api/forms/submissions'
import { successRedirectAddress } from '@/domain/models/app/forms/form-redirect-address-service'
import {
  answersWithText,
  FORM_ANSWERED_PARAM,
  FORM_ENDING_PARAM,
} from '@/domain/models/app/forms/submission-ledger-service'
import { SCOPED_VAR_CHAIN_SOURCE } from '@/domain/models/app/pages/substitute-record-vars'
import { shapedJson } from '@/presentation/api/runtime/run-effect'
import { resolveSubmitRedirectTarget } from './submission-responses'
import type { FormOnSuccess } from '@/domain/models/app/forms'
import type { Context } from 'hono'

/** What an accepted submission is answered with. */
export interface AcceptedSubmission {
  readonly submissionId: string | null
  readonly linkedRecordId: string | null
  readonly record: Readonly<Record<string, unknown>>
  /** The private edit link, for a form that declares one. */
  readonly editUrl?: string
  /** The private link to cancel or move a booking, for a form with an appointment question. */
  readonly manageUrl?: string
  /** The form a native post answers with its success page, drawn back on its page. */
  readonly answeredForm?: string | undefined
  /** The position of the ending the server chose, when one was. */
  readonly ending?: number | undefined
  /** What became of a copy of the answers the respondent asked for, when she did. */
  readonly answerCopy?: 'sent' | 'unsent' | undefined
  /** The results page the confirmation links to, for a respondent its audience admits. */
  readonly resultsUrl?: string | undefined
  /** The success message with a quiz's grade printed in it, when it prints one. */
  readonly message?: string | undefined
  /** Her own result page, for a released quiz. */
  readonly resultUrl?: string | undefined
  /** The score, for a quiz released on submit. */
  readonly quizScore?: { readonly score: number; readonly maxScore: number } | undefined
}

/** The private links an accepted submission is given: to edit it, and to manage its booking. */
const privateLinksOf = (
  result: Pick<AcceptedSubmission, 'editUrl' | 'manageUrl'>
): Pick<AcceptedSubmission, 'editUrl' | 'manageUrl'> => ({
  ...(result.editUrl === undefined ? {} : { editUrl: result.editUrl }),
  ...(result.manageUrl === undefined ? {} : { manageUrl: result.manageUrl }),
})

/**
 * Build the success response: JSON `{ submissionId, linkedRecordId, record,
 * ending?, answerCopy? }` for programmatic callers, a 303 back to the page for
 * a native form submit (so the browser navigates back to the host page), with
 * the answered marker (and the chosen ending) when a success page answers.
 *
 * `record` carries ONLY the submitter-supplied bound-table columns (see
 * `SubmitFormResult`) so the client runtime can interpolate `$record.<column>`
 * into `onSuccess.redirect.url` without exposing any server-computed or
 * privileged column. The ending is the server's choice: the browser draws it.
 */
export function respondSubmissionSuccess(
  c: Context,
  isJsonClient: boolean,
  result: AcceptedSubmission
): Response {
  if (isJsonClient) {
    return shapedJson(
      c,
      {
        submissionId: result.submissionId,
        linkedRecordId: result.linkedRecordId,
        record: result.record,
        ...privateLinksOf(result),
        ...(result.ending === undefined ? {} : { ending: result.ending }),
        ...(result.answerCopy === undefined ? {} : { answerCopy: result.answerCopy }),
        ...(result.resultsUrl === undefined ? {} : { resultsUrl: result.resultsUrl }),
        ...(result.message === undefined ? {} : { message: result.message }),
        ...(result.resultUrl === undefined ? {} : { resultUrl: result.resultUrl }),
        ...(result.quizScore === undefined ? {} : { quizScore: result.quizScore }),
      },
      submissionResponseSchema,
      201
    )
  }
  // A booking made without script ends on its own page: when, and its private link.
  if (result.manageUrl !== undefined) return c.redirect(`${result.manageUrl}?booked=1`, 303)
  return c.redirect(answeredPageTarget(resolveSubmitRedirectTarget(c), result), 303)
}

/**
 * The form a native post answers with its success drawn back on its page, if
 * it does: a success page, or a message, which a post without JavaScript has
 * no script to show.
 */
export const answeredFormOf = (
  form: Readonly<{ readonly name: string }>,
  success: Readonly<{ readonly type: string }> | undefined
): string | undefined => (answersWithText(success) ? form.name : undefined)

/**
 * The address a native post goes back to: its page, carrying the answered
 * marker (and the chosen ending's position) when a success page answers, so
 * the page draws that success page in the form's place. Kept a same-origin path.
 */
export function answeredPageTarget(
  target: string,
  result: Pick<AcceptedSubmission, 'answeredForm' | 'ending'>
): string {
  if (result.answeredForm === undefined) return target
  const url = new URL(target, 'http://page.invalid')
  url.searchParams.set(FORM_ANSWERED_PARAM, result.answeredForm)
  if (result.ending !== undefined) url.searchParams.set(FORM_ENDING_PARAM, String(result.ending))
  return toSafeRedirectPath(`${url.pathname}${url.search}`) ?? target
}

/**
 * Where a native post is sent when the ending the server chose redirects: the
 * address the config declares, never one built from an answer. A submit-time
 * token in it (`$record.*`, which only the browser fills) collapses to
 * nothing; a path is kept only as a same-origin path (`toSafeRedirectPath`),
 * and an absolute address only as an `http(s)` one the config wrote, on the
 * site its author wrote (`successRedirectAddress`). Anything
 * else sends the post back to its page, as before.
 */
export const endingRedirectTarget = (success: FormOnSuccess | undefined): string | undefined => {
  if (success?.type !== 'redirect') return undefined
  const declared = success.url.replace(
    // eslint-disable-next-line sovrium/no-dynamic-regexp -- the engine's own token grammar, exported as source for the browser runtime; no outside text reaches it
    new RegExp(SCOPED_VAR_CHAIN_SOURCE, 'g'),
    (match, escaped: string | undefined) => (escaped === undefined ? '' : match.slice(1))
  )
  if (declared.startsWith('/')) return toSafeRedirectPath(declared) ?? undefined
  if (!/^https?:\/\/[^\s]+$/i.test(declared)) return undefined
  // Held to the site its author wrote: an address whose host quoted an answer goes home.
  return successRedirectAddress(success.url, declared, undefined)
}
