/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The answer to a submission, once the program has run: the JSON answer, or —
 * for a form posted without JavaScript, where the browser navigated to the
 * submission endpoint — the page it shows next.
 *
 * A refusal that names fields is answered `400` with the page the form was
 * posted from, drawn again for the same visitor, with the refused fields marked
 * and her answers back in their fields (`form-refused-markup.ts`). The page is
 * drawn by the app's own routes (`Hono.request`), so it is the page a GET
 * would serve her: the access gate, the language and the cache rules are the
 * ones every page passes through. A post over the form's rate limit is answered
 * `429` with the same page, the limit's notice above the form in the page's
 * language, and its `Retry-After`. A success printing a quiz's grade is
 * answered `200` with its page, the grade printed. Anything else keeps its answer.
 */

import {
  FormFieldConstraintError,
  FormFieldForeignKeyError,
  FormFieldFormatError,
  FormFieldRequiredError,
  FormRateLimitedError,
} from '@/application/use-cases/forms/submit-form'
import { isBusinessRuleViolationError } from '@/domain/errors/business-rule-violation-error'
import { successOfEnding } from '@/domain/models/app/forms/form-endings-service'
import { FORM_ANSWERED_PARAM } from '@/domain/models/app/forms/submission-ledger-service'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { FieldValidationError } from '@/presentation/api/middleware/validation'
import { inPageLanguage } from '@/presentation/api/runtime/rule-refusal-language'
import {
  markRefusedFields,
  withFormNotice,
  withPrintedSuccessMessage,
} from '@/presentation/render/forms/form-refused-markup'
import { awaitForm } from './form-program'
import { formAlreadyAnswered } from './one-response-gate'
import { gradedMessage, releasedScore } from './quiz-success-message'
import {
  REPEAT_ROWS_HEADER,
  repeatRowsHeaderOf,
  requestedRowCountsOf,
  rowChangeOf,
} from './repeat-row-posts'
import { formNotFound } from './submission-refusals'
import { resolveSubmitRedirectTarget, respondSubmissionFailure } from './submission-responses'
import {
  answeredFormOf,
  answeredPageTarget,
  endingRedirectTarget,
  respondSubmissionSuccess,
  type AcceptedSubmission,
} from './submission-success'
import type { SubmitFormResult } from '@/application/use-cases/forms/submit-form'
import type { Form } from '@/domain/models/app/forms'
import type { Result } from 'effect'
import type { Context, Hono } from 'hono'

/** The app a submission's request is served by, to draw its page again. */
const PAGE_APPS = new WeakMap<Request, Hono>()

/** Note the app serving `c`, so a refused native post can draw its page again. */
export const rememberPageApp = (c: Context, honoApp: Hono): Context => {
  PAGE_APPS.set(c.req.raw, honoApp)
  return c
}

/**
 * The fields a refusal names, with their reasons — what the JSON answer lists
 * as `fieldErrors` — or none for a refusal no field explains.
 */
function fieldErrorsOf(
  failure: unknown
): readonly { readonly name: string; readonly message: string }[] {
  // Under the field, an empty required one reads the browser's own words.
  if (failure instanceof FormFieldRequiredError) {
    return [{ name: failure.fieldName, message: failure.fieldMessage }]
  }
  // A format refusal may name several fields at once, each drawn under its own question.
  if (failure instanceof FormFieldFormatError) {
    return [{ name: failure.fieldName, message: failure.message }, ...(failure.alsoRefused ?? [])]
  }
  if (failure instanceof FormFieldForeignKeyError || failure instanceof FormFieldConstraintError) {
    return failure.fieldName ? [{ name: failure.fieldName, message: failure.message }] : []
  }
  if (failure instanceof FieldValidationError && failure.field !== undefined) {
    return [{ name: failure.field, message: failure.message }]
  }
  if (isBusinessRuleViolationError(failure)) {
    return failure.violations.flatMap((violation) =>
      violation.field === undefined ? [] : [{ name: violation.field, message: violation.message }]
    )
  }
  return []
}

/**
 * The header the page drawn again for a refused post is asked with: the form's
 * page then opens on the questions rather than on its welcome. Sent by anyone
 * else, it only skips that welcome.
 */
const REDRAW_HEADER = 'x-sovrium-form-redraw'

/** What a form page's request says of a redraw: the page opens on the questions. */
export const redrawnPageLink = (
  c: Context
): { readonly redrawn: true; readonly answers?: Readonly<Record<string, unknown>> } | undefined => {
  if (c.req.header(REDRAW_HEADER) !== '1') return undefined
  // A repeating group is drawn with the rows posted; their answers are written in after.
  const rows = Object.entries(requestedRowCountsOf(c))
  return rows.length === 0
    ? { redrawn: true }
    : {
        redrawn: true,
        answers: Object.fromEntries(
          rows.map(([group, count]) => [group, Array.from({ length: count }, () => ({}))])
        ),
      }
}

/** The request headers a page drawn again for this visitor keeps: her session and language. */
const VISITOR_HEADERS = ['cookie', 'accept-language', 'user-agent'] as const

/** A page address without the answered marker: a refused post draws the form, never its success page. */
const withoutAnsweredMarker = (target: string): string => {
  const url = new URL(target, 'http://page.invalid')
  url.searchParams.delete(FORM_ANSWERED_PARAM)
  return `${url.pathname}${url.search}`
}

/** A page drawn again for the visitor, the address it was drawn from, and its own policies. */
interface PostedPage {
  readonly html: string
  readonly page: string
  readonly headers: Readonly<Record<string, string>>
}

/**
 * The headers of the page drawn again that its answer keeps: who may frame it
 * and what it may load (an embeddable form, a form drawing media), and the
 * features it grants (a recorder's microphone), and the referrer it sends (none,
 * for a page whose address carries an edit link). Without them a refused post in
 * a frame on another site would be refused the frame.
 */
const PAGE_POLICY_HEADERS = [
  'content-security-policy',
  'permissions-policy',
  'referrer-policy',
] as const

const pagePoliciesOf = (page: Response): Readonly<Record<string, string>> =>
  Object.fromEntries(
    PAGE_POLICY_HEADERS.flatMap((name) => {
      const value = page.headers.get(name)
      return value === null ? [] : [[name, value]]
    })
  )

/**
 * The page a native post came from, drawn again for this visitor (at `address`
 * when given, else without the answered marker) — or `undefined` when there is
 * none to draw (no same-origin referring page, an API address, a page that
 * does not answer with HTML).
 */
async function drawPostedPage(
  c: Context,
  answers: Readonly<Record<string, unknown>> = {},
  address?: (target: string) => string
): Promise<PostedPage | undefined> {
  const honoApp = PAGE_APPS.get(c.req.raw)
  const target = resolveSubmitRedirectTarget(c)
  if (honoApp === undefined || target.startsWith('/api/')) return undefined
  const headers = Object.fromEntries(
    VISITOR_HEADERS.flatMap((name) => {
      const value = c.req.header(name)
      return value === undefined ? [] : [[name, value]]
    })
  )
  // A repeating group is drawn with as many rows as were posted, so each answer finds its field.
  const rows = repeatRowsHeaderOf(answers)
  const page = await honoApp.request((address ?? withoutAnsweredMarker)(target), {
    headers: {
      ...headers,
      [REDRAW_HEADER]: '1',
      ...(rows === undefined ? {} : { [REPEAT_ROWS_HEADER]: rows }),
    },
  })
  if (!page.ok || !(page.headers.get('content-type') ?? '').includes('text/html')) return undefined
  return {
    html: await page.text(),
    page: withoutAnsweredMarker(target),
    headers: pagePoliciesOf(page),
  }
}

/**
 * The page a refused native post came from, drawn again for this visitor with
 * the refused fields marked, as a `400` — or `undefined` when there is none to
 * draw (a JSON client, a refusal naming no field, no page to draw, a page that
 * no longer draws the form), and the caller gives its own answer.
 */
export async function answerRefusedNativePost(
  c: Context,
  formName: string,
  refused: {
    readonly isJsonClient: boolean
    readonly failure: unknown
    readonly answers: Readonly<Record<string, unknown>>
  }
): Promise<Response | undefined> {
  const errors = refused.isJsonClient ? [] : fieldErrorsOf(inPageLanguage(c, refused.failure))
  if (errors.length === 0) return undefined
  const drawn = await drawPostedPage(c, refused.answers)
  if (drawn === undefined) return undefined
  const html = markRefusedFields(drawn.html, formName, {
    errors,
    answers: refused.answers,
    page: drawn.page,
  })
  return html === undefined ? undefined : c.html(html, 400, drawn.headers)
}

/**
 * A form posted without JavaScript by a repeating group's add or remove
 * button: its page drawn again for this visitor with one row more or less and
 * every answer kept, nothing submitted. `undefined` when there is no page to
 * draw, and the caller refuses the post.
 */
export async function answerRowChangePost(
  c: Context,
  form: Readonly<Form>,
  body: Readonly<Record<string, unknown>>,
  isJsonClient: boolean
): Promise<Response | undefined> {
  const answers = isJsonClient ? undefined : rowChangeOf(form, body)
  if (answers === undefined) return undefined
  const drawn = await drawPostedPage(c, answers)
  const html =
    drawn === undefined
      ? undefined
      : markRefusedFields(drawn.html, form.name, { errors: [], answers, page: drawn.page })
  // No page to draw: refused as an unknown form's post is.
  return html === undefined ? formNotFound(c) : c.html(html, 200, drawn?.headers)
}

/** The language a drawn page is written in, from its `<html lang>`. */
const pageLanguageOf = (html: string): string | undefined =>
  /<html\b[^>]*\slang="([^"]+)"/.exec(html)?.[1]

/**
 * The page a native post came from, drawn again with what was typed and a
 * notice above its form, in `words` for the page drawn; `undefined` when there
 * is no page to draw, or it no longer draws the form.
 */
export async function pageWithNotice(
  c: Context,
  posted: { readonly formName: string; readonly answers: Readonly<Record<string, unknown>> },
  words: (html: string) => string
): Promise<Pick<PostedPage, 'html' | 'headers'> | undefined> {
  const { formName, answers } = posted
  const drawn = await drawPostedPage(c, answers)
  if (drawn === undefined) return undefined
  const page = markRefusedFields(drawn.html, formName, { errors: [], answers, page: drawn.page })
  const html = page === undefined ? undefined : withFormNotice(page, formName, words(page))
  return html === undefined ? undefined : { html, headers: drawn.headers }
}

/**
 * A native post over the form's rate limit: its page drawn again, the answers
 * typed back, and the limit's notice above the form in the page's language,
 * as a `429` carrying `Retry-After` — or `undefined` when it is no such post,
 * or there is no page to draw.
 */
async function answerRateLimitedNativePost(
  c: Context,
  formName: string,
  refused: {
    readonly isJsonClient: boolean
    readonly failure: unknown
    readonly answers: Readonly<Record<string, unknown>>
  }
): Promise<Response | undefined> {
  const { failure, answers } = refused
  if (refused.isJsonClient || !(failure instanceof FormRateLimitedError)) return undefined
  const page = await pageWithNotice(c, { formName, answers }, (html) =>
    resolveInterpreterString('forms.rateLimited', pageLanguageOf(html))
  )
  if (page === undefined) return undefined
  return c.html(page.html, 429, {
    ...page.headers,
    'Retry-After': String(failure.retryAfterSec),
  })
}

/**
 * The response to a submission the program has answered: a refusal (drawn on
 * its page for a native post that names fields), or the success — the JSON
 * answer naming the ending the server chose, or a native post sent back to its
 * page (with that success page in the form's place) or, when the ending
 * redirects, to the address its config declares.
 */
export async function answerSubmission(
  c: Context,
  submission: {
    readonly form: Readonly<Pick<Form, 'name' | 'onSuccess' | 'endings' | 'quiz'>>
    readonly isJsonClient: boolean
    readonly answers: Readonly<Record<string, unknown>>
    readonly result: Result.Result<SubmitFormResult, unknown>
    readonly links: {
      readonly editUrlFor: (submissionId: string | null) => { readonly editUrl?: string }
      readonly resultUrlFor?: (submissionId: string | null) => { readonly resultUrl?: string }
      readonly manageUrlFor?: (booked: unknown) => { readonly manageUrl?: string }
    }
    /** What became of the copy of the answers she asked for, when she did. */
    readonly answerCopy?: AcceptedSubmission['answerCopy']
    /** The results page the confirmation links to, when the respondent may read it. */
    readonly resultsUrl?: string | undefined
    /** A `$t:` text resolved in the language the form was served in. */
    readonly translate?: ((text: string) => string) | undefined
  }
): Promise<Response> {
  const { form, isJsonClient, answers, result } = submission
  if (result._tag === 'Failure') {
    const refusal = { isJsonClient, failure: result.failure, answers }
    const page =
      (await answerRefusedNativePost(c, form.name, refusal)) ??
      (await answerRateLimitedNativePost(c, form.name, refusal))
    return page ?? respondSubmissionFailure(c, isJsonClient, result.failure)
  }
  const { ending } = result.success
  const success = successOfEnding(form, ending)
  const away = isJsonClient || ending === undefined ? undefined : endingRedirectTarget(success)
  if (away !== undefined) return c.redirect(away, 303)
  return answerAccepted(c, isJsonClient, {
    submissionId: result.success.submissionId,
    linkedRecordId: result.success.linkedRecordId,
    record: result.success.record,
    ...submission.links.editUrlFor(result.success.submissionId),
    ...submission.links.manageUrlFor?.(result.success.booking),
    answeredForm: answeredFormOf(form, success),
    ending,
    answerCopy: submission.answerCopy,
    resultsUrl: submission.resultsUrl,
    ...gradedMessage(success, result.success.quiz, submission.translate),
    ...submission.links.resultUrlFor?.(result.success.submissionId),
    ...releasedScore(submission.form, result.success.quiz),
  })
}

/**
 * A native post whose success prints a quiz's grade (`message`), answered
 * `200` with its success drawn and the grade printed, since an address would
 * let it be forged; `undefined` for any other success, or with no page to draw.
 */
async function gradedNativePage(
  c: Context,
  accepted: AcceptedSubmission
): Promise<Response | undefined> {
  const { answeredForm, message } = accepted
  if (message === undefined || answeredForm === undefined) return undefined
  const drawn = await drawPostedPage(c, {}, (target) => answeredPageTarget(target, accepted))
  const html = drawn && withPrintedSuccessMessage(drawn.html, answeredForm, message)
  if (html === undefined) return undefined
  return c.html(html, 200, { ...drawn?.headers, 'Cache-Control': 'private, no-store' })
}

/** An accepted submission's answer: its graded page for a native post, else as always. */
async function answerAccepted(
  c: Context,
  isJsonClient: boolean,
  accepted: AcceptedSubmission
): Promise<Response> {
  const page = isJsonClient ? undefined : await gradedNativePage(c, accepted)
  return page ?? respondSubmissionSuccess(c, isJsonClient, accepted)
}

/**
 * A repeat answer to a form taking one answer, posted without JavaScript: the
 * page it was posted from, drawn again for this visitor, which now carries the
 * form's "already answered" notice (and, on the form's own page, her way back
 * and Sign out), refused `403`. A JSON client, or a post with no page to draw,
 * keeps the plain refusal.
 */
export const answerRepeatedPost = (c: Context, isJsonClient: boolean) =>
  awaitForm(async () => {
    const drawn = isJsonClient ? undefined : await drawPostedPage(c)
    if (drawn === undefined) return formAlreadyAnswered(c, isJsonClient)
    return c.html(drawn.html, 403, { ...drawn.headers, 'Cache-Control': 'private, no-store' })
  })
