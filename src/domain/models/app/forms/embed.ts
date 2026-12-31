/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Form Embed
 *
 * Lets a form be opened over another website by the launcher script the engine
 * serves at `/forms/embed.js`, as a popup, a slider, a popover, a side tab or a
 * full page. The config says WHICH forms may travel; the deployment says WHERE,
 * with `SOVRIUM_FORM_EMBED_ORIGINS`: the same config runs on a staging site and a
 * production site, so the origins are the hosting environment's. Either half
 * missing, no other site may frame the form.
 *
 * An embeddable form is public: a frame on another site receives no session
 * cookie, so `enabled` beside an `access.require` other than everyone, or beside
 * an `access.password`, is refused when the config is read (see `form.ts`).
 */
export const FormEmbedSchema = Schema.Struct({
  enabled: Schema.Boolean.annotate({
    description:
      'Lets the form be opened over another website by the launcher script `/forms/embed.js`. The sites allowed to show it are named by the operator in `SOVRIUM_FORM_EMBED_ORIGINS`; until one is named, no other site may frame the form. Only a form everyone may answer can be embedded.',
  }),
}).annotate({
  identifier: 'FormEmbed',
  title: 'Form Embed',
  description:
    'Lets the form be opened as a popup, slider, popover, side tab or full page over another website.',
})

/** @public */
export type FormEmbed = Schema.Schema.Type<typeof FormEmbedSchema>
