/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a form posted by a browser that ran no script says of its page, in an
 * app serving several customer organisations.
 *
 * With scripts, what a page sends names the organisation it was drawn in as a
 * header, judged before any route runs (`api/auth/drawn-organization-gate.ts`).
 * Without, the form names it in a hidden field (`render/forms/form-drawn-mark.ts`),
 * read here once the body is: a form drawn in another organisation than the
 * one she works in now files nothing, and its page comes back with what she
 * typed, saying where she works. Sent again from there, it is filed there.
 *
 * A post naming no page is not judged (a program's, a key's), and the header,
 * when there is one, is the page's latest word: the field is then only taken out.
 */

import { organizationsOfDrawnPage } from '@/application/use-cases/auth/active-organization'
import { withRichTextAnswersDrawnBack } from '@/domain/models/app/app-form-ledger-answers-service'
import { isKeySession } from '@/domain/models/app/auth/api-key-scope-service'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { withoutPasswordAnswers } from '@/domain/models/app/forms/form-password-answer-service'
import {
  drawnInAnotherOrganization,
  type DrawnIn,
} from '@/presentation/api/middleware/drawn-organization'
import { DRAWN_FOR_HEADER } from '@/presentation/api/middleware/session-mark'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { withoutIdempotencyField } from '@/presentation/api/runtime/idempotency-key'
import { answerOrganizationChanged } from '@/presentation/api/runtime/organization-changed'
import { DRAWN_FOR_FIELD } from '@/presentation/render/forms/form-drawn-mark'
import { pageWithNotice } from './native-post-answer'
import { renderSubmissionErrorHtml } from './submission-error-page'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { Context } from 'hono'

/** The person whose form names a page drawn in another organisation than hers now, and which, if it does. */
const senderFromAnother = (
  c: Context,
  named: unknown
): { readonly session: UserSession; readonly drawnIn: DrawnIn } | undefined => {
  const session = getSessionContext(c)
  if (typeof named !== 'string' || c.req.header(DRAWN_FOR_HEADER) !== undefined) return undefined
  if (session === undefined || isKeySession(session)) return undefined
  const drawnIn = drawnInAnotherOrganization(c, named)
  return drawnIn === undefined ? undefined : { session, drawnIn }
}

/**
 * The answers `body` holds, without the field naming the form's page; or, sent
 * from a page drawn in another organisation, the `409` that stands for them. A
 * `body` that is an answer already is handed on.
 */
export const answersOfPageDrawnHere = async (
  c: Context,
  drawn: { readonly app: App; readonly form: Readonly<Form>; readonly isJsonClient: boolean },
  body: Record<string, unknown> | Response
): Promise<Record<string, unknown> | Response> => {
  const { app, form, isJsonClient } = drawn
  if (body instanceof Response || !servesOrganizations(app)) return body
  const { [DRAWN_FOR_FIELD]: named, ...answers } = body
  const sender = senderFromAnother(c, named)
  if (sender === undefined) return answers
  const now = organizationsOfDrawnPage(app, sender.session, sender.drawnIn)
  if (isJsonClient) return answerOrganizationChanged(c, app, now)
  const typed = withRichTextAnswersDrawnBack(app, form, withoutIdempotencyField(answers))
  const posted = { formName: form.name, answers: withoutPasswordAnswers(form, typed) }
  return answerOrganizationChanged(c, app, now, async (words) => {
    const page = await pageWithNotice(c, posted, () => words)
    const html = page?.html ?? renderSubmissionErrorHtml(words, '409 — organization changed')
    return c.html(html, 409, { ...page?.headers, 'Cache-Control': 'private, no-store' })
  })
}
