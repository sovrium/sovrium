/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `GET|POST /api/auth/access-requests/email`: the Approve and Decline links an
 * approver's email carries.
 *
 * `GET ?token=` decides NOTHING: it shows the request with one button, so a
 * mail scanner or a link preview that fetches every link decides nothing.
 * Only the `POST` that button sends, with the token as a form field, decides;
 * no session is read, the token is the recipient's proof, and the account
 * gate passes this path untouched, so the answer is the same whatever session
 * the browser holds. The recipient is judged by the use-case with the client
 * address resolved here from the connection. A token that does not open, or
 * whose recipient may no longer decide, is `404`, exactly as a request that
 * does not exist; a request already decided is `409`.
 *
 * Every answer carries `Cache-Control: no-store` and `Referrer-Policy:
 * no-referrer` (the token is in the address), loads nothing, and counts against
 * a per-address budget held for the life of this server.
 */

import { Effect } from 'effect'
import { Invitations as InvitationsService } from '@/application/ports/services/invitations'
import {
  decideAccessRequestByLink,
  previewAccessRequestByLink,
  type AccessRequestLinkAnswer,
} from '@/application/use-cases/auth/access-request-decision'
import { escapeHtmlAttribute, escapeHtmlText } from '@/domain/kernel/sanitize/html-escaping'
import { ACCESS_REQUEST_EMAIL_PATH } from '@/domain/models/app/auth/access-requests-service'
import { createSlidingWindowLimiter } from '@/infrastructure/process/sliding-window-limiter'
import { getRequestClientIp } from '@/presentation/api/middleware/client-ip'
import { answerFailures, runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import {
  afterDecision,
  type AccessRequestRequirements,
  type AccessRequestRouteDeps,
} from './access-request-route-deps'
import type { LiveConnections } from '@/application/ports/services/live-connections'
import type { Context, Hono } from 'hono'

/** Requests one address may make to the decision links per minute. */
const LINK_RATE_LIMIT = { maxRequests: 30, windowMs: 60_000 }

/** The headers every link answer carries: never cached, never leaking the address, nothing loaded. */
const PAGE_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
}

const page = (title: string, body: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><title>${escapeHtmlText(title)}</title></head><body><main><h1>${escapeHtmlText(title)}</h1>${body}</main></body></html>`

const verb = (decision: 'approve' | 'decline'): string =>
  decision === 'approve' ? 'Approve' : 'Decline'

/** The page a link answer shows, with its status code. */
const linkPage = (
  answer: AccessRequestLinkAnswer,
  token: string
): { readonly html: string; readonly status: 200 | 400 | 404 | 409 | 503 } => {
  switch (answer.kind) {
    case 'confirm':
      return {
        html: page(
          `${verb(answer.decision)} this request?`,
          `<p>${escapeHtmlText(answer.message)}</p><form method="post" action="${ACCESS_REQUEST_EMAIL_PATH}"><input type="hidden" name="token" value="${escapeHtmlAttribute(token)}"><button type="submit">${verb(answer.decision)}</button></form><p>Nothing is decided until you confirm.</p>`
        ),
        status: 200,
      }
    case 'done':
      return {
        html: page(
          answer.decision === 'approved' ? 'Request approved' : 'Request declined',
          `<p>Your decision is recorded: the request is ${answer.decision}.</p>`
        ),
        status: 200,
      }
    case 'decided':
      return {
        html: page('Already decided', '<p>This request was already decided. Nothing changed.</p>'),
        status: 409,
      }
    case 'not-carried-out':
      return {
        html: page(
          'The request could not be approved',
          `<p>${escapeHtmlText(answer.message)}</p><p>The request is still pending: nothing was approved and nobody was told.</p>`
        ),
        status: answer.status,
      }
    case 'not-found':
      return {
        html: page('This link does not work', '<p>There is no request for this link.</p>'),
        status: 404,
      }
  }
}

/** The longest form body a confirmation posts: one sealed token, with room. */
const MAX_FORM_BYTES = 4096

/** The token a confirmation `POST` carries as its only form field. */
const postedToken = async (c: Context): Promise<string> => {
  const text = await c.req.text().catch(() => '')
  if (text.length > MAX_FORM_BYTES) return ''
  return new URLSearchParams(text).get('token') ?? ''
}

/** The per-address budget of the decision links, held for the life of this server. */
const linkBudget = () => {
  const windows = createSlidingWindowLimiter()
  return (c: Context): boolean => {
    const key = `access-request-link:${getRequestClientIp(c)}`
    const now = Date.now()
    const recent = windows.getRecent(key, LINK_RATE_LIMIT.windowMs, now)
    if (recent.length >= LINK_RATE_LIMIT.maxRequests) return true
    windows.record(key, LINK_RATE_LIMIT, now)
    return false
  }
}

/** What a link answers: a preview on `GET`, the decision on `POST`. */
const linkProgram = (
  deps: AccessRequestRouteDeps,
  token: string,
  address: string,
  decide: boolean
): Effect.Effect<AccessRequestLinkAnswer, unknown, AccessRequestRequirements> =>
  decide
    ? Effect.flatMap(
        decideAccessRequestByLink(token, deps.app, address, deps.emailHandlers),
        (decided): Effect.Effect<AccessRequestLinkAnswer, never, LiveConnections> =>
          'settled' in decided && decided.settled !== undefined
            ? Effect.as(afterDecision(deps, decided.settled), decided.answer)
            : Effect.succeed(decided.answer)
      )
    : previewAccessRequestByLink(token, deps.app, address)

/** Chain the decision-link routes, with a per-address budget kept for this server. */
export const chainAccessRequestLinkRoutes = (
  honoApp: Readonly<Hono>,
  deps: AccessRequestRouteDeps
): Readonly<Hono> => {
  const overBudget = linkBudget()
  const answer = (c: Context, token: string, decide: boolean): Promise<Response> | Response => {
    if (overBudget(c)) {
      const busy = page('Too many attempts', '<p>Try again in a minute.</p>')
      return c.html(busy, 429, { ...PAGE_HEADERS, 'Retry-After': '60' })
    }
    if (token === '') {
      const { html, status } = linkPage({ kind: 'not-found' }, token)
      return c.html(html, status, PAGE_HEADERS)
    }
    const program = linkProgram(deps, token, getRequestClientIp(c), decide)
    return runHandlerEffect(
      c,
      answerFailures(
        c,
        Effect.map(program, (linkAnswer) => {
          const { html, status } = linkPage(linkAnswer, token)
          return c.html(html, status, PAGE_HEADERS)
        }).pipe(Effect.provideService(InvitationsService, deps.invitations))
      )
    )
  }
  return honoApp
    .get(ACCESS_REQUEST_EMAIL_PATH, (c) => answer(c, c.req.query('token') ?? '', false))
    .post(ACCESS_REQUEST_EMAIL_PATH, async (c) => answer(c, await postedToken(c), true))
}
