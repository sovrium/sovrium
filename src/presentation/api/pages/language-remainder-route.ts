/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type Context } from 'hono'
import { translatedSlugTarget } from '@/domain/kernel/matching/localized-alternates'
import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { requestedPath } from '@/domain/kernel/url/requested-path'
import {
  requestLanguage,
  validateLanguageSubdirectory,
} from '@/domain/models/app/languages/language-detection'
import { isPublicPage } from '@/domain/models/app/pages/is-public'
import { answerRenderFailure } from '@/presentation/api/runtime/render-failure-answer'
import { renderInLanguage, routingAppFor } from './page-language-request'
import type { HonoAppConfig } from '../../../application/ports/contracts/hono-app-config'
import type { PageRequestContext } from './page-render-pipeline'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/**
 * The answer for `/{lang}/rest` once no page declares that address as written:
 * the language-agnostic page at `rest`, rendered in `urlLanguage`; else, when
 * `rest` is a translated slug of another language (`/fr/manifesto` for a page
 * whose French path is `/manifeste`), a `301` to that page's own address in
 * `urlLanguage`, so a link shared before the translation keeps working; else
 * 404. The redirect fires only toward an anonymously readable page: a `301`
 * where an undeclared path gets a 404 would disclose a gated page (S1). Its
 * target is built from config, its captured values re-encoded, and it passes
 * the same-origin redirect check before it is sent.
 *
 * A remainder that starts with a language segment of its own (`/en/fr/pricing`,
 * `/en/en/x`) names no page: serving `/fr/pricing` there would publish a
 * duplicate of the French page at an address no link should carry, so it is a
 * 404 like any other undeclared path.
 */
export async function answerLanguageRemainder(
  config: HonoAppConfig,
  c: Context,
  request: PageRequestContext,
  urlLanguage: string
): Promise<Response> {
  const { app } = config
  const remainder = c.req.path.replace(`/${urlLanguage}`, '') || '/'
  const served =
    validateLanguageSubdirectory(app, remainder) === undefined
      ? await renderInLanguage(config, remainder, { ...request, detectedLanguage: urlLanguage }, c)
      : undefined
  if (served !== undefined) return served
  const codes = app.languages?.supported.map((language) => language.code) ?? []
  // A draft address is neither the source nor the target of the slug redirect.
  const twin = translatedSlugTarget(routingAppFor(config).pages ?? [], c.req.path, codes)
  // The target is the page's own address from config, but its dynamic values
  // come from the request: the canonical same-origin check stands at the sink.
  const target =
    twin !== undefined && isPublicPage(twin.page)
      ? toSafeRedirectPath(`${twin.path}${new URL(c.req.url).search}`)
      : undefined
  if (target !== undefined) return c.redirect(target, 301)
  return answerNotFound(config, c, urlLanguage, request.session)
}

/**
 * The `404` for an address no page claims: the app's not-found page, in
 * `language`, drawn for the reader's `session` exactly as `/404` itself is, so
 * a block shown only when signed in or to a role appears for her there too.
 */
export const answerNotFound = async (
  config: HonoAppConfig,
  c: Context,
  language: string | undefined,
  session: SessionInfo | undefined
): Promise<Response> =>
  c.html(
    await config.renderNotFoundPage(config.app, language, requestedPath(c.req.url), session),
    404
  )

/**
 * The `500` for a page whose render failed, in the language the page would have
 * been read in: its address's, else the reader's choice (`preferred`), else her
 * browser's.
 */
export const answerFailedPage = (
  config: HonoAppConfig,
  c: Context,
  error: unknown,
  preferred: string | undefined
): Promise<Response> =>
  answerRenderFailure(c, error, (requestId) =>
    config.renderErrorPage(
      config.app,
      requestLanguage(config.app, {
        path: c.req.path,
        preferred,
        acceptLanguage: c.req.header('Accept-Language'),
      }),
      requestId
    )
  )
