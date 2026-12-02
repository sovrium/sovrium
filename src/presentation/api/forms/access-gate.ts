/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The single form access gate, shared by every route that can reach a form.
 *
 * A form is addressable through more than one doorway: the canonical
 * `GET /forms/:name`, the optional custom `path` alias, the submission
 * endpoint, and the two multi-step endpoints. Each is an independent way in,
 * and each has to make the SAME access decision — a gate that lives in only
 * one handler is a gate the other doorways walk around.
 *
 * This module exists so that decision has exactly one implementation. It is
 * deliberately not copied into the step handlers: a copy is how the next
 * doorway ends up ungated.
 */

import { Effect } from 'effect'
import { findUserAttributesById } from '@/application/use-cases/auth/find-user-attributes'
import { findConfirmedEmail, findUserEmailById } from '@/application/use-cases/auth/find-user-email'
import { getUserGroups } from '@/application/use-cases/tables/user-groups'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { ApiErrorCode } from '@/domain/models/api/error'
import {
  evaluateFormDoor,
  toFormAccessSession,
  type FormAccessDecision,
} from '@/domain/models/app/forms/form-access-flow'
import { withReturnPath } from '@/domain/models/app/pages/page-access-check'
import { errorBody, notFound } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { isDoorUnlocked, type SharedPasswordDoor } from './shared-password-door'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { Context } from 'hono'

/** Session resolved for a form request, with the caller's global role and her groups. */
export interface FormRequestSession {
  readonly userId: string
  readonly role: string
  /** The names of the groups she belongs to, as a `group:` entry names them. */
  readonly groups: readonly string[]
}

/**
 * Resolve the request's session with its global role (`getUserRole`, judged
 * against the roles `app` declares: a name it no longer declares grants
 * nothing) and its group memberships (`getUserGroups`, the read the page and table gates use).
 * A membership read that fails answers no group: a `group:` entry then admits
 * nobody, so a fault can only narrow access, never widen it nor raise an error
 * page. Returns `undefined` for anonymous requests — and also for any request
 * that never passed through `authMiddleware`, which is why the middleware has
 * to be mounted on every route that reaches a form.
 */
export const resolveFormSession = (c: Context, app: Readonly<App>) =>
  Effect.suspend(() => {
    const session = getSessionContext(c)
    if (!session) return Effect.undefined
    return Effect.map(
      Effect.all({
        role: getUserRole(session.userId, app),
        groups: getUserGroups(session.userId),
      }),
      ({ role, groups }): FormRequestSession => ({ userId: session.userId, role, groups })
    )
  })

/**
 * The signed-in visitor a table-backed choice filter resolves
 * `$currentUser.<id|email|role>` and `$currentUser.attributes.<name>` against,
 * or `undefined` for anyone else.
 *
 * One builder for every doorway that serves a form's inputs — the full page
 * and each multi-step fragment — so both offer the same choices. A reference
 * the map does not carry still fails closed in `resolveFormOptionSources`.
 */
export const resolveFormOptionVisitor = (session: FormRequestSession | undefined) =>
  session === undefined
    ? Effect.undefined
    : Effect.map(
        Effect.all({
          email: findUserEmailById(session.userId),
          // The account's values, read fresh, as a row rule reads them.
          attributes: findUserAttributesById(session.userId),
        }),
        ({ email, attributes }): Readonly<Record<string, unknown>> => ({
          id: session.userId,
          role: session.role,
          attributes,
          ...(email !== undefined ? { email } : {}),
        })
      )

/**
 * Evaluate a form's `access.require` for the current request. Returns the
 * resolved session (when present) alongside the access decision so the
 * caller can both gate the request and capture the submitter identity.
 *
 * The app is read for the admin-equivalent role: an `admin` entry in the form's
 * role array admits the app's top role here exactly as it does on the page
 * that embeds the form.
 */
export const evaluateFormAccessForRequest = (
  c: Context,
  form: Readonly<Form>,
  app: Readonly<App>
) =>
  Effect.gen(function* () {
    const session = yield* resolveFormSession(c, app)
    // An email-domain gate reads the account's confirmed address as stored NOW,
    // whatever signed the request in (a cookie, an API key, an OAuth token).
    const confirmedEmail =
      session !== undefined && form.access?.emailDomains !== undefined
        ? yield* findConfirmedEmail(session.userId)
        : undefined
    const door = formPasswordDoor(form)
    return {
      decision: evaluateFormDoor(
        form.access,
        session === undefined
          ? undefined
          : toFormAccessSession({ ...session, confirmedEmail }, app),
        door !== undefined && isDoorUnlocked(c, app, door)
      ),
      session,
    }
  })

/** The shared-password door of a form naming `access.password`, else none. */
export const formPasswordDoor = (form: Readonly<Form>): SharedPasswordDoor | undefined =>
  form.access?.password === undefined
    ? undefined
    : { key: `form:${form.name}`, password: form.access.password }

/**
 * Render a minimal HTML 401 page for an access-gated form. The body
 * references the form name and the required access level so the
 * a forms spec assertions (`/feedback/` + `/authenticated/`) match.
 */
export function renderFormUnauthorizedHtml(formName: string, require: string): string {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>401 — authentication required</title></head><body><main class="form-access-denied" data-status="401"><p>Form "${formName}" requires ${require} access.</p></main></body></html>`
}

/**
 * Where a form's page sends a signed-out visitor it refuses: `access.redirectTo`,
 * with the address she asked for as the `redirect` return path, as a page's
 * access rule does. Only for a visitor who has NOT signed in, whatever the gate:
 * a signed-in reader without the role is answered 404, since a redirect would
 * tell her the form exists. Read by the page doorways only; the API and step
 * endpoints keep their status, an API client does not follow a sign-in page.
 */
export const signInOf = (
  c: Context,
  form: Readonly<Form>,
  session: FormRequestSession | undefined
): FormDenialMode => {
  const redirectTo = form.access?.redirectTo
  if (session !== undefined || redirectTo === undefined) return 'html'
  // The way back keeps the address's query (a language, a prefill, an answer kept from an email).
  return { signIn: withReturnPath(redirectTo, `${c.req.path}${new URL(c.req.url).search}`) }
}

/**
 * Response shape a denied caller should receive on a given endpoint: a page,
 * a JSON body, or (a page doorway, for a signed-out visitor) the way to sign in.
 */
export type FormDenialMode = 'html' | 'json' | { readonly signIn: string }

/**
 * Convert a non-allow access decision into its HTTP response, or return
 * `undefined` when the caller is allowed through.
 *
 * One function for every doorway, so the denial semantics cannot drift
 * between them:
 *
 *   - `require: 'authenticated'` denial → **401** (an auth challenge: "log
 *     in to use this")
 *   - role denial, including an anonymous caller hitting a role gate →
 *     **404**, never 403.
 *   - a page doorway's `{ signIn }` (`signInOf`): a signed-out visitor refused
 *     by a form naming `access.redirectTo` → **302** to sign in. S1 anti-enumeration: a role-restricted form must
 *     not be discoverable by the very users it excludes, and a 403 would
 *     confirm it exists.
 *
 * `Promise<Response>` rides in the return union because Hono's `c.html`
 * is typed for streaming (async) bodies; every caller is an async handler
 * that awaits it on return.
 */
export function denyFormAccess(
  c: Context,
  formName: string,
  decision: FormAccessDecision,
  mode: FormDenialMode
): Response | Promise<Response> | undefined {
  if (decision.kind === 'allow') return undefined
  // Locked behind its password: every doorway but the page's prompt answers as an
  // unknown form would, and stores nothing (the page doorway draws the prompt first).
  if (decision.kind === 'locked')
    return mode === 'json' ? notFound(c, 'No such form') : c.notFound()
  if (typeof mode === 'object') return c.redirect(mode.signIn, 302)
  if (decision.kind === 'not-found') {
    return mode === 'json' ? notFound(c, 'No such form') : c.notFound()
  }
  return mode === 'json'
    ? c.json(
        {
          ...errorBody({
            error: 'authentication required',
            message: 'This form requires you to be signed in',
            code: ApiErrorCode.UNAUTHORIZED,
          }),
          form: formName,
          require: decision.require,
        },
        401
      )
    : c.html(renderFormUnauthorizedHtml(formName, decision.require), 401)
}
