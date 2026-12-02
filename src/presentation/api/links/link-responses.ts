/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The addresses a short link answers at, and the responses that are not a
 * redirect.
 *
 * Extracted verbatim from `route-setup/link-routes.ts` in W5c, which was 492
 * lines against a 400 ceiling. This half owns ADDRESSING — how `/l/{token}`
 * splits into a slug and a variant, what the one canonical spelling is, and
 * what a QR render or an expired link answers with. The redirect itself stays
 * in `routes.ts`, because deciding where a visitor goes is the handler's job.
 */

import { Effect } from 'effect'
import { QR_MARKER_PARAM } from '@/domain/models/app/links/link-resolver'
import { encodeQrSvg } from '@/domain/models/app/links/qr-code-service'
import { qrCodeOrigin } from '@/presentation/api/runtime/qr-code-origin'
import { answerNotFound } from '@/presentation/api/runtime/run-effect'
import type { LinkOutcome } from '@/domain/models/app/links/link-resolver'
import type { Context } from 'hono'

/** The fixed, non-configurable base path. */
export const LINK_PREFIX = '/l/'
export const SVG_SUFFIX = '.svg'

/** Shared `gone` outcome for the overlay veto — the QR path needs one too. */
export const GONE: Extract<LinkOutcome, { readonly kind: 'gone' }> = { kind: 'gone' }

/**
 * Split `/l/{token}` into the slug it names and which variant was asked for.
 *
 * The slug charset forbids `.`, so the suffix test is an EXACT discriminator
 * rather than a heuristic — there is no slug for which this split is wrong.
 */
export const splitSvgVariant = (
  raw: string
): { readonly slug: string; readonly isSvg: boolean } => {
  const isSvg = raw.endsWith(SVG_SUFFIX)
  return { slug: isSvg ? raw.slice(0, -SVG_SUFFIX.length) : raw, isSvg }
}

/** The one canonical address for a slug, preserving the variant asked for. */
export const canonicalPath = (slug: string, isSvg: boolean): string =>
  `${LINK_PREFIX}${slug.toLowerCase()}${isSvg ? SVG_SUFFIX : ''}`

/**
 * The absolute address this link is served at, for QR encoding: the
 * instance's configured origin (`qrCodeOrigin`), never one a request names.
 */
export const absoluteShortUrl = (origin: string, slug: string): string =>
  `${origin}${LINK_PREFIX}${slug}?${QR_MARKER_PARAM}=1`

/**
 * Answer the `.svg` variant for an already-resolved link.
 *
 * Split out of the handler so the redirect path reads as one straight line. A
 * render is not a scan, so nothing is recorded here — but the QR endpoint still
 * agrees with the redirect endpoint about LIVENESS, because printing a code for
 * a link that no longer resolves is the worst outcome available: it fails in the
 * field, months later, where nobody can fix it. So a disabled or expired link's
 * code answers `410` as its redirect does, and no code is ever stored by a
 * cache (`no-store`), where a copy could outlive its link. The code encodes the
 * instance's configured origin, the same one a form's code encodes; an
 * instance with no address to print (no `BASE_URL`, listening on every
 * address) draws none, answering as an unknown name.
 */
export const respondWithQr = (c: Context, outcome: LinkOutcome, slug: string) =>
  Effect.gen(function* () {
    if (outcome.kind === 'gone') return c.body(null, 410)
    if (outcome.kind === 'unserved') return yield* answerNotFound(c)
    const origin = yield* qrCodeOrigin
    if (origin === undefined) return yield* answerNotFound(c)

    // `encodeQrSvg` returns a result rather than throwing (the domain layer is
    // throw-free); its only failure is a payload past version-40 capacity, which a
    // short URL cannot reach — so it is a 500, not a shaped error.
    const svg = encodeQrSvg(absoluteShortUrl(origin, slug))
    if (!svg.ok) return c.text(svg.error.message, 500)

    return c.body(svg.value, 200, {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': 'no-store',
    })
  })

/**
 * Answer a link that no longer resolves.
 *
 * 410 Gone, not 404 — the URL genuinely did exist, and 410 tells a crawler to
 * drop it and a human that it expired rather than that they mistyped. A link
 * declaring `expiredTo` redirects there instead, which is the only way an
 * operator has to retire an address that is already in print.
 */
export const respondGone = (c: Context, outcome: { readonly location?: string }): Response =>
  outcome.location === undefined ? c.body(null, 410) : c.redirect(outcome.location, 302)
