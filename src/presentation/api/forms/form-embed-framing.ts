/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Opening a form over another website (`forms[].embed.enabled`), at the HTTP
 * edge: the launcher script, and the framing a form that opts in answers with.
 *
 * Both halves must hold for a frame to show anything: the form opts in, and
 * the operator names the sites in `SOVRIUM_FORM_EMBED_ORIGINS` (checked at
 * start). Only such a form's page, at its canonical address and its `path`,
 * answers `frame-ancestors 'self' <those origins>` (with the origins of
 * `SOVRIUM_FRAME_ANCESTORS`, which already frame the whole instance) and no
 * `X-Frame-Options`; every other response keeps the platform's `'none'` and
 * `DENY`.
 */

import { Effect } from 'effect'
import { ProcessEnv, type ProcessEnvShape } from '@/application/ports/services/process-env'
import {
  FORM_EMBED_PLAYER_ORIGINS,
  formDrawsMedia,
} from '@/domain/models/app/forms/form-media-service'
import { formEmbedOriginsOf, parseFrameAncestors } from '@/domain/models/process-env/preview'
import { withFormEmbedBridge } from '@/presentation/render/forms/form-embed-bridge'
import { FORM_EMBED_LAUNCHER_SCRIPT } from '@/presentation/render/scripts/form-embed-launcher-script'
import type { Form } from '@/domain/models/app/forms'
import type { Context } from 'hono'

/** The structural directives a route's CSP restates, since it replaces the platform's. */
export const FORM_PAGE_STRUCTURAL_DIRECTIVES =
  "object-src 'none'; base-uri 'self'; form-action 'self'"

/**
 * The origins allowed to frame `form`, when it opts in and the operator named
 * some; `undefined` otherwise, and the form keeps refusing every frame.
 */
const embeddingOriginsOf = (
  form: Readonly<Form>,
  env: ProcessEnvShape
): readonly string[] | undefined => {
  if (form.embed?.enabled !== true) return undefined
  const origins = formEmbedOriginsOf(env)
  return origins.length === 0 ? undefined : origins
}

/** Every origin a framed form page answers in `frame-ancestors`, after `'self'`. */
const frameAncestorsOf = (origins: readonly string[], env: ProcessEnvShape): string => {
  const instance = parseFrameAncestors(env['SOVRIUM_FRAME_ANCESTORS'])
  const shared = instance._tag === 'Origins' ? instance.origins : []
  return ["'self'", ...new Set([...origins, ...shared])].join(' ')
}

/**
 * What a form drawing media lets its page load, and nothing wider: frames from
 * this site (a PDF) and from the two players an embed opens, sound and video
 * from this site or `https://`, and pictures from this site, `https://`,
 * `data:` and `blob:` (the form's own control icons and file previews). A form
 * without media answers none of these, so no other page changes.
 */
const mediaDirectivesOf = (form: Readonly<Form>): string | undefined =>
  formDrawsMedia(form)
    ? [
        `frame-src 'self' ${FORM_EMBED_PLAYER_ORIGINS.join(' ')}`,
        "media-src 'self' https:",
        "img-src 'self' https: data: blob:",
      ].join('; ')
    : undefined

/** The CSP a form page answers with, when it differs from the platform's. */
const formPagePolicyOf = (
  form: Readonly<Form>,
  origins: readonly string[] | undefined,
  env: ProcessEnvShape
): string | undefined => {
  const media = mediaDirectivesOf(form)
  if (origins === undefined && media === undefined) return undefined
  const ancestors = origins === undefined ? "'none'" : frameAncestorsOf(origins, env)
  const base = `frame-ancestors ${ancestors}; ${FORM_PAGE_STRUCTURAL_DIRECTIVES}`
  return media === undefined ? base : `${base}; ${media}`
}

/**
 * A rendered form page as its form answers it: for an embeddable form, the
 * bridge that tells the framing site what happened; the CSP naming who may
 * frame it and, for a form drawing media, what that media may load. The page
 * and no headers for any other form. The framing origins are the operator's,
 * read off `ProcessEnv`.
 */
export const asEmbeddableFormPage = (form: Readonly<Form>, html: string) =>
  Effect.map(
    ProcessEnv,
    (env): { readonly html: string; readonly headers: Readonly<Record<string, string>> } => {
      const origins = embeddingOriginsOf(form, env)
      const policy = formPagePolicyOf(form, origins, env)
      const headers: Readonly<Record<string, string>> =
        policy === undefined ? {} : { 'Content-Security-Policy': policy }
      if (origins === undefined) return { html, headers }
      return { html: withFormEmbedBridge(html, form, origins), headers }
    }
  )

/**
 * `GET /forms/embed.js`: the launcher another website loads. Plain JavaScript,
 * loadable from another origin (`Cross-Origin-Resource-Policy: cross-origin`,
 * this response only), cached briefly.
 */
export const serveFormEmbedLauncher = (c: Context): Response =>
  c.body(FORM_EMBED_LAUNCHER_SCRIPT, 200, {
    'Content-Type': 'text/javascript; charset=utf-8',
    'Cache-Control': 'public, max-age=300',
    'Cross-Origin-Resource-Policy': 'cross-origin',
  })
