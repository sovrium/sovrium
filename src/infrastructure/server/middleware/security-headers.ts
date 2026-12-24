/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { secureHeaders } from 'hono/secure-headers'
import type { MiddlewareHandler } from 'hono'

/**
 * Platform-wide security response headers, applied as the first `*` middleware
 * so every response (page, API, asset, 404) carries them. Hono's defaults
 * cover X-Content-Type-Options and COOP/CORP; this adds HSTS, Referrer-Policy,
 * Permissions-Policy, an ENFORCED structural Content-Security-Policy and an
 * explicit `X-Frame-Options: DENY`.
 *
 * The CSP is ENFORCED but carries ONLY the structural directives that do not
 * touch inline content and have effectively zero legitimate-traffic blast
 * radius: `frame-ancestors 'none'` (real clickjacking protection — it is
 * *ignored* in a report-only policy, so it only bites when enforced),
 * `object-src 'none'`, `base-uri 'self'` and `form-action 'self'`. It
 * deliberately OMITS `default-src`/`script-src`/`style-src`, so the SSR layer's
 * inline `<script>`/`<style>` blocks keep working — `frame-ancestors`,
 * `base-uri` and `form-action` do not inherit from `default-src`, and
 * `object-src` is set explicitly, so no fetch directive falls back to a
 * missing `default-src`.
 *
 * There is intentionally NO interim `Content-Security-Policy-Report-Only`
 * header. A report-only policy with no `report-to`/`report-uri` sink collects
 * nothing and only emits browser console warnings, so it is not shipped.
 * Enforcing `script-src`/`style-src` is a scoped Phase 2 follow-up using
 * per-request nonces (`hono/secure-headers` `NONCE`), which requires threading
 * a nonce through every inline SSR emit point first — see
 * `[internal ref]`.
 *
 * Inside the desktop app (the desktop marker), the policy also carries a
 * `frame-src` (`frameSources`), added to a route's own policy too: a page the
 * desktop window shows frames itself, the video players the engine draws and
 * the https sites the app's own frames name, nothing else
 * (`desktop-frame-sources-service.ts`).
 *
 * `X-Frame-Options: DENY` is set explicitly to align the legacy anti-framing
 * header with the enforced `frame-ancestors 'none'` (Hono's default is the
 * weaker `SAMEORIGIN`).
 *
 * Permissions-Policy denies powerful features the platform does not use (an
 * empty array disables the feature for every origin). Emitting it in code means
 * the header does not depend on an ingress security-header backstop (a
 * reverse proxy in front of the binary) being attached.
 *
 *.
 */
const structuralSecureHeaders = (
  frameAncestors: readonly string[] | undefined,
  frameSources: readonly string[] | undefined
) =>
  secureHeaders({
    strictTransportSecurity: 'max-age=31536000; includeSubDomains',
    referrerPolicy: 'strict-origin-when-cross-origin',
    // An operator-named framing list cannot be expressed in X-Frame-Options,
    // so the legacy header is dropped when one is set ([internal ref] D1).
    xFrameOptions: frameAncestors === undefined ? 'DENY' : false,
    contentSecurityPolicy: {
      frameAncestors: frameAncestors === undefined ? ["'none'"] : [...frameAncestors],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      ...(frameSources === undefined ? {} : { frameSrc: [...frameSources] }),
    },
    permissionsPolicy: {
      camera: [],
      microphone: [],
      geolocation: [],
      payment: [],
      usb: [],
      accelerometer: [],
      gyroscope: [],
      magnetometer: [],
    },
  })

/**
 * The framing headers a route may override, and the CSP.
 *
 * `X-Frame-Options` joins the CSP here because the two express ONE decision in
 * two vocabularies: a route that has decided it may be framed has to say so in
 * both, or a browser honouring the legacy header refuses what the modern one
 * allows.
 */
const ROUTE_OVERRIDABLE_HEADERS = [
  'Content-Security-Policy',
  'X-Frame-Options',
  // The one response loaded by other sites as a script: the form-embedding
  // launcher (`/forms/embed.js`) answers `cross-origin`. Every other response
  // says nothing and keeps the structural `same-origin`.
  'Cross-Origin-Resource-Policy',
] as const

/**
 * Whether a route's own CSP lets named sites frame it (`frame-ancestors` naming
 * anything but `'none'`) while it set no `X-Frame-Options`: the legacy header
 * cannot name a list, so the structural `DENY` is dropped rather than left to
 * refuse what the route allows. A route whose CSP names no `frame-ancestors`
 * (the stricter file download) keeps `DENY`.
 */
const routeRelaxesFraming = (routeHeaders: ReadonlyArray<readonly [string, string]>): boolean => {
  const named = new Map(routeHeaders)
  const csp = named.get('Content-Security-Policy') ?? ''
  const ancestors = /(?:^|;)\s*frame-ancestors\s+([^;]+)/.exec(csp)?.[1]?.trim()
  return ancestors !== undefined && ancestors !== "'none'" && !named.has('X-Frame-Options')
}

/** The one referrer policy a route may set over the structural one: sending none. */
const STRICTEST_REFERRER_POLICY = 'no-referrer'

/**
 * Wraps the structural `secureHeaders` middleware so that a per-route framing
 * decision set by a downstream handler is NOT clobbered by the platform-wide
 * structural policy.
 *
 * `hono/secure-headers` applies its headers in the POST-`next()` phase
 * (`setHeaders` → `ctx.res.headers.set(…)`), so a route handler that sets its
 * own policy on the response it returns would be overwritten by the structural
 * middleware, which is registered as the first `*` middleware. Here we capture
 * whatever the handler produced (inside the inner `next()`, before the
 * structural phase runs) and restore it afterwards.
 *
 * ## This is not a hole; it is where a framing decision belongs
 *
 * Both directions of override are legitimate, and both are in use:
 *
 *  - **Stricter.** The signed bucket-download path streams untrusted bytes
 *    under `default-src 'none'`, which must survive.
 *  - **Looser, and narrowly.** The design-system viewport frames
 *    (`/_admin/design-system/component-frame/:name`) exist to be embedded by
 *    the console page framing them, so they answer with `frame-ancestors 'self'`
 *    and the matching `SAMEORIGIN`. That is not a weakening of clickjacking
 *    protection: the route sits behind the console's own admin guard (404 for
 *    everyone else), and `'self'` still refuses every origin an attacker could
 *    control without already controlling this app.
 *
 *    Keep this example pointing at a route that exists: a reader checking
 *    whether the looser direction is ever used would otherwise find nothing,
 *    and conclude the wrong thing about which of the two directions is
 *    load-bearing.
 *
 * A route that says nothing keeps the platform default —
 * `frame-ancestors 'none'` + `X-Frame-Options: DENY` — so the safe answer
 * remains the one you get by not thinking about it.
 */
export const securityHeadersFor = (
  frameAncestors?: readonly string[],
  frameSources?: readonly string[]
): MiddlewareHandler => {
  const structural = structuralSecureHeaders(frameAncestors, frameSources)
  return async (c, next) => {
    let routeHeaders: ReadonlyArray<readonly [string, string]> = []
    let routeGrants: string | undefined = undefined
    let routeReferrer: string | null = null
    await structural(c, async () => {
      await next()
      routeReferrer = c.res.headers.get('Referrer-Policy')
      routeHeaders = ROUTE_OVERRIDABLE_HEADERS.flatMap((name) => {
        const value = c.res.headers.get(name)
        return value === null ? [] : [[name, value] as const]
      })
      routeGrants = c.res.headers.get('Permissions-Policy') ?? undefined
    })

    routeHeaders.forEach(([name, value]) =>
      c.res.headers.set(
        name,
        frameSources !== undefined && name === 'Content-Security-Policy'
          ? withDesktopFrames(value, frameSources)
          : value
      )
    )
    if (routeRelaxesFraming(routeHeaders)) c.res.headers.delete('X-Frame-Options')
    // A route may only tighten the referrer policy: a link carrying a secret in
    // its URL (a signing or delivery token, a calendar feed) answers `no-referrer`.
    if (routeReferrer === STRICTEST_REFERRER_POLICY) {
      c.res.headers.set('Referrer-Policy', STRICTEST_REFERRER_POLICY)
    }
    const structuralPolicy = c.res.headers.get('Permissions-Policy')
    if (routeGrants !== undefined && structuralPolicy !== null) {
      c.res.headers.set('Permissions-Policy', grantPermissions(structuralPolicy, routeGrants))
    }
  }
}

/**
 * A route's own CSP with the desktop pages' `frame-src` added, when the app
 * runs inside the desktop app (`frameSources`). A policy that already says
 * what it frames, directly (`frame-src`) or through a directive frames fall
 * back to (`child-src`, `default-src`), is kept as the route wrote it, in
 * whatever letter case it names them: a route's own policy is never widened.
 */
export const withDesktopFrames = (policy: string, frameSources: readonly string[]): string =>
  /(?:^|;)\s*(?:frame-src|child-src|default-src)(?=\s|;|$)/i.test(policy)
    ? policy
    : `${policy.replace(/;\s*$/, '')}; frame-src ${frameSources.join(' ')}`

/** The platform default: no other site may frame the app. */
export const securityHeaders: MiddlewareHandler = securityHeadersFor()

/** The feature a Permissions-Policy directive names (`microphone=(self)` → `microphone`). */
const featureOf = (directive: string): string => directive.split('=')[0]?.trim() ?? ''

/**
 * Merge a route's Permissions-Policy GRANTS into the structural policy.
 *
 * A page that genuinely uses a powerful feature — a form field with
 * `recordAudio`, a chat with `voiceInput` — answers with only the directive it
 * needs (`microphone=(self)`). Each such directive REPLACES the structural
 * directive of the same feature; every other feature keeps its structural
 * denial, and a route cannot introduce a feature the structural policy does
 * not name. So the grant is per page, per feature, and nothing else widens:
 * `/api/health`, a 404, and any page without a recorder still say
 * `microphone=()`.
 */
const grantPermissions = (structural: string, grants: string): string => {
  const granted = new Map(
    grants
      .split(',')
      .map((directive) => directive.trim())
      .filter((directive) => directive.includes('='))
      .map((directive) => [featureOf(directive), directive] as const)
  )
  return structural
    .split(',')
    .map((directive) => directive.trim())
    .map((directive) => granted.get(featureOf(directive)) ?? directive)
    .join(', ')
}

/**
 * The framing pair an address the app frames itself answers with — the four
 * structural directives restated, since a route's CSP replaces the platform's
 * wholesale, with `frame-ancestors` relaxed to `'self'`, plus the operator's
 * named origins when `SOVRIUM_FRAME_ANCESTORS` lists some (then without
 * `X-Frame-Options`, which cannot name a list).
 */
const sameOriginFramingHeaders = (
  frameAncestors: readonly string[] | undefined
): ReadonlyArray<readonly [string, string]> => {
  const ancestors = ["'self'", ...(frameAncestors ?? [])].join(' ')
  const csp = `frame-ancestors ${ancestors}; object-src 'none'; base-uri 'self'; form-action 'self'`
  return frameAncestors === undefined
    ? [
        ['Content-Security-Policy', csp],
        ['X-Frame-Options', 'SAMEORIGIN'],
      ]
    : [['Content-Security-Policy', csp]]
}

/**
 * Lets the app's own pages frame the addresses they name.
 *
 * `framedPaths` is the set an `iframe` of the app's pages points at on this
 * origin (`selfFramedPaths`); only a response for one of those paths is given
 * the `'self'` pair, and only when its route set no policy of its own — a
 * route that already decided (stricter, like a file download) keeps its
 * decision. Mounted INSIDE {@link securityHeaders}, so what it sets is a
 * route-level decision that the structural pass restores rather than clobbers.
 */
export const sameOriginFraming = (
  framedPaths: ReadonlySet<string>,
  frameAncestors?: readonly string[]
): MiddlewareHandler => {
  const headers = sameOriginFramingHeaders(frameAncestors)
  return async (c, next) => {
    await next()
    if (!framedPaths.has(c.req.path) || c.res.headers.has('Content-Security-Policy')) return
    headers.forEach(([name, value]) => c.res.headers.set(name, value))
  }
}
