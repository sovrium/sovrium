/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The DTCG value shapes and token schemas of the design-system document
 * (`design-system.ts`), one per token group the document carries.
 *
 * ─── WHY THE COLOUR VALUE IS AN OBJECT AND NOT A HEX STRING ─────────────────
 *
 * DTCG 2025.10 defines a colour `$value` as an OBJECT carrying `colorSpace`
 * and `components`, with `alpha` and `hex` optional — NOT the bare
 * `"#6b7f5e"` string that earlier drafts and most in-house token files use.
 * Verified against the published draft rather than recalled. Emitting a hex
 * string here would produce a document that looks like DTCG and fails every
 * conformant consumer.
 *
 * `hex` is populated whenever the authored value was hexadecimal, which is
 * what makes round-trip fidelity assertable: the
 * operator's declared `#6b7f5e` survives verbatim in a standard field.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { strictKeysAnnotation } from '@/domain/kernel/config-parsing/strict-keys'
import { SOVRIUM_EXTENSION_KEY, narrowStepOf } from './design-system-extension'

// ---------------------------------------------------------------------------
// DTCG value shapes
// ---------------------------------------------------------------------------

/**
 * A DTCG colour value.
 *
 * `colorSpace` + `components` are the required pair. `hex` is the optional
 * serialization hint, and is the field a round-trip assertion reads.
 */
export const dtcgColorValueSchema = Schema.Struct({
  colorSpace: Schema.String.annotate({ description: "Colour space of `components`, e.g. 'srgb'" }),
  components: Schema.Array(Schema.Finite).annotate({
    description: 'Channel values within the declared colour space',
  }),
  alpha: optionalField(
    Schema.Finite.annotate({ description: 'Alpha channel, 0–1' }).pipe(
      Schema.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(1))
    )
  ),
  hex: optionalField(
    Schema.String.annotate({
      description: 'Hex fallback, populated verbatim when the authored value was hexadecimal',
    }).pipe(Schema.check(Schema.isPattern(/^#[0-9a-fA-F]{6}$/)))
  ),
}).annotate(strictKeysAnnotation('DtcgColorValue'))

/** A DTCG dimension value — a number plus `px` or `rem`, never a raw CSS string. */
export const dtcgDimensionValueSchema = Schema.Struct({
  value: Schema.Finite.annotate({ description: 'Numeric magnitude' }),
  unit: Schema.Literals(['px', 'rem']).annotate({
    description: 'DTCG permits only these two units',
  }),
}).annotate(strictKeysAnnotation('DtcgDimensionValue'))

/** A DTCG duration value — a number plus `ms` or `s`. */
export const dtcgDurationValueSchema = Schema.Struct({
  value: Schema.Finite.annotate({ description: 'Numeric magnitude' }),
  unit: Schema.Literals(['ms', 's']).annotate({ description: 'DTCG permits only these two units' }),
}).annotate(strictKeysAnnotation('DtcgDurationValue'))

// ---------------------------------------------------------------------------
// DTCG tokens
// ---------------------------------------------------------------------------

const withDescription = { $description: optionalField(Schema.String) }

export const dtcgColorTokenSchema = Schema.Struct({
  $type: Schema.Literal('color'),
  $value: dtcgColorValueSchema,
  ...withDescription,
}).annotate(strictKeysAnnotation('DtcgColorToken'))

/**
 * A colour token whose value is an ALIAS of a token of the `color` group,
 * spelt the DTCG way: `{color.<name>}`.
 *
 * An alias rather than a copied colour because a code role names a colour
 * TOKEN, never a literal: the dark document layers its own `color` group over
 * the light one, and the same `{color.clay}` resolves to clay's dark value
 * there, exactly as the running app paints it. A copied value would freeze the
 * light colour into both modes.
 */
export const dtcgColorAliasTokenSchema = Schema.Struct({
  $type: Schema.Literal('color'),
  $value: Schema.String.annotate({
    description: 'A reference to a token of the `color` group, `{color.<name>}`',
    examples: ['{color.clay}'],
  }).check(Schema.isPattern(/^\{color\.[^{}]+\}$/)),
  ...withDescription,
}).annotate(strictKeysAnnotation('DtcgColorAliasToken'))

/**
 * The code-block roles `design.code.tokens` colours, each the alias of the
 * colour token that paints it. Only a role the design colours appears: a role
 * left out keeps the default `github-light` / `github-dark` colour, which is
 * not a token of this app.
 */
export const codeRoleTokensSchema = Schema.Struct({
  comment: optionalField(dtcgColorAliasTokenSchema),
  keyword: optionalField(dtcgColorAliasTokenSchema),
  string: optionalField(dtcgColorAliasTokenSchema),
  constant: optionalField(dtcgColorAliasTokenSchema),
  function: optionalField(dtcgColorAliasTokenSchema),
  tag: optionalField(dtcgColorAliasTokenSchema),
  variable: optionalField(dtcgColorAliasTokenSchema),
}).annotate(strictKeysAnnotation('CodeRoleTokens'))

/**
 * Who chose one step of a ladder the document merges over the platform's.
 *
 * Radius, spacing, breakpoints and durations are exported as the ladder the
 * app SHIPS, the platform's steps under the ones the config declares. A bare
 * merge cannot tell a reader which steps were decided, so each such token says
 * so under the Sovrium extension key, the way the shadow ramp already does.
 * Optional: a token document from an older build carries none, and a token
 * outside a merged ladder has no provenance to report.
 */
const tokenProvenanceExtensionSchema = Schema.Struct({
  [SOVRIUM_EXTENSION_KEY]: Schema.Struct({
    provenance: Schema.Literals(['declared', 'inherited']).annotate({
      description:
        '`declared` when the config wrote this step, `inherited` when the platform supplied it',
    }),
  }).annotate(strictKeysAnnotation('TokenProvenance')),
}).annotate({
  ...strictKeysAnnotation('TokenProvenanceExtension'),
  description: 'Whether this step was declared in the config or inherited from the platform',
})

const withProvenance = {
  $extensions: optionalField(tokenProvenanceExtensionSchema),
}

export const dtcgDimensionTokenSchema = Schema.Struct({
  $type: Schema.Literal('dimension'),
  $value: dtcgDimensionValueSchema,
  ...withDescription,
  ...withProvenance,
}).annotate(strictKeysAnnotation('DtcgDimensionToken'))

export const dtcgDurationTokenSchema = Schema.Struct({
  $type: Schema.Literal('duration'),
  $value: dtcgDurationValueSchema,
  ...withDescription,
  ...withProvenance,
}).annotate(strictKeysAnnotation('DtcgDurationToken'))

/**
 * A DTCG `cubicBezier` value — the four control-point ratios, in order.
 *
 * ─── EASING HAS A DTCG FORM ────────────────────────────────────────────────
 *
 * It is tempting to say "an easing has no DTCG form at all". It does:
 * `design-system-foundation-motion.ts` already PARSES
 * `cubic-bezier(x1, y1, x2, y2)` into exactly these four numbers in order to
 * draw the curve. The type exists, the parser exists, and the inherited curves
 * are `cubic-bezier(...)`.
 *
 * DTCG fixes the length at four and the order at `[P1x, P1y, P2x, P2y]`. The x
 * ordinates are bounded to `0..1` because a control point outside that range is
 * not a valid timing function; the y ordinates are deliberately UNBOUNDED —
 * `emphasized` overshoots at `1.1`, and clamping it would silently rewrite a
 * curve the platform actually ships.
 */
export const dtcgCubicBezierValueSchema = Schema.Tuple([
  Schema.Finite.annotate({
    description: 'P1x, bounded: an x ordinate outside 0..1 is not a curve',
  }).pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(1))),
  Schema.Finite.annotate({ description: 'P1y, unbounded: an overshoot past 1 is a real easing' }),
  Schema.Finite.annotate({ description: 'P2x, bounded as P1x' }).pipe(
    Schema.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(1))
  ),
  Schema.Finite.annotate({ description: 'P2y, unbounded as P1y' }),
]).annotate({ description: 'The four control-point ratios of a cubic-bezier, in DTCG order' })

export const dtcgCubicBezierTokenSchema = Schema.Struct({
  $type: Schema.Literal('cubicBezier'),
  $value: dtcgCubicBezierValueSchema,
  ...withDescription,
}).annotate(strictKeysAnnotation('DtcgCubicBezierToken'))

/**
 * A DTCG `typography` COMPOSITE value — the app's type scale, one step per token.
 *
 * Verified against the published draft rather than recalled, because the same
 * class of mistake already bit this file once (DTCG types a colour `$value` as
 * an OBJECT, not the hex string every in-house token file uses). The composite
 * names five sub-values, and two of them are NOT what a CSS author would guess:
 *
 *  - `fontSize` and `letterSpacing` are **dimensions** — `{value, unit}` with
 *    `unit` restricted to `px` or `rem`. Not CSS strings.
 *  - `lineHeight` is a **number**, NOT a dimension. A unitless ratio, so
 *    `'24px'` has no representation here at all. `design.typeScale` types it as
 *    a number for exactly this reason, which also happens to be the better
 *    practice: a ratio survives a size change, a fixed leading does not.
 *
 * Every member except `fontSize` is optional here. A step declaring only a size
 * is a real and common state — the rest inherit — and inventing values to fill
 * the composite would put numbers into the document that the app does not
 * render, which is the failure `inertDeclarationSchema` exists to prevent.
 *
 * `letterSpacing` in `em` is the one member that can be present in the config
 * and absent here: `em` is the idiomatic tracking unit and DTCG has no form for
 * it, so it is honoured in CSS and reported by path under `unmappable`.
 *
 * @see https://www.designtokens.org/tr/drafts/format/ (§ Typography composite type)
 */
export const dtcgTypographyValueSchema = Schema.Struct({
  fontFamily: optionalField(
    Schema.Union([Schema.String, Schema.Array(Schema.String)]).annotate({
      description: 'Resolved font stack for this step, when it names a declared face',
    })
  ),
  fontSize: dtcgDimensionValueSchema.annotate({ description: 'Rendered size of this step' }),
  fontWeight: optionalField(
    Schema.Finite.annotate({ description: 'Weight, 1–1000 per DTCG' }).pipe(
      Schema.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(1000))
    )
  ),
  letterSpacing: optionalField(
    dtcgDimensionValueSchema.annotate({
      description: 'Tracking. Absent when the author declared it in `em`, which DTCG cannot carry',
    })
  ),
  lineHeight: optionalField(
    Schema.Finite.annotate({
      description: 'Leading as a UNITLESS RATIO. DTCG types this as a number, not a dimension',
    })
  ),
}).annotate(strictKeysAnnotation('DtcgTypographyValue'))

export const dtcgTypographyTokenSchema = Schema.Struct({
  $type: Schema.Literal('typography'),
  $value: dtcgTypographyValueSchema,
  ...withDescription,
  $extensions: optionalField(narrowStepOf(dtcgDimensionValueSchema)),
}).annotate(strictKeysAnnotation('DtcgTypographyToken'))

/** DTCG permits a single font name or an ordered stack. */
export const dtcgFontFamilyTokenSchema = Schema.Struct({
  $type: Schema.Literal('fontFamily'),
  $value: Schema.Union([Schema.String, Schema.Array(Schema.String)]),
  ...withDescription,
}).annotate(strictKeysAnnotation('DtcgFontFamilyToken'))

/** @public */
export type DtcgTypographyValue = typeof dtcgTypographyValueSchema.Type
