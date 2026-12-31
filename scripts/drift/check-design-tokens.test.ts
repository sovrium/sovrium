/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the design-token drift gate.
 *
 * The three surfaces are GENERATED from one source, so the gate reads the
 * OBJECT and only needs to parse the one artifact that is CSS text — the
 * emitted layer, via `extractSvValues`.
 *
 * Covered here: the pure helpers, and the gate's contract against the REAL
 * repository. The four detection classes (a hand-edited `TOKENS` value, a token
 * dropped from the emitted layer, a hand-edited inherited projection, and a
 * spent `islandFallback` exception) are asserted here through the invariants
 * that make them detectable, rather than by mutating committed files from a
 * unit test.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_ISLAND_FALLBACKS,
  DEFAULT_SCALE_VALUES,
  DEFAULT_SHADCN_LIGHT_VALUES,
  DEFAULT_SV_LIGHT_VALUES,
} from '../../src/domain/models/app/design/default-design.generated'
import { TOKENS } from '../../src/presentation/design/tokens.generated'
import { compareDesktopTheme } from '../lib/drift/desktop-theme-map'
import {
  camelToKebab,
  desktopLightBlock,
  extractBareColorRegistrations,
  extractNamedValues,
  extractSvValues,
  isAliasValue,
  isToleratedAlias,
  normalizeCssValue,
  readSupersededSvTokens,
  runDesignTokenDrift,
  svKey,
} from './check-design-tokens'

describe('normalizeCssValue', () => {
  test('collapses internal whitespace so equivalent values compare equal', () => {
    expect(normalizeCssValue('oklch(0.985  0.003   75)')).toBe('oklch(0.985 0.003 75)')
  })

  test('trims surrounding whitespace and newlines', () => {
    expect(normalizeCssValue('\n  oklch(0.56 0.011 60)  ')).toBe('oklch(0.56 0.011 60)')
  })
})

describe('camelToKebab', () => {
  test('converts a role name to its --sv-* spelling', () => {
    expect(camelToKebab('primarySubtleFg')).toBe('primary-subtle-fg')
  })

  test('splits a trailing number, which is how the ramp steps are named', () => {
    expect(camelToKebab('neutral50')).toBe('neutral-50')
    expect(camelToKebab('neutral100')).toBe('neutral-100')
    // There is no `fontSize2xl` case: `TOKENS` carries no `fontSize*` key —
    // `tokens.generated.ts` says so in as many words — and a helper test whose
    // example the gate can never see documents a shape rather than a contract.
    // Every digit-bearing key the gate actually meets is a trailing ramp step,
    // which is what the two assertions above are.
  })
})

describe('extractSvValues', () => {
  test('maps kebab token names to normalised values', () => {
    const values = extractSvValues(
      ':root { --sv-bg: oklch(0.985  0 0); --sv-fg: oklch(0.14 0 0); }'
    )
    expect(values.get('bg')).toBe('oklch(0.985 0 0)')
    expect(values.get('fg')).toBe('oklch(0.14 0 0)')
  })

  test('captures var() indirection verbatim', () => {
    const values = extractSvValues(':root { --sv-primary: var(--color-primary, oklch(0.2 0 0)); }')
    expect(values.get('primary')).toBe('var(--color-primary, oklch(0.2 0 0))')
  })

  test('ignores non-sv custom properties', () => {
    const values = extractSvValues(':root { --color-primary: red; --sv-bg: white; }')
    expect(values.has('bg')).toBe(true)
    expect(values.size).toBe(1)
  })
})

describe('the source covers the catalogue it derives', () => {
  test('every TOKENS key resolves to a shadcn variable, a token or a scale in the source', () => {
    const unresolved = Object.keys(TOKENS).filter((key) => {
      const kebab = camelToKebab(key)
      return (
        DEFAULT_SHADCN_LIGHT_VALUES[kebab] === undefined &&
        DEFAULT_SV_LIGHT_VALUES[kebab] === undefined &&
        DEFAULT_SCALE_VALUES[kebab] === undefined
      )
    })
    expect(unresolved).toEqual([])
  })

  test('the comparison is not vacuous — the catalogue is the whole of it', () => {
    // A floor on the floor: if this drops, `MIN_COMPARED_VALUES` is guarding a
    // set far smaller than the one it claims to guard.
    //
    // A type-ladder rung has no entry in the catalogue: a rung is carried by its
    // own utility, so nothing needs a fallback copy of it.
    //
    // Keep a ~10% margin when re-deriving it: a floor set just below the current
    // number turns the next honest deletion into a build failure, which is how a
    // floor stops being read and starts being edited.
    expect(Object.keys(TOKENS).length).toBeGreaterThan(133)
  })
})

describe('the frozen islandFallback set', () => {
  test('every declared divergence genuinely diverges', () => {
    // A declared exception whose two sides now agree is dead weight, and the
    // gate errors on it so the set can only ratchet DOWN. This asserts the
    // committed state satisfies that, which is what keeps that error reachable
    // rather than theoretical.
    const spent = Object.entries(DEFAULT_ISLAND_FALLBACKS).filter(
      ([token, fallback]) => DEFAULT_SV_LIGHT_VALUES[token] === fallback
    )
    expect(spent).toEqual([])
  })

  test('each declared divergence is the value the island actually inlines', () => {
    const mismatched = Object.entries(DEFAULT_ISLAND_FALLBACKS).filter(([token, fallback]) => {
      const key = Object.keys(TOKENS).find((candidate) => camelToKebab(candidate) === token)
      return key !== undefined && TOKENS[key as keyof typeof TOKENS] !== fallback
    })
    expect(mismatched).toEqual([])
  })
})

describe('runDesignTokenDrift against the real repository', () => {
  const outcome = runDesignTokenDrift()

  test('the committed derivations agree with the source', () => {
    expect(outcome.report).toContain('Every derivation agrees with the design source')
    expect(outcome.ok).toBe(true)
  })

  test('the report names its own scope rather than passing silently', () => {
    // A gate that prints only a tick cannot be told apart from one that ran no
    // rules at all. Every population it compared is named in the report.
    expect(outcome.report).toContain('Source --sv-* tokens:')
    expect(outcome.report).toContain('Values compared:')
    expect(outcome.report).toContain('Island sv-* references:')
  })

  test('the recipe scan still reaches every RECIPE_DIRS entry', () => {
    // `RECIPE_DIRS` is ONE directory, `src/presentation/design/`, because a recipe
    // reachable by both an island and an SSR renderer can live in neither tree
    // (`eslint-plugin-boundaries` forbids the import both ways). The hazard this
    // test exists for: a directory that moves or is mis-pointed makes the walk
    // return NOTHING, silently, and every rule fed by it passes over the empty
    // set.
    //
    // So the floor counts what the walk REACHED — `*-default-classes.ts` files per
    // directory, printed on the `Recipe files walked:` line — and never what those
    // files happen to contain. Every listed directory must yield at least one
    // recipe, the design leaf must be among them, and the total must clear 20. The
    // margin absorbs recipe deletions, while a scan narrowed to a stray
    // subdirectory or an empty root falls under it.
    const walked = /Recipe files walked:\s+(\d+) \(([^)]*)\)/.exec(outcome.report)
    expect(walked).not.toBeNull()
    const perDir = new Map(
      (walked?.[2] ?? '')
        .split(', ')
        .filter((entry) => entry.length > 0)
        .map((entry) => {
          const [dir = '', count = '0'] = entry.split(': ')
          return [dir, Number(count)] as const
        })
    )
    expect(perDir.has('src/presentation/design')).toBe(true)
    // Named rather than counted, so a red run says WHICH directory came back empty.
    expect([...perDir].filter(([, count]) => count === 0).map(([dir]) => dir)).toEqual([])
    expect(Number(walked?.[1])).toBeGreaterThanOrEqual(20)
  })

  test('the sv-* reference count is reported but deliberately NOT floored', () => {
    // `Island sv-* references:` only goes DOWN (ADR-045). A floor on it would fail
    // on progress, not on a narrowed scan — reach is proven by the recipe-file
    // floor above. The line stays, as a number.
    expect(/Island sv-\* references:\s+\d+/.test(outcome.report)).toBe(true)
  })

  test('the declared divergences are reported, not hidden', () => {
    expect(outcome.report).toContain('Declared island-fallback divergences')
    for (const token of Object.keys(DEFAULT_ISLAND_FALLBACKS)) {
      expect(outcome.report).toContain(`sv-${token}:`)
    }
  })
})

describe('the --sv-* alias layer tolerance', () => {
  test('the ledger is read defensively: absent, garbage and non-arrays tolerate nothing', () => {
    expect(readSupersededSvTokens(undefined).size).toBe(0)
    expect(readSupersededSvTokens('not json').size).toBe(0)
    expect(readSupersededSvTokens('{}').size).toBe(0)
    expect(readSupersededSvTokens('[]').size).toBe(0)
  })

  test('only --sv-* rows are read, under any of the three spellings', () => {
    const ledger = readSupersededSvTokens(
      JSON.stringify([
        { token: '--sv-primary', replacement: '--primary', deleteBy: '0.40.0', reason: 'alias' },
        { token: 'sv-border' },
        { token: '--chart-1' },
        { path: 'src/x.ts' },
      ])
    )
    expect([...ledger].sort()).toEqual(['border', 'primary'])
    expect(svKey('--sv-bg-raised')).toBe('bg-raised')
  })

  test('an alias is a bare var() of one name; a fallback or a literal is not', () => {
    expect(isAliasValue('var(--primary)')).toBe(true)
    expect(isAliasValue(' var(--primary) ')).toBe(true)
    expect(isAliasValue('var(--primary, #fff)')).toBe(false)
    expect(isAliasValue('oklch(0.5 0 0)')).toBe(false)
  })

  test('tolerance needs BOTH a ledger row and the alias spelling', () => {
    const ledger = new Set(['primary'])
    expect(isToleratedAlias('primary', 'var(--primary)', ledger)).toBe(true)
    expect(isToleratedAlias('primary', 'oklch(0.5 0 0)', ledger)).toBe(false)
    expect(isToleratedAlias('accent', 'var(--accent)', ledger)).toBe(false)
  })

  test('shadcn variables are read by name, and the last declaration wins', () => {
    const css =
      ':root {\n  --background: oklch(1 0 0);\n  --sv-bg: var(--background);\n  --ring:  #aaa ;\n  --ring: #bbb;\n}'
    expect([...extractNamedValues(css, ['background', 'ring', 'card'])]).toEqual([
      ['background', 'oklch(1 0 0)'],
      ['ring', '#bbb'],
    ])
  })

  test('colour registrations onto a bare variable are read; --sv-* targets are not', () => {
    const css =
      '@theme {\n  --color-card: var(--card);\n  --color-bg: var(--sv-bg);\n  --color-neutral-50: oklch(0.98 0 0);\n}'
    expect([...extractBareColorRegistrations(css)]).toEqual([['card', 'card']])
  })

  test('the desktop reader takes the light :root block only', () => {
    const css =
      ':root {\n  --sv-bg: #fff;\n}\n@media (prefers-color-scheme: dark) {\n  :root {\n    --sv-bg: #000;\n  }\n}'
    expect([...extractSvValues(desktopLightBlock(css))]).toEqual([['bg', '#fff']])
  })

  test('rule 6 passes a desktop theme map equal to the engine registrations', () => {
    const engine = '@theme {\n  --color-card: var(--card);\n  --color-bg: var(--sv-bg);\n}'
    const theme = '@theme inline {\n  --color-card: var(--card);\n  --color-bg: var(--sv-bg);\n}'
    const tokens = ':root {\n  --card: #fff;\n  --sv-bg: #eee;\n}'
    expect(compareDesktopTheme(engine, theme, tokens)).toEqual({ errors: [], compared: 2 })
  })

  // The canary: each way the desktop map could drift from the engine's is named.
  test('rule 6 fails a dropped, re-pointed, invented or undeclared registration', () => {
    const engine = '@theme {\n  --color-card: var(--card);\n  --color-bg: var(--sv-bg);\n}'
    const theme = '@theme {\n  --color-card: var(--popover);\n  --color-ghost: var(--ghost);\n}'
    const tokens = ':root {\n  --card: #fff;\n  --popover: #fff;\n}'
    const { errors, compared } = compareDesktopTheme(engine, theme, tokens)
    expect(compared).toBe(0)
    expect(errors.some((e) => e.includes('no `@theme inline` block'))).toBe(true)
    expect(errors.some((e) => e.includes('drops `--color-bg`'))).toBe(true)
    expect(errors.some((e) => e.includes('onto `var(--popover)`'))).toBe(true)
    expect(errors.some((e) => e.includes('registers `--color-ghost`, which the engine'))).toBe(true)
    expect(errors.some((e) => e.includes('never declares'))).toBe(true)
  })
})
