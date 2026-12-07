/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { isDraftForm } from '@/domain/models/app/forms/form-availability-flow'
import {
  firstAnswerOf,
  type EmailQuestionColumn,
} from '@/domain/models/app/forms/form-email-question-service'
import { hasOptionLimits } from '@/domain/models/app/forms/form-option-limit-service'
import { featurePolicyHeaders } from '@/presentation/api/runtime/microphone-permission'
import { formGrantedFeatures } from '@/presentation/render/page/page-microphone-detection'
import { formClockForPage } from './form-time-limit-gate'
import type { FormLinkState } from './access-link-handlers'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { Context } from 'hono'

/**
 * A form page's headers: its microphone and location permissions, its
 * security policy, for one person's page (a signed-in visitor's, an admin's
 * preview of a draft) a `Cache-Control` no shared cache keeps, and for a page
 * whose address carries a resume or edit token, no referrer, so the next page
 * opened never learns the link.
 */
export const formPageHeaders = (
  form: Readonly<Form>,
  policy: Readonly<Record<string, string>>,
  serve: { readonly signedIn: boolean; readonly carriesToken: boolean },
  app: App
): Record<string, string> => ({
  ...pageFeatureHeaders(form, app),
  ...policy,
  ...privatePageHeaders(form, serve.signedIn),
  ...(serve.carriesToken ? { 'Referrer-Policy': 'no-referrer' } : {}),
})

/**
 * The features the form's page grants to itself, decided from its CONFIG by
 * the detector every page uses: the microphone for a recorder, the browser's
 * location for a location question.
 */
const pageFeatureHeaders = (form: Readonly<Form>, app: App): Readonly<Record<string, string>> =>
  featurePolicyHeaders(formGrantedFeatures(form, app))

/** One person's page (a signed-in visitor's, an admin's preview): a `Cache-Control` no shared cache keeps. */
export const privatePageHeaders = (
  form: Readonly<Form>,
  signedIn: boolean
): Record<string, string> =>
  // A country rule answers each visitor by her address: no shared cache may keep the page.
  // Live counts of an option that runs out are this instant's: no cache may keep them.
  signedIn || isDraftForm(form) || form.access?.countries !== undefined || hasOptionLimits(form)
    ? { 'Cache-Control': 'private, no-store' }
    : {}

/**
 * The facts of this serve the render cannot reach: a timed form's signed start
 * (a signed-in respondent's kept on the server), the answer an email's link gave
 * the first question (when the form offers it; kept, not stored), whether the
 * page is served for a frame (`?embed=true`: no banner, no tracker), and whether
 * it carries a key to someone's answers (an edit or resume link: no tracker).
 */
export const serveFactsFor = (
  c: Context,
  app: App,
  shown: Readonly<Form>,
  caller: {
    readonly session: Parameters<typeof formClockForPage>[1]
    readonly link: FormLinkState | undefined
  }
) =>
  Effect.map(formClockForPage(shown, caller.session), (clock) => {
    const firstAnswer = firstAnswerOf(shown, columnsOf(app, shown), c.req.query('first-answer'))
    return {
      ...(clock === undefined ? {} : { clock }),
      ...(firstAnswer === undefined ? {} : { firstAnswer }),
      framed: c.req.query('embed') === 'true',
      carriesToken: caller.link !== undefined || c.req.query('resume') !== undefined,
      signedIn: caller.session !== undefined,
    }
  })

/** The columns of the table a form writes to, as an email's first answer reads them. */
const columnsOf = (app: App, form: Readonly<Form>): readonly EmailQuestionColumn[] =>
  (app.tables?.find((table) => table.name === form.submitTo.table)?.fields ??
    []) as readonly EmailQuestionColumn[]
