/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Invite links (`auth.inviteLinks`) over HTTP:
 *
 *   POST   /api/auth/invite-links       create one (201 `{ link, url }`, the address shown once)
 *   GET    /api/auth/invite-links       list the live links (never an address)
 *   DELETE /api/auth/invite-links/:id   revoke one
 *   GET    /invite/:secret              the link's page: writes nothing
 *   POST   /invite/:secret              ask for an invitation to an address (202 whatever the address)
 *
 * WHO CALLS the API routes is resolved here, from the credential the request
 * carries, as the access-request routes resolve it: a session cookie is a
 * person (an impersonation flagged), an API key alone is its owner and may
 * only list, an `Authorization` header is no credential, and a caller the
 * account gate held back is no caller. Every refusal of who is calling is the
 * `404` every unknown route answers. An app that does not declare
 * `auth.inviteLinks` answers `404` everywhere.
 *
 * The link's page and its answers carry `Cache-Control: no-store` and
 * `Referrer-Policy: no-referrer` (the secret is in the address) and load
 * nothing. A dead link (unknown, expired, revoked, used up) is one fixed `404`
 * page, the same on `GET` and `POST`.
 */

import { Effect } from 'effect'
import { Invitations as InvitationsService } from '@/application/ports/services/invitations'
import {
  createInviteLink,
  listInviteLinks,
  revokeInviteLink,
  type InviteLinkAnswer,
  type InviteLinkCaller,
} from '@/application/use-cases/auth/invite-link-programs'
import {
  askThroughInviteLink,
  openInviteLink,
  type InviteLinkPageAnswer,
} from '@/application/use-cases/auth/invite-link-redeem'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { escapeHtmlAttribute, escapeHtmlText } from '@/domain/kernel/sanitize/html-escaping'
import {
  createInviteLinkBodySchema,
  inviteLinkCreatedSchema,
  inviteLinkListSchema,
  inviteLinkRedeemedSchema,
  inviteLinkRevokedSchema,
} from '@/domain/models/api/auth/invite-links'
import { sessionAdmitsSurface } from '@/domain/models/app/auth/api-key-scope-service'
import { INVITE_LINK_PATH_PREFIX } from '@/domain/models/app/auth/invite-links-service'
import { displayNameOf } from '@/domain/models/app/display-name-service'
import { logError } from '@/infrastructure/logging/logger'
import { getRequestRateLimitKey } from '@/presentation/api/middleware/client-ip'
import { resolvesKeyThroughLibrary } from '@/presentation/api/middleware/request-credential'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { answerFailures, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import { validateRequest } from '@/presentation/api/runtime/validate-request'
import type { InvitationServices } from '@/application/ports/contracts/invitation-services'
import type { InviteLinkRow } from '@/application/ports/repositories/auth/invite-link-repository'
import type { ApiKeyScopeAnswer } from '@/domain/models/api/auth/api-keys'
import type { App } from '@/domain/models/app'
import type { createAuthInstance } from '@/infrastructure/auth/better-auth/auth'
import type { createEmailHandlers } from '@/infrastructure/auth/better-auth/email-handlers'
import type { Context, Hono } from 'hono'

const BASE_PATH = '/api/auth/invite-links'

/** What every invite-link program needs: the request's services. */
type Requirements = Effect.Services<Parameters<typeof runHandlerEffect>[1]>

/** What the routes are built with. */
interface InviteLinkRouteDeps {
  readonly authInstance: Readonly<ReturnType<typeof createAuthInstance>>
  readonly app: App
  readonly emailHandlers: Readonly<ReturnType<typeof createEmailHandlers>>
  readonly invitations: InvitationServices
}

/** The session a request carries, as far as these routes read it. */
interface SessionEnvelope {
  readonly user?: { readonly id?: string; readonly isAnonymous?: boolean | null }
  readonly session?: {
    readonly impersonatedBy?: string | null
    readonly signInMethod?: string | null
    readonly apiKeyScope?: ApiKeyScopeAnswer
  }
}

/**
 * The account a session names; a guest account creates no link, and a key
 * minted for other surfaces than the API is no credential here, so neither
 * names anybody.
 */
const callerIdOf = (found: SessionEnvelope | null): string | undefined =>
  found?.user?.isAnonymous === true || !sessionAdmitsSurface(found?.session, 'api')
    ? undefined
    : found?.user?.id

/** The caller, or `undefined` for no usable credential (see the module header). */
const resolveCaller = async (
  c: Context,
  deps: InviteLinkRouteDeps
): Promise<InviteLinkCaller | undefined> => {
  // A bearer session token or an OAuth access token is answered as no credential.
  if ((c.req.header('authorization') ?? '') !== '') return undefined
  const found = await deps.authInstance.api
    .getSession({ headers: c.req.raw.headers })
    .then((session) => session as SessionEnvelope | null)
    .catch((error: unknown) => {
      // A session that cannot be read is no session: the caller is answered as nobody.
      logError('[auth] an invite-link route could not read the session', error)
      return null
    })
  const id = callerIdOf(found)
  if (found === null || id === undefined) return undefined
  const impersonatedBy = found.session?.impersonatedBy
  return {
    id,
    role: undefined,
    signInMethod: found.session?.signInMethod,
    credential: resolvesKeyThroughLibrary(c) ? 'api-key' : 'session',
    impersonated: typeof impersonatedBy === 'string' && impersonatedBy !== '',
  }
}

/** The caller with her role, read as every permission check reads it. */
const withRole = (caller: InviteLinkCaller, app: App) =>
  getUserRole(caller.id, app).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[auth] an invite-link caller role could not be read', cause))
    ),
    // effect-swallow: logged above; a caller whose role cannot be read holds no role, so she creates and lists nothing.
    Effect.orElseSucceed(() => undefined),
    Effect.map((role): InviteLinkCaller => ({ ...caller, role }))
  )

/** A link as the API shows it: never its secret or its address. */
const shownLink = (link: InviteLinkRow) => ({
  id: link.id,
  role: link.role,
  creatorId: link.creatorId,
  maxUses: link.maxUses,
  uses: link.uses,
  allowedEmailDomains: [...link.allowedEmailDomains],
  createdAt: link.createdAt.toISOString(),
  expiresAt: link.expiresAt.toISOString(),
})

/** The HTTP answer for an API road's answer. */
const toResponse = (c: Context, answer: InviteLinkAnswer): Response => {
  switch (answer.status) {
    case 'not-found':
      return notFound(c)
    case 'refused':
      return c.json({ success: false, message: answer.message, code: 'VALIDATION_ERROR' }, 400)
    case 'too-many':
      return c.json(
        {
          success: false,
          message: 'You hold the most live invite links allowed. Revoke one first.',
          code: 'RATE_LIMITED',
        },
        429
      )
    case 'created':
      return shapedJson(
        c,
        { link: shownLink(answer.link), url: answer.url },
        inviteLinkCreatedSchema,
        201
      )
    case 'listed':
      return shapedJson(c, { items: answer.items.map(shownLink) }, inviteLinkListSchema)
    case 'revoked':
      return shapedJson(c, { success: true }, inviteLinkRevokedSchema)
  }
}

/** Run one API route's program for the resolved caller, every failure answered sanitized. */
const run = async (
  c: Context,
  deps: InviteLinkRouteDeps,
  program: (caller: InviteLinkCaller) => Effect.Effect<InviteLinkAnswer, unknown, Requirements>
): Promise<Response> => {
  const caller = await resolveCaller(c, deps)
  if (caller === undefined) return notFound(c)
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        return toResponse(c, yield* program(yield* withRole(caller, deps.app)))
      })
    )
  )
}

/** `POST /api/auth/invite-links`: the caller first, then the body she sent. */
const createHandler = (deps: InviteLinkRouteDeps) => async (c: Context) => {
  if ((await resolveCaller(c, deps)) === undefined) return notFound(c)
  const body = await validateRequest(c, createInviteLinkBodySchema)
  if (!body.success) return body.response
  return run(c, deps, (caller) => createInviteLink({ app: deps.app, caller, body: body.data }))
}

// ── The link's page ───────────────────────────────────────────────────────────

/** The headers every page answer carries: never cached, never leaking the address, nothing loaded. */
const PAGE_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
}

const STYLE =
  'body{font-family:system-ui,sans-serif;max-width:420px;margin:4rem auto;padding:0 1rem}label{display:block;margin-top:1rem}input{display:block;width:100%;box-sizing:border-box;padding:.5rem;margin-top:.25rem}button{margin-top:1rem;padding:.6rem 1rem}'

const page = (title: string, body: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><title>${escapeHtmlText(title)}</title><style>${STYLE}</style></head><body><main><h1>${escapeHtmlText(title)}</h1>${body}</main></body></html>`

/** The one page a dead link shows, whatever made it dead. */
const DEAD_PAGE = page(
  'This invite link is no longer valid.',
  '<p>This invite link is no longer valid. Ask the person who shared it for a new one.</p>'
)

/** The label a role is shown by on the page: its own when it has one in plain words. */
const roleLabelOf = (app: App, role: string): string => {
  const label = (app.auth?.roles ?? []).find((entry) => entry.name === role)?.label
  return typeof label === 'string' && !label.startsWith('$t:') ? label : role
}

/** The page of a live link: the app, the role, an address field and one button. */
const openPage = (app: App, role: string, path: string): string => {
  const name = displayNameOf(app)
  return page(
    `Join ${name}`,
    `<p>You are invited to join <strong>${escapeHtmlText(name)}</strong> as <strong>${escapeHtmlText(roleLabelOf(app, role))}</strong>.</p><p>Enter your email address: we will send you an invitation there.</p><form method="post" action="${escapeHtmlAttribute(path)}"><label for="email">Email address</label><input id="email" name="email" type="email" autocomplete="email" required><button type="submit">Send me an invitation</button></form>`
  )
}

/** The page a form post answers once the address was taken. */
const SENT_PAGE = page(
  'Check your inbox',
  '<p>If this address can join, an email is on its way. Open it to finish.</p>'
)

/** The longest body an ask posts: one address, with room. */
const MAX_BODY_BYTES = 4096

/** Whether the ask came from the page's form rather than a script. */
const isFormPost = (c: Context): boolean =>
  (c.req.header('content-type') ?? '').includes('application/x-www-form-urlencoded')

/** The address an ask carries, from a JSON body or the page's form. */
const askedBody = async (c: Context): Promise<Readonly<Record<string, unknown>>> => {
  const text = await c.req.text().catch(() => '')
  if (text.length > MAX_BODY_BYTES) return {}
  if (isFormPost(c)) return { email: new URLSearchParams(text).get('email') ?? undefined }
  // A body that is not JSON carries no address.
  const parsed = parseJsonText(text)
  return typeof parsed === 'object' && parsed !== null
    ? (parsed as Readonly<Record<string, unknown>>)
    : {}
}

/** The HTTP answer for a page road's answer: a page for the form, JSON for a script. */
const pageResponse = (c: Context, app: App, answer: InviteLinkPageAnswer): Response => {
  const form = isFormPost(c)
  switch (answer.status) {
    case 'not-found':
      return c.html(DEAD_PAGE, 404, PAGE_HEADERS)
    case 'open':
      return c.html(openPage(app, answer.role, c.req.path), 200, PAGE_HEADERS)
    case 'refused':
      return form
        ? c.html(
            page('This address cannot join', `<p>${escapeHtmlText(answer.message)}</p>`),
            400,
            PAGE_HEADERS
          )
        : c.json(
            { success: false, message: answer.message, code: 'VALIDATION_ERROR' },
            400,
            PAGE_HEADERS
          )
    case 'too-many':
      return form
        ? c.html(page('Too many attempts', '<p>Try again later.</p>'), 429, PAGE_HEADERS)
        : c.json(
            {
              success: false,
              message: 'Too many attempts. Try again later.',
              code: 'RATE_LIMITED',
            },
            429,
            PAGE_HEADERS
          )
    case 'sent':
      return form
        ? c.html(SENT_PAGE, 202, PAGE_HEADERS)
        : shapedJson(c, { status: 'sent' as const }, inviteLinkRedeemedSchema, 202)
  }
}

/** Run one page road. */
const runPage = (
  c: Context,
  deps: InviteLinkRouteDeps,
  program: Effect.Effect<InviteLinkPageAnswer, unknown, Requirements>
): Promise<Response> =>
  runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.map(program, (answer) => {
        const response = pageResponse(c, deps.app, answer)
        // The same headers on every answer of the page road, JSON included.
        Object.entries(PAGE_HEADERS).forEach(([name, value]) => response.headers.set(name, value))
        return response
      })
    )
  )

/**
 * Chain the invite-link routes ahead of the auth library's catch-all and the
 * pages; an app that does not declare `auth.inviteLinks` gets none of them.
 */
export const chainInviteLinkRoutes = (
  honoApp: Readonly<Hono>,
  deps: Omit<InviteLinkRouteDeps, 'invitations'> & {
    readonly invitations: InvitationServices | undefined
  }
): Readonly<Hono> => {
  const { invitations } = deps
  if (deps.app.auth?.inviteLinks === undefined || invitations === undefined) return honoApp
  const full: InviteLinkRouteDeps = { ...deps, invitations }
  return honoApp
    .post(BASE_PATH, createHandler(full))
    .get(BASE_PATH, (c) => run(c, full, (caller) => listInviteLinks({ app: full.app, caller })))
    .delete(`${BASE_PATH}/:id`, (c) =>
      run(c, full, (caller) =>
        revokeInviteLink({ app: full.app, caller, id: c.req.param('id') ?? '' })
      )
    )
    .get(`${INVITE_LINK_PATH_PREFIX}/:secret`, (c) =>
      runPage(c, full, openInviteLink({ app: full.app, secret: c.req.param('secret') ?? '' }))
    )
    .post(`${INVITE_LINK_PATH_PREFIX}/:secret`, async (c) => {
      const body = await askedBody(c)
      return runPage(
        c,
        full,
        askThroughInviteLink({
          app: full.app,
          secret: c.req.param('secret') ?? '',
          body,
          clientKey: getRequestRateLimitKey(c),
          mailer: full.emailHandlers,
        }).pipe(Effect.provideService(InvitationsService, full.invitations))
      )
    })
}
