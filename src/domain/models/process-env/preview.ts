/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { secretRefusal } from '@/domain/kernel/config-parsing/secret-rule'
import { originEntryRefusal, parseOriginList, type OriginList } from './origin-list'

/**
 * Framing origins and the preview token — two free, generic switches.
 *
 * Env vars: SOVRIUM_FRAME_ANCESTORS, SOVRIUM_FORM_EMBED_ORIGINS, SOVRIUM_PREVIEW_TOKEN.
 *
 * `SOVRIUM_FORM_EMBED_ORIGINS` is the narrow sibling of the framing list: the
 * origins allowed to open a form that declares `embed.enabled` from the
 * launcher script, and nothing else of the instance.
 *
 * `SOVRIUM_FRAME_ANCESTORS` names the origins allowed to show the instance in
 * a frame (`frame-ancestors <list>` instead of `'none'`, and no
 * `X-Frame-Options`, which cannot express a list). `SOVRIUM_PREVIEW_TOKEN`
 * makes the instance answer `404` to every request that does not carry the
 * token, except a health probe from the machine itself. Both are inert when
 * unset, read once at start, and know nothing about any hosting product: any
 * operator may frame their instance from their own dashboard or hide a staging
 * instance behind a token.
 *
 * ## Why env and NOT AppSchema
 *
 * Both describe the HOSTING ENVIRONMENT, not the application: the same config
 * runs framed in an editor's preview and unframed in production. A config key
 * would ship the preview's framing and gate to every deployment of that config.
 *
 * The grammar and the refusal sentences live here, pure, so the boot check and
 * the manual quote one wording. The token value is never part of a refusal.
 */
export const PreviewEnvSchema = Schema.Struct({
  frameAncestors: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'Space-separated origins allowed to show the app in a frame (SOVRIUM_FRAME_ANCESTORS). Each is https://host or https://host:port, or http://localhost or http://127.0.0.1 with an optional port; no path, no wildcard, no keyword. Unset, no other site may frame the app.',
        examples: ['https://editor.example.com https://other.example'],
      })
    )
  ),
  formEmbedOrigins: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'Space-separated origins allowed to open a form declaring embed.enabled from /forms/embed.js (SOVRIUM_FORM_EMBED_ORIGINS), in the grammar of SOVRIUM_FRAME_ANCESTORS. Only those forms are relaxed; every other address keeps refusing to be framed. Unset, no site may frame a form.',
        examples: ['https://shop.example.com'],
      })
    )
  ),
  previewToken: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'A secret of at least 32 characters (SOVRIUM_PREVIEW_TOKEN). Set, the app answers 404 to every request that does not carry it, except a health probe from the machine itself. Unset, no gate.',
        examples: ['<a random secret of at least 32 characters>'],
      })
    )
  ),
})

export type PreviewEnvConfig = Schema.Schema.Type<typeof PreviewEnvSchema>

/** Read both variables from an env snapshot . */
export const parsePreviewEnvConfig = (
  processEnv: Readonly<Record<string, string | undefined>>
): PreviewEnvConfig =>
  Schema.decodeSync(PreviewEnvSchema)({
    frameAncestors: processEnv['SOVRIUM_FRAME_ANCESTORS'],
    formEmbedOrigins: processEnv[FORM_EMBED_VARIABLE],
    previewToken: processEnv['SOVRIUM_PREVIEW_TOKEN'],
  })

const VARIABLE = 'SOVRIUM_FRAME_ANCESTORS'

/** The variable naming the sites allowed to open an embeddable form. */
export const FORM_EMBED_VARIABLE = 'SOVRIUM_FORM_EMBED_ORIGINS'

/**
 * Why one `SOVRIUM_FRAME_ANCESTORS` entry is refused, or `undefined` when it
 * is an origin the header may name. Origins are not secrets: the entry is
 * echoed.
 */
export const frameAncestorRefusal = (entry: string): string | undefined =>
  originEntryRefusal(VARIABLE, entry)

/**
 * The origins `SOVRIUM_FRAME_ANCESTORS` names, or the sentence that refuses
 * the start. `undefined` (unset) is no list and no refusal; a blank value is a
 * refusal, so a variable set by mistake never silently means "nobody".
 */
export const parseFrameAncestors = (value: string | undefined): OriginList =>
  parseOriginList(VARIABLE, value, /\s+/)

/**
 * The origins `SOVRIUM_FORM_EMBED_ORIGINS` names, or the sentence that refuses
 * the start, in the grammar of `SOVRIUM_FRAME_ANCESTORS`.
 */
export const parseFormEmbedOrigins = (value: string | undefined): OriginList =>
  parseOriginList(FORM_EMBED_VARIABLE, value, /\s+/)

/** The named embedding origins of a snapshot, or none; the boot check refused a bad value. */
export const formEmbedOriginsOf = (
  processEnv: Readonly<Record<string, string | undefined>>
): readonly string[] => {
  const parsed = parseFormEmbedOrigins(processEnv[FORM_EMBED_VARIABLE])
  return parsed._tag === 'Origins' ? parsed.origins : []
}

/**
 * The sentence that refuses the start for a preview token, or `undefined` when
 * the token is acceptable or unset. It never contains the value or its length.
 */
export const previewTokenRefusal = (value: string | undefined): string | undefined =>
  secretRefusal('SOVRIUM_PREVIEW_TOKEN', value)
