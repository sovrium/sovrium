/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * The scalar VALUE grammars every design foundation ladder is built from, and
 * the record wrapper that turns one into a named ladder.
 *
 * **Not the same file as `token-value-dtcg-service.ts`**, its sibling in this
 * directory, which is why both names say what they are. This file holds Effect
 * Schema DEFINITIONS: the grammars an authored value must match to decode,
 * imported by the foundation schemas beside it (`breakpoints`, `color-roles`,
 * `colors`, `elevation`, `motion`, `radius`, `spacing`). That one is a SERIALISER with no
 * schema in it: it turns an already-decoded CSS string into the W3C DTCG
 * structured form for export, and is reached only from the admin design-system
 * use-cases. Neither imports the other.
 *
 * ## Why this file exists
 *
 * The foundation keys — `design.spacing`, `design.motion` and their neighbours —
 * are all named ladders of scalar values, so they take the grammars and the
 * record wrapper from here rather than each from a copy of its own.
 * `design.scales` is refused by `removed-keys.ts`, which names where each of its
 * ladders lives.
 *
 * Not every dimension grammar is here. `type-scale.ts` and `density.ts` each
 * declare the same `DIMENSION_PATTERN` privately, and `logo.ts` declares a
 * stricter one that refuses a negative length. The tracking grammar, the only one
 * that takes `em`, belongs to `type-scale.ts` alone.
 *
 * ## The record-level check is load-bearing
 *
 * Effect v4's `Schema.Record` **silently DROPS** an entry whose KEY fails its
 * key schema — no error, no diagnostic, the value simply is not there. So a key
 * schema would tell the author the config is valid while the step reached
 * nothing. Every ladder here therefore keys on a plain `Schema.String`, which can
 * never fail, and checks the key SHAPE at the RECORD level where a malformed
 * key survives to be named in the message.
 */

/**
 * A number with `px` or `rem` — the two units DTCG's `dimension` type permits.
 *
 * Used by font sizes and by every spacing step. A fluid `clamp(…)` is refused
 * deliberately: fluid type is a layout technique belonging to the element that
 * needs it, whereas a ladder is a set of fixed, quotable steps.
 */
export const DIMENSION_PATTERN = /^-?(?:\d+\.?\d*|\.\d+)(?:px|rem)$/

/** A CSS time: a number with `ms` or `s`. */
export const DURATION_PATTERN = /^\d+(?:\.\d+)?(?:ms|s)$/

/**
 * A CSS easing: a four-number `cubic-bezier()`, a `steps()`, or a keyword.
 *
 * `cubic-bezier` is listed first because it is the only form that maps onto
 * DTCG's `cubicBezier` type faithfully; a keyword has no four-number form, and
 * translating one into the bezier the spec says it equals would be an
 * interpretation rather than a projection.
 */
export const EASING_PATTERN =
  /^cubic-bezier\(|^steps\(|^(?:linear|ease|ease-in|ease-out|ease-in-out|step-start|step-end)$/

/**
 * A ladder step name: kebab-case, digits allowed anywhere.
 *
 * Digits are the whole point — `2xs`, `4`, `0-5` and `px` are all real steps in
 * the default ladder, and it is exactly the digit that `SpacingConfigSchema`'s
 * key pattern refuses.
 */
export const LADDER_KEY_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/**
 * Wrap a value schema in a record whose keys are open but SHAPE-CHECKED.
 *
 * @param value - The schema every step's value must satisfy
 * @param path - The full config path, quoted verbatim in the key-shape message
 * @param keyTitle - JSON Schema title for the key node
 * @param options - `keyExamples`, representative step names for the published
 *   schema, and `description`, what the whole ladder is FOR
 */
export const ladderRecord = <S extends Schema.Top>(
  value: S,
  path: string,
  keyTitle: string,
  options: {
    readonly keyExamples: readonly string[]
    /** What this whole ladder is FOR, for the published JSON Schema. */
    readonly description?: string
  }
): Schema.Codec<Readonly<Record<string, S['Type']>>, Readonly<Record<string, S['Encoded']>>> =>
  Schema.Record(
    Schema.String.annotate({
      title: keyTitle,
      description: 'Scale step name. It becomes the suffix of the generated utility',
      examples: [...options.keyExamples],
    }),
    value
  )
    // Annotated HERE and not after the pipe: a description attached to the
    // key-shape `makeFilter` below never reaches the published JSON Schema,
    // because a filter emits no node for it to land on.
    .annotate(options.description === undefined ? {} : { description: options.description })
    .pipe(
      Schema.check(
        Schema.makeFilter((entries: Readonly<Record<string, unknown>>) => {
          const offender = Object.keys(entries).find((name) => !LADDER_KEY_PATTERN.test(name))
          if (offender === undefined) return true
          return `\`${path}\` declares the step '${offender}', which is not a usable scale key. A step name is lowercase letters, digits and hyphens (\`2xs\`, \`4\`, \`0-5\`, \`px\`) — it becomes the suffix of a generated utility, so a name that cannot appear in a class name reaches nothing.`
        })
      )
    ) as never

/**
 * A record whose keys are open at the SCHEMA level and checked at the RECORD
 * level, for a foundation whose values are free-form CSS strings.
 *
 * ## Why this exists rather than a re-export of the theme record
 *
 * The five theme-block records — `colors`, `spacing`, `shadows`, `borderRadius`,
 * `breakpoints` — all key on a CHECKED `Schema.String`, and Effect v4 silently
 * DROPS an entry whose key fails a key schema. With `onExcessProperty: 'error'`
 * set:
 *
 * ```
 * borderRadius { Rounded: '1rem' }  → DECODED as {}
 * shadows      { Card: 'none' }     → DECODED as {}
 * breakpoints  { 'md-wide': '…' }   → DECODED as {}
 * colors       { Primary: '#…' }    → DECODED as {}
 * spacing      { '4': '1rem' }      → DECODED as {}
 * ```
 *
 * Values still throw; only keys vanish. So a config with one capitalised radius
 * name is told it is valid, and the radius is gone — no error, no diagnostic,
 * no rendered token. `design.ramps` and `design.colorRoles` are arranged to
 * avoid exactly that, and a foundation key that re-exported the theme record
 * would not.
 *
 * Wrapping the existing record in a check does NOT work, and the reason is worth
 * stating: the check runs after the decode, by which point the offending key has
 * already been dropped and the checker sees `{}`. The key schema has to be a
 * plain `Schema.String` — which can never fail, so nothing is ever dropped — and
 * the shape has to be asserted where the key still exists.
 *
 * ## What this adds
 *
 * A config whose keys are well-formed decodes and emits exactly as through the
 * theme record. A config with a malformed key is told about it instead of
 * silently losing the token.
 */
const EMPTY_RETIRED_KEYS: ReadonlyMap<string, string> = new Map()

export const guardedKeyRecord = <S extends Schema.Top>(
  value: S,
  options: {
    readonly path: string
    readonly pattern: RegExp
    readonly keyHint: string
    readonly keyTitle: string
    readonly keyExamples: readonly string[]
    /**
     * Keys this foundation refuses by name, each mapped to the sentence that names
     * its replacement.
     *
     * Checked BEFORE the grammar, and that order is the whole point: a retired
     * key is usually still well formed, so the grammar filter would either pass
     * it through or — once it is dropped from `pattern` — refuse it with the
     * generic "not a usable key" hint, which names the offence and not the
     * remedy. An author who wrote the key when it worked needs the remedy.
     *
     * Same contract as `removed-keys.ts` one level up, which does this for a
     * removed PROPERTY of a Struct; this is the same duty for a removed KEY of
     * an open record, where no excess-property report ever fires because every
     * string is a structurally valid key.
     */
    readonly retiredKeys?: ReadonlyMap<string, string>
    /** What this whole record is FOR, for the published JSON Schema. */
    readonly description?: string
  }
): Schema.Codec<Readonly<Record<string, S['Type']>>, Readonly<Record<string, S['Encoded']>>> =>
  Schema.Record(
    Schema.String.annotate({
      title: options.keyTitle,
      description: options.keyHint,
      examples: [...options.keyExamples],
    }),
    value
  )
    // Annotated HERE and not after the pipe — see `ladderRecord` above.
    .annotate(options.description === undefined ? {} : { description: options.description })
    .pipe(
      Schema.check(
        Schema.makeFilter((entries: Readonly<Record<string, unknown>>) => {
          const names = Object.keys(entries)
          const retired = options.retiredKeys ?? EMPTY_RETIRED_KEYS
          const retiredOffender = names.find((name) => retired.has(name))
          if (retiredOffender !== undefined) return retired.get(retiredOffender) ?? true
          const offender = names.find((name) => !options.pattern.test(name))
          if (offender === undefined) return true
          return `\`${options.path}\` declares '${offender}', which is not a usable key. ${options.keyHint}`
        })
      )
    ) as never

/** One rung of a spacing or font-size ladder. */
export const DimensionValueSchema = Schema.String.pipe(
  Schema.check(
    Schema.isPattern(DIMENSION_PATTERN, {
      message: 'A dimension must be a number followed by `px` or `rem` (e.g. `0.25rem`, `1px`).',
    })
  ),
  Schema.annotate({ title: 'Dimension', examples: ['0.25rem', '1px'] })
)

/** One rung of a motion duration ladder. */
export const DurationValueSchema = Schema.String.pipe(
  Schema.check(
    Schema.isPattern(DURATION_PATTERN, {
      message: 'A duration must be a number followed by `ms` or `s` (e.g. `180ms`).',
    })
  ),
  Schema.annotate({ title: 'Duration', examples: ['0ms', '180ms'] })
)

/** One entry of a motion easing set. */
export const EasingValueSchema = Schema.String.pipe(
  Schema.check(
    Schema.isPattern(EASING_PATTERN, {
      message:
        'An easing must be a `cubic-bezier(…)`, a `steps(…)`, or a CSS keyword (`linear`, `ease`, `ease-in`, `ease-out`, `ease-in-out`, `step-start`, `step-end`).',
    })
  ),
  Schema.annotate({ title: 'Easing', examples: ['cubic-bezier(0.2, 0, 0, 1)', 'linear'] })
)
