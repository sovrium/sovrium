/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * API contract for `GET /api/admin/design-system.json`.
 *
 * A **W3C Design Tokens Format Module (DTCG) 2025.10** document describing the
 * running app's design system, plus the Sovrium-specific guidance layer
 * (principles, voice, colour roles, component usage) carried in `$extensions`.
 *
 * Source story: [internal ref]
 *
 * ─── AUTHORISATION ──────────────────────────────────────────────────────────
 *
 * Named by [internal ref] **amendment A2**, which is DRAFTED AND NOT YET RATIFIED.
 * The contract is authored ahead of ratification; the specs sit RED until it
 * lands. Same invariant as A1: reading is observability, mutating is
 * authoring. There is no request schema in this module because there is
 * nothing to write to, and A2 forbids an export-then-reimport round trip
 * outright — see an API admin design system spec, which asserts the ABSENCE of a
 * write route rather than trusting the absence of a schema.
 *
 * ─── THE CONFIDENTIALITY BOUND ──────────────────────────────────────────────
 *
 * This projection reads `design.*` and `theme.*` and NOTHING ELSE. In
 * particular it never resolves an `app.env[]` VALUE: `app.env[]` declares
 * variable NAMES, and resolving one here would re-implement `/_admin/env`
 * without A1's redaction condition — which A1 itself defines as an
 * unauthorised surface. It carries no table DATA either, for the same reason:
 * a design system describes how an app looks, not what is in it.
 *
 * `.strict()` throughout is part of that bound rather than mere tidiness: a
 * closed response object means an implementer cannot smuggle an extra field
 * into the payload without the contract rejecting it first.
 *
 * ─── WHAT IS DELIBERATELY NOT IN THE TOKEN TREE ─────────────────────────────
 *
 * DTCG's structured value types cannot represent an arbitrary CSS string, and
 * bending one to fit is worse than omitting it — a malformed `dimension` or
 * `shadow` is a lie a conformant tool will act on.
 *
 *  - **Shadows.** `theme.shadows.md` is a raw CSS string
 *    (`'0 4px 6px -1px rgb(0 0 0 / 0.1)'`). DTCG `shadow` REQUIRES a decomposed
 *    `{color, offsetX, offsetY, blur, spread}`. Parsing arbitrary `box-shadow`
 *    syntax back into those five parts is error-prone in exactly the cases
 *    that matter (multiple layers, `inset`, colour functions), so v1 emits NO
 *    `shadow` group and records the raw declarations under `$extensions`.
 *  - **Non-convertible dimensions.** `spacing: '4rem'` becomes
 *    `{value: 4, unit: 'rem'}`. `spacing: 'clamp(1rem, 2vw, 3rem)'` has no
 *    DTCG dimension form at all, so it is NOT emitted as a dimension — it goes
 *    to `$extensions` with its raw text intact.
 *  - **The inert font fields**. See `inertDeclarationSchema`.
 *
 * @see https://www.designtokens.org/tr/drafts/format/
 * @see [internal ref] (A2, draft)
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { strictKeysAnnotation } from '@/domain/kernel/config-parsing/strict-keys'
import { SOVRIUM_EXTENSION_KEY } from './design-system-extension'
import { designSystemExtensionsSchema } from './design-system-guidance'
import {
  codeRoleTokensSchema,
  dtcgColorTokenSchema,
  dtcgCubicBezierTokenSchema,
  dtcgDimensionTokenSchema,
  dtcgDurationTokenSchema,
  dtcgFontFamilyTokenSchema,
  dtcgTypographyTokenSchema,
} from './design-system-tokens'

export { SOVRIUM_EXTENSION_KEY }

// ---------------------------------------------------------------------------
// The document
// ---------------------------------------------------------------------------

/**
 * The DTCG document served at `GET /api/admin/design-system.json`.
 *
 * Top-level keys are GROUPS (DTCG: an object without `$value`), named after
 * the theme sections they project. `$extensions` is legal on a group, and the
 * document root is a group.
 *
 * There is deliberately no `shadow` group — see the module header.
 */
export const designSystemDocumentSchema = Schema.Struct({
  $description: Schema.String.annotate({
    description: 'One line naming the app this document describes',
  }),
  color: Schema.Record(Schema.String, dtcgColorTokenSchema).annotate({
    description: 'Colour tokens',
  }),
  spacing: Schema.Record(Schema.String, dtcgDimensionTokenSchema).annotate({
    description: 'Spacing scale',
  }),
  radius: Schema.Record(Schema.String, dtcgDimensionTokenSchema).annotate({
    description: 'Border radii',
  }),
  breakpoint: Schema.Record(Schema.String, dtcgDimensionTokenSchema).annotate({
    description: 'Responsive thresholds',
  }),
  font: Schema.Record(Schema.String, dtcgFontFamilyTokenSchema).annotate({
    description: 'Font families',
  }),
  typography: Schema.Record(Schema.String, dtcgTypographyTokenSchema).annotate({
    description: 'The type scale: one composite token per declared step, in ladder order',
  }),
  duration: Schema.Record(Schema.String, dtcgDurationTokenSchema).annotate({
    description: 'Animation durations',
  }),
  /**
   * The easing curves — the OTHER half of `theme.animations`, promoted out of
   * `unmappable` where Phase 1 filed it.
   *
   * A MOVE, and a consumer reading `unmappable` for an easing will stop
   * finding it there. That is the point: a `cubic-bezier(...)` has a faithful
   * DTCG form, so filing it beside genuinely unmappable values misreported it
   * as inexpressible. Only curves that PARSE are promoted — a declared
   * `ease-in-out` or a keyword DTCG cannot carry stays in `unmappable`, for
   * exactly the reason shadows do.
   *
   * ─── OPTIONAL, UNLIKE EVERY OTHER GROUP, AND ONLY WHILE IT MOVES ───────
   *
   * `color`, `spacing`, `duration` and the rest are required because they
   * have always been emitted, empty when an app declares none. This group is
   * optional because the route VALIDATES its response against this schema:
   * requiring it makes `GET /api/admin/design-system.json` answer 500 for
   * every app until the builder is taught to emit it, which reddens the whole
   * export surface for a reason no individual criterion is claiming. Absence
   * is the honest encoding of a document written before the promotion; once
   * the builder emits it, it is always present.
   */
  easing: optionalField(
    Schema.Record(Schema.String, dtcgCubicBezierTokenSchema).annotate({
      description: 'Easing curves, as DTCG cubicBezier tokens',
    })
  ),
  /**
   * The colour of each code-block syntax role, from `design.code.tokens`.
   *
   * Present only when the design colours at least one role, so an app that
   * declares no `design.code` exports the document it always has, byte for
   * byte. The same aliases sit in both mode documents; the mode is decided by
   * which `color` group they resolve against.
   */
  code: optionalField(
    codeRoleTokensSchema.annotate({
      description:
        'Code-block syntax roles, each an alias of the colour token that paints it; present only when `design.code.tokens` colours a role',
    })
  ),
  $extensions: designSystemExtensionsSchema,
}).annotate(strictKeysAnnotation('DesignSystemDocument'))

/** @public */
export type DesignSystemDocument = typeof designSystemDocumentSchema.Type
