/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `GET /s/design-system/{token}` — the anonymous share reader.
 *
 * The sixth surface on [internal ref]'s list and the FIRST anonymous one in that ADR's
 * history (amendment A3 Part 2). A charter's audience is "team members,
 * collaborators, and external partners" — designers, agencies, client
 * stakeholders who will never have a login on this instance and should never be
 * given one. Today they get a 404 from exactly the artifact written for them.
 * The operator mints a revocable, unlisted link; the reader sees the design
 * system; nobody gets an account.
 *
 * ─── A PLATFORM ROUTE WITH A DATABASE LOOKUP ────────────────────────────────
 *
 * Structurally the `/l/{slug}` shape the links-are-records design authorised, and registered in
 * the same slot for the same reason: AFTER static assets, so a real shipped
 * file always wins, and BEFORE `setupPageRoutes`, whose `/:lang/*` route would
 * otherwise match `/s/...` and render a terminal 404 instead of calling
 * `next()`.
 *
 * It is simpler than its precedent. `/l/{slug}` resolves config-first and needs
 * a whole clause reserving config-declared slugs against shadowing; there is no
 * `design.shares[]` and there must not be one, so the share namespace is
 * database-only and there is nothing to shadow.
 *
 * Being a platform route also buys the UNLISTED property by construction: out
 * of `getPublicPagePaths`, out of page-cacheability, out of the sitemap (which
 * walks `pages[]` only), and out of the brand-zone check, whose scope note says
 * API and platform routes are the platform's, not the app's.
 *
 * ─── ONE ANSWER FOR EVERY REFUSAL ───────────────────────────────────────────
 *
 * Unknown token, malformed token, revoked token: all `c.notFound()`, never 403,
 * and the body never confirms that a token ever existed. "This link has been
 * revoked" is a different answer from "no such link", and the difference is
 * exactly what an enumerator harvests (standing rule S1). The repository
 * enforces this structurally — its lookup filters `revoked_at IS NULL`, so a
 * revoked row is not reachable here to be reported on.
 *
 * The 404 body also never echoes the requested token, which would put it in
 * every proxy log between the reader and the server.
 *
 * ─── ONE VERB ───────────────────────────────────────────────────────────────
 *
 * Only `.get` is registered, so every mutating verb falls through to the
 * platform 404. A3: the share reader is a READER — no comment, no annotation,
 * no feedback control, no upload, no reader-supplied content of any kind. It is
 * the surface with the widest audience and the weakest authentication, so it is
 * the last place a write should be reachable.
 */

import { Effect } from 'effect'
import { sharedDesignSystemBundle } from '@/application/use-cases/design/bundle-read-operations'
import { resolveDesignSystemShare } from '@/application/use-cases/design/share'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { designSystemDocumentSchema } from '@/domain/models/api/admin/design-system'
import { renderDesignSystemMarkdown } from '@/domain/models/app/design/design-system-markdown-service'
import { buildDesignSystem } from '@/domain/models/app/design/design-system-service'
import { logError } from '@/infrastructure/logging/logger'
import { zipResponseHeaders } from '@/presentation/api/admin/design-system-bundle-routes'
import { applyTokenLookupIpCeiling } from '@/presentation/api/middleware/api-ip-ceiling'
import { answerNotFound, runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import { renderDesignSystemShareDocument } from '../../render/page/design-system-share-document'
import type { App } from '@/domain/models/app'
import type { Context, Hono } from 'hono'

/**
 * A failure read as a miss: the 404 IS the security property here, since a 500
 * that a valid token does not produce would be an oracle. The cause is logged on
 * the way past (E6).
 */
const withoutOracle = <A, E, R>(what: string, program: Effect.Effect<A, E, R>) =>
  program.pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError(`[design-system-share] ${what} failed`, cause))
    ),
    // effect-swallow: stated above, the failure answers as a miss.
    Effect.orElseSucceed((): A | undefined => undefined)
  )

/** The suffix that asks a share link for its bundle zip. */
const ZIP_SUFFIX = '.zip'

/**
 * The share's bundle: the same archive an admin downloads, built from the
 * same config, so a stranger and the operator cannot be handed two design
 * systems. A build failure is the same 404 as a miss, for the oracle reason
 * the lookup gives.
 */
const answerSharedZip = (c: Context, app: App) =>
  Effect.gen(function* () {
    const built = yield* withoutOracle('bundle build', sharedDesignSystemBundle(app))
    if (built === undefined) return yield* answerNotFound(c)
    return c.body(built.slice().buffer, 200, {
      ...zipResponseHeaders(app.name),
      'X-Robots-Tag': 'noindex, nofollow',
    })
  })

/**
 * The palette the share document paints itself with.
 *
 * Read off the same `design.colors` the projection describes — the visual
 * tokens are the part of `design` already mirrored onto the public render path,
 * so nothing here widens the exposure the projection itself carries.
 */
const shareDocumentColors = (
  app: App
): {
  readonly background?: string | undefined
  readonly foreground?: string | undefined
  readonly primary?: string | undefined
} => {
  const colors = app.design?.colors
  return {
    background: colors?.background,
    foreground: colors?.foreground,
    primary: colors?.primary,
  }
}

/**
 * Setup the anonymous design-system share reader.
 *
 * Registered UNCONDITIONALLY, like `/l/:token`: shares are minted into
 * `system.design_system_shares` from the console on an app whose config
 * declares nothing about them, and an early return here would leave `/s/*`
 * unrouted for exactly that app — the operator would mint a link, get a 201,
 * and watch it 404.
 *
 * @param honoApp - Hono application instance.
 * @param app - Decoded app configuration.
 * @returns The Hono app with the share reader chained.
 */
export function setupDesignSystemShareRoutes(honoApp: Readonly<Hono>, app: App): Readonly<Hono> {
  // The per-address ceiling first: every request here looks its token up, with
  // or without a credential, so each one is counted (api-ip-ceiling.ts).
  const counted = applyTokenLookupIpCeiling(honoApp as Hono, ['GET'], '/s/design-system/:token')
  return counted.get('/s/design-system/:token', (c) =>
    runHandlerEffect(
      c,
      Effect.gen(function* () {
        // `{token}.zip` is the same share's bundle download ([internal ref] A11): one
        // route, so the zip resolves the share exactly as the page does and dies
        // with it on revocation.
        const param = c.req.param('token')
        const wantsZip = param.endsWith(ZIP_SUFFIX)
        const token = wantsZip ? param.slice(0, -ZIP_SUFFIX.length) : param

        const resolved = yield* withoutOracle(
          'share lookup',
          resolveDesignSystemShare(app.name, token)
        )
        // A database failure is answered exactly like a miss. The alternative — a
        // 500 that a valid token does not produce — would turn the reader into an
        // oracle for whether a guessed token exists.
        if (resolved === undefined) return yield* answerNotFound(c)
        if (wantsZip) return yield* answerSharedZip(c, app)

        // The A2 projection, validated before serialising. The contract is
        // `.strict()` throughout precisely so a field smuggled into the payload is
        // refused here rather than published to a stranger.
        const parsed = decodeSafe(designSystemDocumentSchema)(buildDesignSystem(app))
        const parsedDark = decodeSafe(designSystemDocumentSchema)(buildDesignSystem(app, 'dark'))
        if (!parsed.success || !parsedDark.success) return yield* answerNotFound(c)

        const markdown = renderDesignSystemMarkdown(parsed.data, parsedDark.data, app.name)
        return c.html(
          renderDesignSystemShareDocument(markdown, app.name, shareDocumentColors(app)),
          200,
          {
            // Never a shared cache: the document is reachable only with the token,
            // and a proxy holding it would keep serving a design system whose link
            // the operator has already revoked.
            'Cache-Control': 'no-store',
            // Unlisted means unlisted. The sitemap never sees this route, and this
            // header covers the crawler that reached it some other way.
            'X-Robots-Tag': 'noindex, nofollow',
          }
        )
      })
    )
  )
}
