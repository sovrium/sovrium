/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `GET|POST /api/automations/approvals/email` — the Approve and Reject links an
 * approval email carries (`approval-email.ts`).
 *
 * `GET ?token=` decides NOTHING: it shows the request with one button, so a
 * mail scanner or a link preview that fetches every link approves nothing.
 * Only the `POST` that button sends, with the token as a form field, decides —
 * no session needed, the token is the recipient's proof. A cross-site page can
 * only post a token it already holds, so the token itself is what stops a
 * forged request; nothing a cross-site `GET` reaches can decide.
 *
 * Both answers carry `Cache-Control: no-store` and `Referrer-Policy:
 * no-referrer` (the token is in the address), load nothing from anywhere, and
 * are counted against a per-address budget. A token that does not open, names
 * nothing, or whose recipient may no longer answer is `404`, exactly as a
 * request that does not exist; a request already decided is `409` with its
 * status. The token never reaches a log.
 *
 * The link answers for its RECIPIENT: no session is read here, and the account
 * gate passes this path untouched. The recipient is judged against the app's
 * account rules by the use-case, with the client address resolved here from
 * the connection (`getRequestClientIp`, `TRUSTED_PROXY_HOPS`), never from a
 * header the gate may have written.
 */

import { Effect } from 'effect'
import { APPROVAL_EMAIL_PATH } from '@/application/use-cases/automations/approval-email'
import {
  decideApprovalByEmail,
  previewApprovalByEmail,
  type EmailDecisionAnswer,
} from '@/application/use-cases/automations/decide-approval-by-email'
import { escapeHtmlAttribute, escapeHtmlText } from '@/domain/kernel/sanitize/html-escaping'
import { createSlidingWindowLimiter } from '@/infrastructure/process/sliding-window-limiter'
import { getRequestClientIp } from '@/presentation/api/middleware/client-ip'
import { answerFailures, runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import type { App } from '@/domain/models/app'
import type { Context, Hono } from 'hono'

/** Requests one address may make to the decision links per minute. */
export const APPROVAL_EMAIL_RATE_LIMIT = { maxRequests: 30, windowMs: 60_000 }

/** The headers every answer carries: never cached, never leaking the address, nothing loaded. */
const PAGE_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
}

/** A small page, naming nobody, loading nothing. */
const page = (title: string, body: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><title>${escapeHtmlText(title)}</title></head><body><main><h1>${escapeHtmlText(title)}</h1>${body}</main></body></html>`

const verb = (decision: 'approve' | 'reject'): string =>
  decision === 'approve' ? 'Approve' : 'Reject'

/** The confirmation a link opens: the request restated, one button that posts the token. */
const confirmPage = (message: string, decision: 'approve' | 'reject', token: string): string =>
  page(
    `${verb(decision)} this request?`,
    `<p>${escapeHtmlText(message)}</p><form method="post" action="${APPROVAL_EMAIL_PATH}"><input type="hidden" name="token" value="${escapeHtmlAttribute(token)}"><button type="submit">${verb(decision)}</button></form><p>Nothing is decided until you confirm.</p>`
  )

/** The page an answer shows, with its status code. */
const answerPage = (
  answer: EmailDecisionAnswer,
  token: string
): { readonly html: string; readonly status: 200 | 404 | 409 } => {
  switch (answer.kind) {
    case 'confirm':
      return { html: confirmPage(answer.message, answer.decision, token), status: 200 }
    case 'done':
      return answer.decision === 'pending'
        ? {
            html: page(
              'Answer recorded',
              '<p>Your answer is recorded. The request waits for other approvers.</p>'
            ),
            status: 200,
          }
        : {
            html: page(
              answer.decision === 'approved' ? 'Request approved' : 'Request rejected',
              `<p>Your decision is recorded: the request is ${answer.decision}.</p>`
            ),
            status: 200,
          }
    case 'answered':
      return {
        html: page(
          'Already answered',
          '<p>You already answered this request. Nothing changed.</p>'
        ),
        status: 409,
      }
    case 'decided':
      return {
        html: page(
          'Already decided',
          `<p>This request was already decided: it is ${escapeHtmlText(answer.status)}. Nothing changed.</p>`
        ),
        status: 409,
      }
    case 'not-found':
      return {
        html: page('This link does not work', '<p>There is no request for this link.</p>'),
        status: 404,
      }
  }
}

/** The per-address windows, one set per app a server runs. */
const limiters = new WeakMap<object, ReturnType<typeof createSlidingWindowLimiter>>()

/** Whether this request is over the per-address budget, counting it when it is not. */
const overBudget = (c: Context, app: App): boolean => {
  const windows = limiters.get(app) ?? createSlidingWindowLimiter()
  limiters.set(app, windows)
  const key = `approval-email:${getRequestClientIp(c)}`
  const now = Date.now()
  const { maxRequests, windowMs } = APPROVAL_EMAIL_RATE_LIMIT
  if (windows.getRecent(key, windowMs, now).length >= maxRequests) return true
  windows.record(key, { windowMs, maxRequests }, now)
  return false
}

const tooMany = (c: Context): Response =>
  c.html(page('Too many attempts', '<p>Try again in a minute.</p>'), 429, {
    ...PAGE_HEADERS,
    'Retry-After': '60',
  })

/** Answer one link request through `decide`, a refused token as a missing request. */
const answer = (
  c: Context,
  app: App,
  token: string,
  decide: typeof previewApprovalByEmail | typeof decideApprovalByEmail
): Promise<Response> | Response => {
  if (overBudget(c, app)) return tooMany(c)
  if (token === '') {
    const { html, status } = answerPage({ kind: 'not-found' }, token)
    return c.html(html, status, PAGE_HEADERS)
  }
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.map(decide(token, app, getRequestClientIp(c)), (result) => {
        const { html, status } = answerPage(result, token)
        return c.html(html, status, PAGE_HEADERS)
      })
    )
  )
}

/** The longest form body a decision link's confirmation posts: one sealed token, with room. */
const MAX_FORM_BYTES = 4096

/**
 * The token a `POST` carries as its `token` form field; anything else is no
 * token. Read as raw text: the only field is a sealed credential the token
 * check itself validates, so no other shape is ever trusted.
 */
const postedToken = async (c: Context): Promise<string> => {
  const text = await c.req.text().catch(() => '')
  if (text.length > MAX_FORM_BYTES) return ''
  return new URLSearchParams(text).get('token') ?? ''
}

/** Chain the two addresses of an approval email's links. */
export const chainApprovalEmailRoutes = <T extends Hono>(honoApp: T, app: App): T =>
  honoApp
    .get(APPROVAL_EMAIL_PATH, (c) =>
      answer(c, app, c.req.query('token') ?? '', previewApprovalByEmail)
    )
    .post(APPROVAL_EMAIL_PATH, async (c) =>
      answer(c, app, await postedToken(c), decideApprovalByEmail)
    ) as T
