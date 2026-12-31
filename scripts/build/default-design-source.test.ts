/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The default design source — the pinned shadcn/ui snapshot completed by the
 * Sovrium remainder (`shadcn-registry-to-design-source.ts`) — makes three
 * claims about `DesignSchema`, and all three are the kind that rot silently.
 * This file makes them executable.
 *
 * 1. The sub-objects marked `satisfies` genuinely SURVIVE a round trip — not
 *    merely "decode without throwing". That distinction is the whole point:
 *    `Schema.Record` DROPS a key whose name fails the key pattern and reports
 *    success, so acceptance proves nothing on its own.
 * 2. The four families the docstring says have no home really are refused or
 *    dropped, so nobody "fixes" the source by moving values into
 *    `design.theme.spacing`, `design.typeScale` or `theme.animations`.
 * 3. The structural invariants the generator relies on hold: every ramp
 *    reference resolves, and no declaration is orphaned.
 *
 * If `DesignSchema` opens to oklch ramps and numeric scales, the tests in the
 * second group are expected to FAIL. That is the signal to move those values
 * into their new typed home and delete the test — not to weaken it.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DesignSchema } from '../../src/domain/models/app/design'
import { defaultDesignSource } from './shadcn-registry-to-design-source'
import { DEFAULT_DENSITY, DEFAULT_SHADOWS, REMAINDER_RADII } from './sovrium-design-remainder'
import type { BlockItem, TokenDecl } from './design-source-types'

const DEFAULT_DESIGN_SOURCE = defaultDesignSource()

/** The snapshot's chart series, as the generator emits them (`#rrggbb`). */
const DEFAULT_CHART_COLORS = Object.fromEntries(
  DEFAULT_DESIGN_SOURCE.v1.light.items.flatMap((item) =>
    item.kind === 'decl' && /^--chart-\d+$/.test(item.property) && typeof item.value === 'string'
      ? [[item.property.slice(2), item.value] as const]
      : []
  )
)

const decode = Schema.decodeUnknownSync(DesignSchema)

/** Decode and assert the value came back UNCHANGED, not merely accepted. */
const survives = (value: unknown): boolean =>
  JSON.stringify(decode(value as never)) === JSON.stringify(value)

describe('the Design-shaped sub-objects round-trip', () => {
  test('the Sovrium radius steps survive `design.radius`', () => {
    expect(survives({ radius: REMAINDER_RADII })).toBe(true)
  })

  test('the elevation ramp survives `design.elevation`', () => {
    expect(survives({ elevation: DEFAULT_SHADOWS })).toBe(true)
  })

  test('the font stacks survive `design.typeScale.families`', () => {
    expect(survives({ typeScale: { families: DEFAULT_DESIGN_SOURCE.scales.fontFamilies } })).toBe(
      true
    )
  })

  test('the chart palette survives `design.colors` — five slots, as hex', () => {
    expect(Object.keys(DEFAULT_CHART_COLORS)).toEqual([
      'chart-1',
      'chart-2',
      'chart-3',
      'chart-4',
      'chart-5',
    ])
    expect(survives({ colors: DEFAULT_CHART_COLORS })).toBe(true)
  })

  test('the density ladder survives `design.density`', () => {
    // Wrapped, not bare: `DEFAULT_DENSITY` is the VALUE of the `density` key,
    // and passing it at the top level decodes to `{}` — every key unknown and
    // silently dropped. That is the same trap the docstring warns about, and it
    // caught this test before this test caught anything.
    expect(survives({ density: DEFAULT_DENSITY })).toBe(true)
  })
})

describe('the families with no home, so the docstring cannot rot', () => {
  test('`theme.colors` ACCEPTS an oklch ramp step', () => {
    // The readback is the DECODED VALUE, not a clean decode: accepting the format
    // and then dropping the value is the worse outcome of the two, and the one
    // `APP-DESIGN-COMPONENTS-006` pins end to end.
    const out = decode({ colors: { 'neutral-50': 'oklch(0.985 0 0)' } } as never)
    expect(out.colors).toEqual({ 'neutral-50': 'oklch(0.985 0 0)' })
  })

  test('`design.colors` REFUSES a var() role chain', () => {
    expect(() => decode({ colors: { bg: 'var(--sv-neutral-50)' } } as never)).toThrow(
      /hex|rgb|hsl/i
    )
  })

  test('`typeScale.steps` REFUSES a rung outside the closed ladder, by name', () => {
    // Through the STRICT decoder, which is the one every entry point uses:
    // `decodeAppConfigObject` sets `onExcessProperty: 'error'`, so a rung the
    // ladder does not name is refused rather than dropped. The lenient decoder
    // above would return `steps: {}` and say nothing, which is exactly the
    // silent-drop failure this ladder is closed to avoid.
    const strict = Schema.decodeUnknownSync(DesignSchema, { onExcessProperty: 'error' })
    expect(() =>
      strict({ typeScale: { steps: { '2xs': { size: '0.6875rem' } } } } as never)
    ).toThrow(/2xs/)
  })

  test('`design.spacing` ACCEPTS a numeric key, which the predecessor could not express', () => {
    const out = decode({ spacing: { '0-5': '0.125rem', '4': '1rem' } } as never)
    expect(out.spacing).toEqual({ '0-5': '0.125rem', '4': '1rem' })
  })

  test('`design.motion.durations` reaches a real ladder rather than a reserved key', () => {
    const out = decode({ motion: { durations: { fast: '120ms' } } } as never)
    expect(out.motion?.durations).toEqual({ fast: '120ms' })
  })
})

describe('the structural invariants the generator relies on', () => {
  // Widened to `BlockItem` before filtering: `as const` narrows every entry to
  // its own exact literal shape, so the union has 100+ members and `.filter`
  // leaves an unusable type — `islandFallback` is absent from the members that
  // do not carry one, which is a type error rather than the `undefined` a reader
  // expects.
  const allItems: readonly BlockItem[] = [
    ...DEFAULT_DESIGN_SOURCE.v1.light.items,
    ...DEFAULT_DESIGN_SOURCE.v1.dark.items,
    ...DEFAULT_DESIGN_SOURCE.roleBridge.items,
    ...DEFAULT_DESIGN_SOURCE.neutralFloor.light.items,
    ...DEFAULT_DESIGN_SOURCE.neutralFloor.dark.items,
  ]
  const declarations: readonly TokenDecl[] = allItems.filter(
    (item): item is TokenDecl => item.kind === 'decl'
  )

  const lightItems: readonly BlockItem[] = [
    ...DEFAULT_DESIGN_SOURCE.v1.light.items,
    ...DEFAULT_DESIGN_SOURCE.roleBridge.items,
    ...DEFAULT_DESIGN_SOURCE.density.root.items,
  ]
  const declaredLight = new Set(
    lightItems
      .filter((item): item is TokenDecl => item.kind === 'decl')
      .map((item) => item.property)
      .filter((property) => property.startsWith('--sv-'))
      .map((property) => property.slice('--sv-'.length))
  )

  test('the walk is not vacuous', () => {
    expect(declarations.length).toBeGreaterThan(150)
    // The light `--sv-*` declarations are the extension set; a floor just under
    // their count catches a walk that reads nothing.
    expect(declaredLight.size).toBeGreaterThanOrEqual(70)
  })

  const declaredLightProperties = new Set(
    lightItems
      .filter((item): item is TokenDecl => item.kind === 'decl')
      .map((item) => item.property)
  )

  test('every reference names a variable the light cascade declares', () => {
    const dangling = declarations.flatMap((decl) => {
      const value = decl.value
      if (typeof value === 'string') return []
      const target = 'ref' in value ? `--sv-${value.ref}` : `--${value.alias}`
      return declaredLightProperties.has(target) ? [] : [`${decl.property} -> ${target}`]
    })
    expect(dangling).toEqual([])
  })

  test('no token is declared twice within one block', () => {
    for (const block of [
      DEFAULT_DESIGN_SOURCE.v1.light,
      DEFAULT_DESIGN_SOURCE.v1.dark,
      DEFAULT_DESIGN_SOURCE.roleBridge,
      DEFAULT_DESIGN_SOURCE.neutralFloor.light,
      DEFAULT_DESIGN_SOURCE.neutralFloor.dark,
    ]) {
      const names = (block.items as readonly BlockItem[])
        .filter((item): item is TokenDecl => item.kind === 'decl')
        .map((item) => item.property)
      expect(new Set(names).size).toBe(names.length)
    }
  })

  test('an islandFallback is only ever declared on a token that has a value', () => {
    const orphaned = declarations
      .filter((decl) => decl.islandFallback !== undefined)
      .filter((decl) => !declaredLight.has(decl.property.slice('--sv-'.length)))
      .map((decl) => decl.property)
    expect(orphaned).toEqual([])
  })

  test('the spacing scale is an ordered list, because a record reorders it', () => {
    // Integer-like keys hoist to the front of a plain object in ascending
    // numeric order. This asserts the ORDER the emitted CSS depends on, which a
    // record cannot carry.
    const keys = DEFAULT_DESIGN_SOURCE.scales.spacings.map(([key]) => key)
    expect(keys.slice(0, 4)).toEqual(['0', 'px', '0-5', '1'])
  })
})

/**
 * The platform type ladder, against the scales it restates.
 *
 * `inherited.platformTypeLadder` is a HAND-WRITTEN table. It has to be: the
 * surrounding object is `as const satisfies` and a computed array widens out of
 * the tuple type, so the rungs are spelled twice in one file — once as
 * `FONT_SIZES` / `FONT_SIZE_LEADINGS`, which the emitter turns into `--text-*`
 * declarations, and once as this table, which the console PRINTS.
 *
 * Nothing asserted the two agreed. The source comment beside the table said
 * "The pairing is asserted, not trusted: see `default-design-source.test.ts`",
 * and until this block that sentence was false — the file it named contained no
 * such assertion. The claim is made true here rather than deleted, because the
 * failure it describes is real and silent: the console would print one set of
 * numbers while every `text-*` utility on the page rendered another, and the
 * reader has no way to tell which half lied.
 *
 * `ADMIN-DESIGN-SYSTEM-052` catches a divergence too — it reads computed style
 * off a live row and compares it with the printed pair — but only for the rungs
 * it walks, at the cost of a browser. This is the whole ladder, exactly, for
 * free.
 */
/** `0.8125rem` → 13. The root is 16px, which is what `sizePx` is quoted at. */
const remToPx = (value: string): number => Number.parseFloat(value) * 16

describe('the platform type ladder restates the scales it is drawn from', () => {
  // Widened to the PUBLISHED shape rather than read at its `as const` literal
  // type. The source is `as const satisfies`, so every rung name and every pixel
  // value is its own literal type — and an assertion against a literal union is
  // checked by the compiler instead of at runtime, which is the opposite of what
  // this block is for. `DesignSource['inherited']['platformTypeLadder']` is the
  // type the rest of the system consumes, so asserting at it is both honest and
  // the only spelling that lets these comparisons run.
  const ladder: readonly (readonly [string, number, number])[] =
    DEFAULT_DESIGN_SOURCE.inherited.platformTypeLadder
  const sizes = DEFAULT_DESIGN_SOURCE.scales.fontSizes as Readonly<Record<string, string>>
  const leadings = DEFAULT_DESIGN_SOURCE.scales.fontSizeLeadings as Readonly<Record<string, string>>

  test('every rung is present, once, in the order the scale declares it', () => {
    // ORDER, not just membership: the ladder is published "in ascending size
    // order" by `typeLadderResponseSchema`, and the console draws it in the
    // order it arrives. A set comparison would let the table be shuffled.
    expect(ladder.map(([utility]) => utility)).toEqual(
      Object.keys(sizes).map((rung) => `text-${rung}`)
    )
  })

  test('each printed size is the rung the emitter declares', () => {
    for (const [utility, sizePx] of ladder) {
      const rung = utility.slice('text-'.length)
      expect(sizePx, `${utility} prints a size the scale does not declare`).toBe(
        remToPx(sizes[rung] as string)
      )
    }
  })

  test('each printed leading is the modifier the emitter declares', () => {
    for (const [utility, sizePx, leadingPx] of ladder) {
      const rung = utility.slice('text-'.length)
      const leading = leadings[rung] as string

      // Two spellings, both live in the scale. `calc(<leading-rem> /
      // <size-rem>)` is Tailwind's own, kept because it makes the target
      // readable; a bare number is the unitless ratio used where leading and
      // size coincide.
      const calc = /^calc\(\s*([\d.]+)\s*\/\s*([\d.]+)\s*\)$/.exec(leading)
      if (calc) {
        expect(leadingPx, `${utility} prints a leading the scale does not declare`).toBe(
          remToPx(calc[1] as string)
        )
        // AND the denominator is this rung's own size. The ratio is what the
        // browser actually multiplies by, so a correct numerator over a stale
        // denominator renders at neither number while printing the right one.
        expect(remToPx(calc[2] as string), `${utility}'s leading is divided by a stale size`).toBe(
          sizePx
        )
      } else {
        expect(leadingPx, `${utility} prints a leading the scale does not declare`).toBe(
          Number.parseFloat(leading) * sizePx
        )
      }
    }
  })

  test('the two rungs Tailwind has no name for are present, and are the ladder’s own', () => {
    // `2xs` and `md` are the discriminating evidence that this ladder is
    // Sovrium's rather than Tailwind's: Tailwind ships neither, so a revert to
    // its defaults — or to the `--font-size-*` namespace no utility ever read —
    // loses exactly these two.
    expect(ladder.map(([utility]) => utility)).toContain('text-2xs')
    expect(ladder.map(([utility]) => utility)).toContain('text-md')
  })

  test('sizes ascend strictly, which is what makes it a ladder', () => {
    const printed = ladder.map(([, sizePx]) => sizePx)
    expect(printed).toEqual([...printed].sort((a, b) => a - b))
    expect(new Set(printed).size).toBe(printed.length)
  })
})
