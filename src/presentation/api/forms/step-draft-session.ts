/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which step draft a request continues, and how its carrier travels.
 *
 * A multi-step form keeps the answers of its earlier steps in a server-side
 * draft (`./step-draft-store.ts`). Two carriers name it:
 *
 *   1. The `X-Sovrium-Form-Draft` request header, which the form's own script
 *      sends back on every step request and on the submission. It is read
 *      FIRST. Every step answer hands the token back in the same response
 *      header, so the script never depends on a cookie: inside a frame on
 *      another site a browser neither keeps nor sends a `SameSite=Lax` cookie.
 *      A header, never an address, so the token reaches no access log, no
 *      `Referer` and no browser history.
 *   2. The `sovrium_form_draft` cookie, kept for a caller walking the steps
 *      without the script. HttpOnly + SameSite=Lax + a 30-minute max-age, so a
 *      draft is not stranded for someone else on a shared workstation.
 *
 * The step requests are same-origin requests from the form's own page, inside
 * the frame as on the form's own address, so no cross-origin header allowance
 * is needed for either header direction.
 *
 * A draft belongs to the sign-in state that wrote it: an account, or signed
 * out. The draft a carrier names is keyed by both, so on a shared browser a
 * second account (or a signed-out visitor after her) opens the form as on a
 * first visit, with its own prefetched values, and never reads the answers
 * the first one advanced through. Signing back in reaches her draft again
 * while it lives. Somebody working for several organisations has one in each.
 */

import { getCookie, setCookie } from 'hono/cookie'
import { publishedReach } from '@/infrastructure/logging/request-effect'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import {
  consumeDraft,
  consumeDraftToken,
  draftTokenFor,
  generateDraftSessionId,
  sessionOfDraftToken,
} from './step-draft-store'
import type { Context } from 'hono'

const DRAFT_COOKIE_NAME = 'sovrium_form_draft'
const DRAFT_COOKIE_MAX_AGE_SECONDS = 30 * 60 // 30 minutes

/** The header carrying a step draft's token, both ways. */
export const DRAFT_TOKEN_HEADER = 'X-Sovrium-Form-Draft'

/** Between a carrier's session id and the sign-in state its draft belongs to. */
const OWNER_SEPARATOR = '\u0001'

/** The sign-in state of this request, as a draft is keyed by it. */
const draftOwnerOf = (c: Context): string => {
  const userId = getSessionContext(c)?.userId
  if (userId === undefined) return 'signed-out'
  const reach = publishedReach(c)
  return reach?.kind === 'one' ? `account:${userId}:${reach.organizationId}` : `account:${userId}`
}

/**
 * The draft session this request already names for `formName`, under its own
 * sign-in state: its token when the token was handed out under that state,
 * else its cookie.
 */
export const draftSessionOf = (c: Context, formName: string): string | undefined => {
  const owned = `${OWNER_SEPARATOR}${draftOwnerOf(c)}`
  const byToken = sessionOfDraftToken(c.req.header(DRAFT_TOKEN_HEADER), formName)
  if (byToken !== undefined && byToken.endsWith(owned)) return byToken
  const cookie = getCookie(c, DRAFT_COOKIE_NAME)
  return typeof cookie === 'string' && cookie.length > 0 ? `${cookie}${owned}` : undefined
}

/**
 * Read or create the draft session a step request continues on `formName`,
 * and hand its token back in the response header. The cookie is set lazily,
 * so a GET that lands on the form before any advance creates no empty draft.
 * A response carrying a token is `no-store`: no cache between the form and the
 * engine keeps one, nor hands it to the next visitor asking for the same step.
 */
export function ensureDraftSession(c: Context, formName: string): string {
  const sessionId =
    draftSessionOf(c, formName) ?? `${openDraftSession(c)}${OWNER_SEPARATOR}${draftOwnerOf(c)}`
  c.header(DRAFT_TOKEN_HEADER, draftTokenFor(sessionId, formName))
  c.header('Cache-Control', 'private, no-store')
  return sessionId
}

const openDraftSession = (c: Context): string => {
  const fresh = generateDraftSessionId()
  setCookie(c, DRAFT_COOKIE_NAME, fresh, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: DRAFT_COOKIE_MAX_AGE_SECONDS,
  })
  return fresh
}

/**
 * After an accepted submission, forget the draft the request named, by its
 * token or, without one, by its cookie under the request's own sign-in state,
 * and the token of that draft: the next submission from the same browser
 * starts from nothing.
 */
export const consumeStepDraft = (c: Context, formName: string): void => {
  // The token the request carried opens nothing any more, whoever it was handed to.
  consumeDraftToken(c.req.header(DRAFT_TOKEN_HEADER), formName)
  const sessionId = draftSessionOf(c, formName)
  if (sessionId !== undefined) consumeDraft(sessionId, formName)
}
