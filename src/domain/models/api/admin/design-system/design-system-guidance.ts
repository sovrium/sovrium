/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The Sovrium guidance layer of the design-system document
 * (`design-system.ts`): everything Sovrium adds that DTCG has no home for,
 * carried under the document's `$extensions`.
 */

import { Schema, Struct } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { strictKeysAnnotation } from '@/domain/kernel/config-parsing/strict-keys'
import { SOVRIUM_EXTENSION_KEY } from './design-system-extension'

// ---------------------------------------------------------------------------
// The Sovrium guidance layer, carried in `$extensions`
// ---------------------------------------------------------------------------

/** Per-token usage guidance, mirroring `design.colorRoles`. */
export const colorRoleGuidanceSchema = Schema.Struct({
  usage: optionalField(
    Schema.String.annotate({
      description: 'What this colour is for, and what it must not be used for',
    })
  ),
  pairsWith: optionalField(
    Schema.String.annotate({ description: 'The token this one is designed to sit against' })
  ),
  value: optionalField(Schema.String.annotate({ description: 'The light-scheme value' })),
  dark: optionalField(Schema.String.annotate({ description: 'The dark-scheme value' })),
}).annotate(strictKeysAnnotation('ColorRoleGuidance'))

/** Per-component usage guidance, mirroring `design.components`. */
export const componentGuidanceSchema = Schema.Struct({
  usage: optionalField(Schema.String),
  when: optionalField(Schema.String),
  dont: optionalField(Schema.String),
}).annotate(strictKeysAnnotation('ComponentGuidance'))

/**
 * The mark and its placement rules, mirroring `design.logo`.
 *
 * `src` / `srcDark` are carried VERBATIM as the author declared them —
 * root-relative or `https://`, never rewritten to an absolute URL. A design
 * system that silently absolutised its own asset paths would publish a document
 * that only resolves against the host it was generated on, which is precisely
 * the property that makes a charter shareable.
 */
export const logoGuidanceSchema = Schema.Struct({
  src: Schema.String.annotate({ description: 'The primary mark, as declared' }),
  srcDark: optionalField(
    Schema.String.annotate({ description: 'The variant shown in dark mode (the light-ink file)' })
  ),
  alt: Schema.String.annotate({ description: 'Accessible name of the mark' }),
  clearSpace: optionalField(
    Schema.String.annotate({ description: 'Exclusion zone, stated relative to the mark' })
  ),
  minWidth: optionalField(Schema.String.annotate({ description: 'Smallest reproduction width' })),
  misuse: optionalField(
    Schema.Array(Schema.String).annotate({ description: 'What must never be done to the mark' })
  ),
}).annotate(strictKeysAnnotation('LogoGuidance'))

/** Imagery and iconography rules, mirroring `design.imagery`. */
export const imageryGuidanceSchema = Schema.Struct({
  principles: optionalField(Schema.Array(Schema.String)),
  photography: optionalField(Schema.Array(Schema.String)),
  iconSet: optionalField(Schema.String),
  patterns: optionalField(Schema.Array(Schema.String)),
}).annotate(strictKeysAnnotation('ImageryGuidance'))

/** Voice and tone, mirroring `design.voice`. */
export const voiceGuidanceSchema = Schema.Struct({
  personality: optionalField(Schema.Array(Schema.String)),
  pronoun: optionalField(Schema.String),
  prefer: optionalField(Schema.Array(Schema.String)),
  avoid: optionalField(Schema.Array(Schema.String)),
  tone: optionalField(
    Schema.Struct({
      empty: optionalField(Schema.String),
      loading: optionalField(Schema.String),
      error: optionalField(Schema.String),
      success: optionalField(Schema.String),
      destructive: optionalField(Schema.String),
    }).annotate(strictKeysAnnotation())
  ),
}).annotate(strictKeysAnnotation('VoiceGuidance'))

/**
 * A per-zone voice override, mirroring `design.zones[].voice`.
 *
 * DERIVED from {@link voiceGuidanceSchema} rather than re-typed, because it IS
 * the base voice minus one field, and re-typing it would let the two drift: a
 * field added to `design.voice` would reach the base contract and silently miss
 * the overrides, which is the exact shape of the bug that kept `design.imagery`
 * out of the console. `.omit()` preserves `.strict()`, so this rejects an
 * unknown key AND rejects `personality` by name.
 *
 * `personality` is absent deliberately, mirroring `ZoneVoiceOverrideSchema`: it
 * is app IDENTITY, not situational register. A zone that is a different
 * personality is a different app.
 */
export const zoneVoiceGuidanceSchema = Schema.Struct(
  Struct.omit(voiceGuidanceSchema.fields, ['personality'])
).annotate(strictKeysAnnotation('ZoneVoiceGuidance'))

/**
 * One zone of the app's zone map, mirroring `design.zones[]`.
 *
 * A voice override here is per-FIELD: a declared field replaces the same field
 * of `design.voice` for the routes this pattern governs, and an undeclared one
 * inherits. The document carries only what the author DECLARED — resolving the
 * inheritance into each entry would publish the base voice five times over and
 * leave no consumer able to tell an override from an inherited default.
 */
export const designZoneGuidanceSchema = Schema.Struct({
  pattern: Schema.String.annotate({
    description: "Declared route pattern this zone governs, or the catch-all 'everything else'",
  }),
  zone: Schema.String.annotate({ description: 'The zone this pattern belongs to' }),
  voice: optionalField(
    zoneVoiceGuidanceSchema.annotate({
      description: 'How this zone departs from `design.voice`, field by field',
    })
  ),
}).annotate(strictKeysAnnotation('DesignZoneGuidance'))

/**
 * One declared-but-inert theme value.
 *
 * THE HONEST REPRESENTATION OF A FIELD THE RENDERER DISCARDS, and the reason
 * this schema exists at all: an agent handed this document will OBEY it, so a
 * value that validates and then reaches nothing must never appear in the token
 * tree as though it ships.
 *
 * Three candidate representations were considered:
 *
 *  - **Emit it as a live token.** Refused outright — it is the failure this
 *    whole export is supposed to prevent.
 *  - **`$deprecated: '<explanation>'`.** DTCG does define `$deprecated` with a
 *    string form, and a conformant consumer understands it. But "deprecated"
 *    means *this worked and is going away*; these fields never worked. Using
 *    it would be standard-conformant and semantically false, and the token
 *    would still sit in the tree for a naive consumer to emit.
 *  - **Omit from the tree AND record here.** Chosen. The token tree then
 *    contains only what actually ships — so no consumer can act on a phantom —
 *    while the author's declaration is not silently swallowed: they can see
 *    that Sovrium received it and did nothing with it, which is the fact they
 *    need in order to stop maintaining it.
 */
export const inertDeclarationSchema = Schema.Struct({
  path: Schema.String.annotate({
    description: "Config path of the declaration, e.g. 'theme.fonts.body.lineHeight'",
  }),
  declared: Schema.String.annotate({ description: 'The value the author wrote, verbatim' }),
  reason: Schema.String.annotate({ description: 'Why it does not reach the rendered app' }),
}).annotate(strictKeysAnnotation('InertDeclaration'))

/**
 * A value the app ships, and whether the operator chose it.
 *
 * ─── THE MERGE LOSES A FACT THE SURFACE KEEPS, SO IT IS CARRIED ────────────
 *
 * Foundations draws `{ ...INHERITED, ...declared }` — the ramp the app actually
 * moves and elevates on, not the subset its config names. The export must agree
 * with the surface or it documents a different system than the console does,
 * and an admin design system spec already argues that failure for breakpoints:
 * *"an app reports the breakpoints it DECLARED rather than the ones it SHIPS…
 * Inheritance is precisely what an author cannot learn by reading their own
 * config, which is what this console is for."*
 *
 * But a BARE merge is worse than either half alone for the reader this export
 * exists for. An agent handed five shadows cannot tell the one the operator
 * chose from the four Sovrium supplied, so it treats platform defaults as
 * intentional and preserves them as if they were decisions. `provenance` is
 * what keeps the merge honest.
 */
export const providedValueSchema = Schema.Struct({
  value: Schema.String.annotate({ description: 'The value as the renderer applies it' }),
  provenance: Schema.Literals(['declared', 'inherited']).annotate({
    description: 'Whether the operator wrote this value or the platform supplied it',
  }),
}).annotate(strictKeysAnnotation('ProvidedValue'))

/** One component type as the catalogue publishes it. */
export const catalogueEntrySchema = Schema.Struct({
  type: Schema.String.annotate({
    description: 'The type literal, exactly as the schema spells it',
  }),
  category: Schema.String.annotate({
    description: 'The published category the registry places it in',
  }),
  variants: optionalField(
    Schema.Array(Schema.String).annotate({
      description: 'The variant axis, where the type declares one; absent, never empty',
    })
  ),
  /**
   * Why this type is not drawn. Present only for a refused type, and carrying
   * the type's OWN sentence: fifteen types are refused for ten distinct
   * reasons, and `tab-panel` — schema-accepted with no renderer behind it —
   * is a fact nothing else in the product states.
   */
  excludedReason: optionalField(
    Schema.String.annotate({ description: 'The type-specific reason it is not drawn' })
  ),
}).annotate(strictKeysAnnotation('CatalogueEntry'))

/** Everything Sovrium adds that DTCG has no home for. */
export const sovriumDesignExtensionSchema = Schema.Struct({
  principles: optionalField(Schema.Array(Schema.String)),
  logo: optionalField(logoGuidanceSchema),
  imagery: optionalField(imageryGuidanceSchema),
  voice: optionalField(voiceGuidanceSchema),
  /**
   * The language `voice.pronoun` and each zone's `voice.pronoun` are written
   * in: the app's default language, carried only when the app declares more
   * than one, the one case where a bare pronoun is half true. It sits here
   * rather than inside the pronoun because `voice` mirrors `design.voice`, and
   * here rather than in the renderers because the brief is a projection of this
   * document alone: the share reader has no config to read a language from.
   */
  voiceLanguage: optionalField(
    Schema.String.annotate({
      description:
        'The default language `voice.pronoun` is written in, present when the app declares several languages',
    })
  ),
  colorRoles: optionalField(Schema.Record(Schema.String, colorRoleGuidanceSchema)),
  components: optionalField(Schema.Record(Schema.String, componentGuidanceSchema)),
  /** The zone map — which route family is which register. See {@link designZoneGuidanceSchema}. */
  zones: optionalField(Schema.Array(designZoneGuidanceSchema)),
  /**
   * The elevation ramp this app SHIPS — inherited merged under declared.
   *
   * ─── WHY HERE AND NOT IN THE DTCG TREE ─────────────────────────────────
   *
   * A DTCG `shadow` needs a decomposed `{color, offsetX, offsetY, blur,
   * spread}`, and parsing arbitrary `box-shadow` back into it fails exactly
   * where it matters — multiple layers, `inset`, colour functions. Three of
   * the five inherited steps are two-layer. So the document still emits NO
   * `shadow` group, an admin design system spec still holds, and the raw string
   * still appears under `unmappable` for anything declared.
   *
   * This is ADDITIVE to that, not a replacement for it: a consumer that wants
   * a faithful DTCG shadow still gets nothing, and a consumer that wants to
   * know what the app actually elevates with now gets the whole ramp.
   */
  shadows: optionalField(Schema.Record(Schema.String, providedValueSchema)),
  /**
   * The component catalogue — every type this instance ships, with its
   * category, its variant axis where the schema declares one, and the reason
   * it is not drawn where it is not.
   */
  catalogue: optionalField(Schema.Array(catalogueEntrySchema)),
  /** Raw CSS declarations with no faithful DTCG form (shadows, `clamp()` spacing, …). */
  unmappable: optionalField(Schema.Record(Schema.String, Schema.String)),
  /** Declared values the renderer discards — see `inertDeclarationSchema`. */
  inert: optionalField(Schema.Array(inertDeclarationSchema)),
}).annotate(strictKeysAnnotation('SovriumDesignExtension'))

export const designSystemExtensionsSchema = Schema.Struct({
  [SOVRIUM_EXTENSION_KEY]: sovriumDesignExtensionSchema,
}).annotate(strictKeysAnnotation('DesignSystemExtensions'))

/** @public */
export type SovriumDesignExtension = typeof sovriumDesignExtensionSchema.Type
/** @public */
export type InertDeclaration = typeof inertDeclarationSchema.Type
