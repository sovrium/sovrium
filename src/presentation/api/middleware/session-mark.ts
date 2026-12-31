/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The session mark: a second cookie that follows the session cookie, so a
 * page's scripts can tell at once whether the browser still holds the session
 * a page kept in the tab's memory was drawn under.
 *
 * The session cookie is `HttpOnly`: the page cannot read it, and a sign-in, a
 * sign-out or an expiry made by a request the tab never saw changes it without
 * a word. The mark changes with it. Its value is a keyed digest of the session
 * token, under a secret derived from the auth secret for this purpose alone:
 * the same for the whole life of one session, different for every session,
 * impossible to compute or turn back into the session without the secret. It
 * is not a credential, and no route reads it as one.
 *
 * Two ways it is written, both here, on the way out of every answer:
 *
 *  - an answer that sets the session cookie sets the mark beside it, for the
 *    same lifetime (`Max-Age` / `Expires` copied, none for a cookie that ends
 *    with the browser); an answer that clears the session cookie clears it.
 *    Whichever route wrote the cookie (a sign-in by any method, a renewal, a
 *    sign-out, an ended session's redirect), the answer carries the header;
 *  - a page answer names the mark it was drawn under ({@link notePageSessionMark}).
 *    When the request's mark differs (a session older than the mark, a renewal
 *    whose answer the browser never kept, a mark left after the session ended),
 *    the answer puts the right one in place, or clears it. The mark of a page is
 *    computed from the request's own cookie, so it does not depend on the
 *    auth library having answered the request.
 *
 * In an app serving several customer organisations, the mark also says, after a
 * dot, which one its reader works in: another keyed digest, of the
 * organisation, so a switch made in any tab changes the mark as a sign-in does.
 * What a page sends names the mark it was drawn under ({@link DRAWN_FOR_HEADER}),
 * and is compared part by part: the session it was drawn for, and the
 * organisation (`middleware/drawn-organization.ts`).
 *
 * Attributes: `Path=/`, `SameSite=Strict` (`None` only when the session cookie
 * is itself sent cross-site), no `Domain` (host-only), never `HttpOnly` (the
 * page must read it). Under a secure posture (the session
 * cookie is `Secure`) it is `Secure` and named with the `__Host-` prefix, so no
 * other host can set it.
 */

import { createHmac } from 'node:crypto'
import { resolveStorageSigningSecret } from '@/application/use-cases/buckets/signing-secret'
import { decodeRecordId } from '@/domain/kernel/url/record-id-segment'
import { isKeySession } from '@/domain/models/app/auth/api-key-scope-service'
import { SESSION_COOKIE_NAME } from '@/domain/models/app/auth/session-cookie'
import { parseSetCookie } from '@/domain/models/app/auth/session-cookie-rotation-service'
import { publishedReach } from '@/infrastructure/logging/request-effect'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Context, Hono, MiddlewareHandler } from 'hono'

/** The mark's name under a relaxed posture (a loopback bind). */
export const SESSION_MARK_COOKIE = 'sovrium-session-mark'

/** The mark's name under a secure posture: `Secure`, host-only, set by this host alone. */
export const SECURE_SESSION_MARK_COOKIE = `__Host-${SESSION_MARK_COOKIE}`

/** The attribute a page's region (whole document or partial) names the mark it was drawn under with. */
export const SESSION_MARK_ATTRIBUTE = 'data-sovrium-mark'

/**
 * The header a page's own requests name the mark it was drawn under with;
 * spelled again in the browser's `islands/runtime/drawn-session-mark.ts` and
 * `render/scripts/drawn-page-script.ts`.
 */
export const DRAWN_FOR_HEADER = 'X-Sovrium-Drawn-For'

/**
 * The key the marks are derived with: from the server's auth secret, read from
 * the environment of the first request that needs it, under its own label, once.
 */
let markSecret: Buffer | undefined
export const defaultMarkSecret = (c: Context): Buffer =>
  (markSecret ??= createHmac('sha256', resolveStorageSigningSecret(requestEnv(c)))
    .update('sovrium-session-mark')
    .digest())

/** The session token a (decoded) session cookie value holds: the part before its signature. */
const tokenOf = (cookieValue: string): string => cookieValue.split('.')[0] ?? ''

/** A cookie value as the browser compares it: percent-decoded when it decodes. */
const decodedValue = (value: string): string => decodeRecordId(value) ?? value

/** The keyed digest of `tokens` (one token: that session's mark). */
const marksOfTokens = (tokens: readonly string[], secret: Buffer): string =>
  createHmac('sha256', secret).update(tokens.join(' ')).digest('base64url').slice(0, 22)

/**
 * The mark of the session whose cookie holds `cookieValue` (decoded): a keyed
 * digest of the session token, the part before the cookie's signature.
 */
export function sessionMarkOf(cookieValue: string, secret: Buffer): string {
  return marksOfTokens([tokenOf(cookieValue)], secret)
}

/** Between the session's part of a mark and its organisation's: no part holds one. */
const PLACE = '.'

/** `sessionMark`, saying which customer organisation its reader works in; as it is for none. */
export const markWithin = (
  sessionMark: string,
  organizationId: string | undefined,
  secret: Buffer
): string =>
  sessionMark === '' || organizationId === undefined
    ? sessionMark
    : `${sessionMark}${PLACE}${marksOfTokens(['organization', organizationId], secret)}`

/** The two parts of a mark a page names; the second is absent for a page drawn in no organisation. */
export const partsOf = (mark: string): readonly [string, string | undefined] => {
  const [session = '', organization] = mark.split(PLACE)
  return [session, organization]
}

/** A cookie name without the browser-enforced prefix it may carry. */
const baseName = (name: string): string => name.replace(/^__(?:Secure|Host)-/, '')

const isMarkName = (name: string): boolean =>
  name === SESSION_MARK_COOKIE || name === SECURE_SESSION_MARK_COOKIE

/** The marks a `Cookie` header carries, with the name each one is held under. */
const marksIn = (
  cookieHeader: string | undefined
): readonly { readonly name: string; readonly value: string }[] =>
  (cookieHeader ?? '').split(';').flatMap((pair) => {
    const separator = pair.indexOf('=')
    const name = pair.slice(0, Math.max(0, separator)).trim()
    return separator !== -1 && isMarkName(name)
      ? [{ name, value: pair.slice(separator + 1).trim() }]
      : []
  })

/**
 * The mark's `SameSite`: `Strict`, unless the session cookie itself is sent
 * cross-site (a front-end on another site signing in with credentialed
 * requests). A browser refuses a `Strict` cookie set by an answer to such a
 * request, so a sign-in or sign-out made there would leave the mark of the
 * session before it in place; the mark then travels as the session cookie does.
 */
const sameSiteOf = (crossSite: boolean): string => `SameSite=${crossSite ? 'None' : 'Strict'}`

/** The `Set-Cookie` header that sets the mark to `value`, with `lifetime` copied from the session cookie. */
const setMark = (
  value: string,
  secure: boolean,
  lifetime: readonly string[],
  crossSite = false
): string =>
  [
    `${secure ? SECURE_SESSION_MARK_COOKIE : SESSION_MARK_COOKIE}=${value}`,
    'Path=/',
    ...lifetime,
    sameSiteOf(crossSite),
    ...(secure ? ['Secure'] : []),
  ].join('; ')

/** The `Set-Cookie` header that clears the mark held under `name`. */
const clearMark = (name: string, crossSite = false): string =>
  [
    `${name}=`,
    'Path=/',
    'Max-Age=0',
    sameSiteOf(crossSite),
    ...(name.startsWith('__') ? ['Secure'] : []),
  ].join('; ')

/** The attributes of a `Set-Cookie` header, trimmed. */
const attributesOf = (header: string): readonly string[] =>
  header
    .split(';')
    .slice(1)
    .map((attribute) => attribute.trim())

/**
 * The mark that follows a `Set-Cookie` of the session cookie: set for its
 * lifetime, or cleared. `known` are the marks this request knows, which say the
 * organisation the session's reader works in.
 */
const followSessionCookie = (
  header: string,
  secret: Buffer,
  known: readonly (string | undefined)[]
): readonly string[] => {
  const entry = parseSetCookie(header)
  const attributes = attributesOf(header)
  const secure =
    /^__(?:Secure|Host)-/.test(entry?.name ?? '') ||
    attributes.some((attribute) => attribute.toLowerCase() === 'secure')
  const name = secure ? SECURE_SESSION_MARK_COOKIE : SESSION_MARK_COOKIE
  // `SameSite=None` is honoured only with `Secure`, as the session cookie carries it.
  const crossSite =
    secure && attributes.some((attribute) => /^samesite\s*=\s*none$/i.test(attribute))
  if (entry === undefined || entry.clears) return [clearMark(name, crossSite)]
  const lifetime = attributes.filter((attribute) => /^(?:max-age|expires)\s*=/i.test(attribute))
  const mark = sessionMarkOf(decodedValue(entry.value), secret)
  // The same session, renewed: its reader works where she did.
  const placed = known.find((one) => one !== undefined && partsOf(one)[0] === mark)
  return [setMark(placed ?? mark, secure, lifetime, crossSite)]
}

/** What decides the mark of one answer. */
export interface MarkInput {
  /** The request's `Cookie` header. */
  readonly requestCookie: string | undefined
  /** Every `Set-Cookie` header the answer carries. */
  readonly responseSetCookies: readonly string[]
  /** The mark a page answer was drawn under (`''` for none), or `undefined` for any other answer. */
  readonly pageMark: string | undefined
  /** The mark of the request's own session, with the organisation it worked in when it was read. */
  readonly requestMark?: string | undefined
}

/** Whether the request's session cookie was set under a secure posture (its name carries the prefix). */
const securePosture = (cookieHeader: string | undefined): boolean =>
  (cookieHeader ?? '')
    .split(';')
    .some(
      (pair) =>
        /^__(?:Secure|Host)-/.test(pair.trim()) &&
        baseName(pair.trim().split('=')[0] ?? '') === SESSION_COOKIE_NAME
    )

/**
 * The `Set-Cookie` headers that keep the mark in step with this answer, or none.
 *
 * An answer writing the session cookie decides (its last write wins). Else a
 * page answer puts its own mark in place when the request held another one,
 * or several, or clears every mark the request held when the page was drawn
 * for nobody. Anything else leaves the mark as it is.
 */
export function markHeadersFor(input: MarkInput, secret: Buffer): readonly string[] {
  const session = input.responseSetCookies.findLast(
    (header) => baseName(parseSetCookie(header)?.name ?? '') === SESSION_COOKIE_NAME
  )
  if (session !== undefined) {
    return followSessionCookie(session, secret, [input.pageMark, input.requestMark])
  }
  if (input.pageMark === undefined) return []
  const held = marksIn(input.requestCookie)
  if (input.pageMark === '') return held.map((mark) => clearMark(mark.name))
  if (held.length === 1 && held[0]?.value === input.pageMark) return []
  const secure = securePosture(input.requestCookie)
  const kept = secure ? SECURE_SESSION_MARK_COOKIE : SESSION_MARK_COOKIE
  return [
    setMark(input.pageMark, secure, []),
    ...held.filter((mark) => mark.name !== kept).map((mark) => clearMark(mark.name)),
  ]
}

/** The mark each page answer was drawn under, by its request's context. */
const pageMarks = new WeakMap<Context, string>()

/** The mark this page answer was drawn under, when its reader works in an organisation. */
export const organizationMarkOf = (c: Context): string | undefined =>
  pageMarks.get(c)?.includes(PLACE) === true ? pageMarks.get(c) : undefined

/** The organisation a page's reader works in, whichever surface the page belongs to. */
const organizationOf = (session: SessionInfo): string | undefined =>
  session.standing?.kind === 'one' ? session.standing.id : undefined

/**
 * Note, for this answer, the mark of the session a page was drawn under (its
 * session cookie, and the organisation its reader works in), `''` for a
 * visitor. Returns it, for the page to name.
 */
export function notePageSessionMark(c: Context, session: SessionInfo | undefined): string {
  if (session !== undefined) return noteWorkingIn(c, organizationOf(session))
  pageMarks.set(c, '')
  return ''
}

/**
 * Note that the caller works in `organizationId` from now on (none when absent):
 * the browser's mark says so, and no page kept from before is shown again.
 */
export function noteWorkingIn(c: Context, organizationId: string | undefined): string {
  const mark = markWithin(requestSessionMark(c), organizationId, defaultMarkSecret(c))
  pageMarks.set(c, mark)
  return mark
}

/**
 * The mark of the session a `Cookie` header holds, `''` when it holds none.
 *
 * A browser can hold the session cookie under more than one name (a cookie
 * left from a relaxed posture beside the secure one, or one another host of
 * the same site wrote). The auth library reads one of them, and which one
 * this file cannot tell, so the mark is taken over every distinct token held:
 * whichever of them changes, the mark changes, and a cookie the library does
 * not read can never hold the mark still across a change of session. With a single
 * token, the usual case, it is that session's mark.
 */
export function pageMarkOf(cookieHeader: string | undefined, secret: Buffer): string {
  const tokens = (cookieHeader ?? '').split(';').flatMap((pair) => {
    const separator = pair.indexOf('=')
    if (separator === -1 || baseName(pair.slice(0, separator).trim()) !== SESSION_COOKIE_NAME) {
      return []
    }
    const token = tokenOf(decodedValue(pair.slice(separator + 1).trim()))
    return token === '' ? [] : [token]
  })
  return tokens.length === 0 ? '' : marksOfTokens([...new Set(tokens)].toSorted(), secret)
}

/**
 * The mark of the session this request carries, `''` when it carries none: the
 * mark a page drawn for this request names, so a later request can be checked
 * against the session a page was drawn for.
 */
export const requestSessionMark = (c: Context): string =>
  pageMarkOf(c.req.header('cookie'), defaultMarkSecret(c))

/** Whether the request names a page drawn for another session than its own; one naming no page does not. */
export const drawnForAnotherSession = (c: Context): boolean => {
  const drawnFor = c.req.header(DRAWN_FOR_HEADER)
  return drawnFor !== undefined && partsOf(drawnFor)[0] !== requestSessionMark(c)
}

/**
 * The mark of the request's session as it was read, in an app serving
 * organisations; `undefined` in any other, for a visitor and for a key.
 */
const readMarkOf = (c: Context): string | undefined => {
  if ((publishedReach(c)?.kind ?? 'neutral') === 'neutral') return undefined
  const session = getSessionContext(c)
  if (session === undefined || isKeySession(session)) return undefined
  const { activeOrganizationId } = session
  return markWithin(requestSessionMark(c), activeOrganizationId ?? undefined, defaultMarkSecret(c))
}

/**
 * Note, for the answer of a page outside the app's own (a form's), the mark of
 * the session it was drawn under, in an app serving organisations; nothing in
 * any other, and nothing for a visitor.
 */
export const noteWhereCallerWorks = (c: Context): void => {
  const mark = readMarkOf(c)
  if (mark !== undefined) pageMarks.set(c, mark)
}

/** The directive that lets a shared cache keep an answer. */
const SHARED = /\bpublic\b/i

/** The middleware, under the key `secret` gives: on the way out of every answer, the mark follows it. */
const sessionMarkWith =
  (secret: (c: Context) => Buffer): MiddlewareHandler =>
  async (c, next) => {
    await next()
    if (c.res.status === 101) return
    const headers = markHeadersFor(
      {
        requestCookie: c.req.header('cookie'),
        responseSetCookies: c.res.headers.getSetCookie(),
        pageMark: pageMarks.get(c),
        requestMark: readMarkOf(c),
      },
      secret(c)
    )
    if (headers.length === 0) return
    headers.forEach((header) => c.header('Set-Cookie', header, { append: true }))
    // An answer carrying a cookie is this browser's: a shared cache must neither
    // keep it nor hand its `Set-Cookie` to another browser.
    const cacheControl = c.res.headers.get('Cache-Control')
    if (cacheControl !== null && SHARED.test(cacheControl)) {
      c.header('Cache-Control', cacheControl.replace(SHARED, 'private'))
    }
  }

/**
 * Mount the session mark on every answer. An app without sign-in never sets
 * the session cookie and draws every page for nobody, so its answers carry no
 * mark unless a browser presents one, which is then cleared.
 */
export const mountSessionMark = (
  honoApp: Readonly<Hono>,
  secret: (c: Context) => Buffer = defaultMarkSecret
): Readonly<Hono> => honoApp.use('*', sessionMarkWith(secret))
