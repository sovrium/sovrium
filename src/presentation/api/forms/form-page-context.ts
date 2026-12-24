/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a standalone form page reads of its request before it renders: the
 * prefill context, and the form as its caller may see it.
 */

import { Effect } from 'effect'
import { findUserEmailById } from '@/application/use-cases/auth/find-user-email'
import { withServedOptionStock } from '@/application/use-cases/forms/submit-form-ledger'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { resolveRequestBaseUrl } from '@/presentation/api/runtime/request-origin'
import { readRequestQuery } from '@/presentation/api/runtime/request-query'
import { formForReader } from '@/presentation/render/forms/form-ref-readers'
import { offerAnswerCopy } from './answer-copy-request'
import { asDraftPreview } from './draft-form-gate'
import { awaitForm } from './form-program'
import type { FormRequestSession } from './access-gate'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { ReadTableAsCaller } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { Context } from 'hono'

/**
 * Assemble the render-time prefill context from the request: all URL query
 * params back `$query.<name>`, and the authenticated user (when a session
 * is present) backs `$user.<prop>`. Anonymous requests yield `user:
 * undefined` so `$user.*` references resolve to empty rather than leaking
 * the literal token.
 */
export const buildPrefillContext = (
  c: Context
): Effect.Effect<
  {
    readonly query: Readonly<Record<string, string>>
    readonly user?: Readonly<Record<string, unknown>>
    readonly origin: string
  },
  never,
  AuthRepository
> => {
  const query = readRequestQuery(c)
  // The host the request arrived on: a sharing image is sent as a full address on it.
  const origin = resolveRequestBaseUrl(c)
  const session = getSessionContext(c)
  if (!session) return Effect.succeed({ query, origin })
  // Hydrate the user record with the email address so `$user.email` prefills
  // resolve to the session user's email at render time.
  // A missing email (auth lookup failure) leaves the entry to render empty
  // rather than leaking the literal `$user.email` token (S1).
  return Effect.map(findUserEmailById(session.userId), (email) => ({
    query,
    origin,
    user: email !== undefined ? { id: session.userId, email } : { id: session.userId },
  }))
}

/**
 * The form as this request's caller may see it — narrowed exactly as the same
 * form embedded in a page is (`formForReader`), from the table API's answer for
 * her: a field she may not read is left out, and on a table answering her no
 * permission map, every field she may neither read nor write. The form as
 * declared on a table it does not declare, or where no reader was injected.
 *
 * The form as declared, too, in an app without `auth`: nothing of a record
 * reaches its visitor through it. It carries no row of its table; its
 * choices are the rows the related table's read rule admits her
 * (`resolve-form-option-sources.ts`), labelled from columns checked at load
 * to be open to every reader (`form-option-source-validation.ts`). What it
 * keeps is the fields its author declared on it, which are what it writes.
 */
export const formForCaller = (
  c: Context,
  app: App,
  form: Readonly<Form>,
  ctx: {
    readonly session: FormRequestSession | undefined
    readonly read: ((c: Context) => ReadTableAsCaller) | undefined
  }
): Effect.Effect<Readonly<Form>, never, AuthRepository> =>
  Effect.flatMap(formForTableReader(c, app, form, ctx), (shown) =>
    // The copy of the answers is offered only to a signed-in respondent whose address is confirmed.
    offerAnswerCopy(shown, ctx.session)
  )

/**
 * The form as this caller is served it on its page: narrowed to what she may
 * read, an admin's draft preview marked, and an option that runs out drawn
 * with what it has left, read on this request.
 */
export const servedFormFor = (
  c: Context,
  app: App,
  form: Readonly<Form>,
  ctx: {
    readonly session: FormRequestSession | undefined
    readonly read: ((c: Context) => ReadTableAsCaller) | undefined
    readonly activeLang: string | undefined
  }
) =>
  formForCaller(c, app, form, ctx).pipe(
    Effect.map((caller) => asDraftPreview(caller, app, ctx.activeLang)),
    Effect.flatMap(withServedOptionStock)
  )

/** The form narrowed to the fields its caller may read of its table (`formForCaller`). */
const formForTableReader = (
  c: Context,
  app: App,
  form: Readonly<Form>,
  ctx: {
    readonly session: FormRequestSession | undefined
    readonly read: ((c: Context) => ReadTableAsCaller) | undefined
  }
): Effect.Effect<Readonly<Form>> => {
  const { table } = form.submitTo
  const { session, read } = ctx
  if (!app.auth || read === undefined || table === undefined) return Effect.succeed(form)
  if (!(app.tables ?? []).some((candidate) => candidate.name === table)) return Effect.succeed(form)
  const caller = session === undefined ? undefined : { userId: session.userId, role: session.role }
  return Effect.map(
    awaitForm(() => read(c)(app, table, caller)),
    (view) => formForReader(form, app, view)
  )
}
