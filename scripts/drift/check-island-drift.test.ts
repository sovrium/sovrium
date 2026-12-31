/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the Island Drift checker.
 *
 * POSTURE: the detector's whole value is that it FIRES. A drift check nobody has
 * seen fail is not known to work — so most of what follows constructs the defect
 * and asserts it is caught, rather than asserting the happy path stays quiet.
 *
 * Five groups:
 *   1. REGISTRY EXTRACTION — every key shape, and every THROW that protects the
 *      "the literal is complete" precondition this check parses under.
 *  1b. BUNDLE-GATE EXTRACTION — the same discipline over
 *      `ISLAND_COMPONENT_TYPES`. Every failure mode here is a THROW for a reason
 *      worth restating: this side's finding direction is "gate type with no
 *      island", so an extractor that reads FEWER members reports FEWER findings
 *      and goes GREEN. Reading less must never be quiet.
 *   2. EMITTER EXTRACTION — every value shape found in `src/` today (literals,
 *      conditionals both ways, `??`/`||`, same-file consts, object-literal props,
 *      raw HTML strings) plus type-alias unions, which no `src/` file emits today
 *      and which fixtures alone now cover, plus the negative controls
 *      that must NOT be read as emitters (`data-island-props`/`-ready`/`-mounted`,
 *      selectors, `*.test.tsx` files).
 *   3. COMPARISON — both marker directions, the one-way gate direction (including
 *      a test that the ASYMMETRY is deliberate rather than an untested branch),
 *      and all shapes of stale allow-list entry.
 *   4. LIVE-REPOSITORY CANARY — the real registry, the real gate, and the real
 *      `src/` tree agree.
 */

import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import ts from 'typescript'
import {
  extractComponentTypes,
  findGateFindings,
  loadComponentTypes,
  TYPE_TO_ISLAND_KEY,
} from '../lib/island-bundle-gate'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  buildFileScope,
  extractEmittersFromSource,
  extractIslandKeys,
  findIslandFindings,
  findStaleAllowListEntries,
  formatFindings,
  loadEmittedNames,
  loadIslandKeys,
  MARKER_WITHOUT_ISLAND,
  MOUNTED_WITHOUT_MARKER,
  resolveIslandNames,
} from './check-island-drift'

// Walks the REAL repository tree (not a fixture), so its cost scales with the
// tree and with machine load: green alone in 1-3 s, but past Bun's 5 s default
// in a full unit run under load. `setDefaultTimeout` is FILE-scoped (it does
// not leak into the next file of the same `bun test` process), so the rest of
// the suite keeps 5 s.
setDefaultTimeout(REAL_TREE_TEST_TIMEOUT_MS)

// =============================================================================
// Helpers
// =============================================================================

/**
 * Wrap `keys` in a registry literal big enough to clear MIN_EXPECTED_ISLAND_KEYS
 * (45). The floor exists so a broken extractor cannot report itself as drift, so
 * every fixture that is not TESTING the floor must clear it.
 */
const registrySource = (body: string, padding = 60): string => {
  const filler = Array.from({ length: padding }, (_, i) => `  'pad-${i}': Pad${i},`).join('\n')
  return `export const ISLANDS: Record<string, unknown> = {\n${body}\n${filler}\n}`
}

/**
 * Wrap `members` in a gate literal big enough to clear MIN_EXPECTED_COMPONENT_TYPES
 * (20), for the same reason `registrySource` pads: every fixture that is not
 * TESTING the floor must clear it.
 */
const gateSource = (body: string, padding = 30): string => {
  const filler = Array.from({ length: padding }, (_, i) => `  'pad-${i}',`).join('\n')
  return `export const ISLAND_COMPONENT_TYPES: ReadonlySet<string> = new Set([\n${body}\n${filler}\n])`
}

/** A `TYPE_TO_ISLAND_KEY`-shaped entry, so the fixtures stay readable. */
const split = (islandKey: string) => ({ islandKey, reason: 'fixture' })

/** Resolve the single `data-island` value in a one-off TSX fragment. */
const namesIn = (source: string, file = 'fixture.tsx'): readonly string[] =>
  extractEmittersFromSource(file, source).sites.flatMap((s) => s.names)

/** Parse a bare fragment for the `buildFileScope` tests. */
const parse = (source: string): ts.SourceFile =>
  ts.createSourceFile('f.ts', source, ts.ScriptTarget.ESNext, true)

// =============================================================================
// 1. Registry extraction
// =============================================================================

describe('extractIslandKeys', () => {
  test('reads identifier keys, quoted keys, and shorthand alike', () => {
    const { keys } = extractIslandKeys(
      registrySource(
        `  dialog: lazy(() => import('./dialog')),
  'search-input': lazy(() => import('./search-input')),
  tabs,`
      )
    )

    expect(keys).toContain('dialog')
    expect(keys).toContain('search-input')
    expect(keys).toContain('tabs')
  })

  test('returns keys sorted, so report output is stable across runs', () => {
    const { keys } = extractIslandKeys(registrySource(`  zebra: Z,\n  alpha: A,`))
    expect(keys.indexOf('alpha')).toBeLessThan(keys.indexOf('zebra'))
  })

  test('THROWS on a spread — the completeness precondition no longer holds', () => {
    // A spread is exactly why `check-component-renderer-drift.ts` imports
    // COMPONENT_REGISTRY instead of parsing it. The moment ISLANDS grows one,
    // this check must stop trusting its own walk rather than report a shrunken
    // key set as ~52 markers losing their island.
    expect(() => extractIslandKeys(registrySource(`  ...baseIslands,\n  dialog: D,`))).toThrow(
      /object SPREAD/
    )
  })

  test('THROWS on a computed key', () => {
    expect(() => extractIslandKeys(registrySource(`  [DIALOG_KEY]: D,\n  tabs: T,`))).toThrow(
      /COMPUTED key/
    )
  })

  test('THROWS on a duplicate key (last silently wins in the real object)', () => {
    expect(() => extractIslandKeys(registrySource(`  dialog: A,\n  dialog: B,`))).toThrow(
      /declares the key 'dialog' twice/
    )
  })

  test('THROWS when the declaration is absent or renamed', () => {
    expect(() => extractIslandKeys(`export const REGISTRY = { dialog: D }`)).toThrow(
      /could not locate `ISLANDS`/
    )
  })

  test('THROWS when the declaration is no longer an object literal', () => {
    // e.g. `export const ISLANDS = buildRegistry()` — a walk sees zero keys, and
    // zero keys must never be reported as "every island was deleted".
    expect(() => extractIslandKeys(`export const ISLANDS = buildRegistry()`)).toThrow(
      /could not locate `ISLANDS`/
    )
  })

  test('THROWS below the key floor rather than reporting an extraction failure as drift', () => {
    expect(() => extractIslandKeys(`export const ISLANDS = { dialog: D, tabs: T }`)).toThrow(
      /counted 2 key\(s\) extracted/
    )
  })

  test('unwraps `as` / `satisfies` / parentheses around the literal', () => {
    const wrapped = registrySource(`  dialog: D,`).replace(': Record<string, unknown> = {', ' = ({')
    const { keys } = extractIslandKeys(`${wrapped.slice(0, -1)}}) as Record<string, unknown>`)
    expect(keys).toContain('dialog')
  })
})

// =============================================================================
// 1b. Bundle-gate extraction
// =============================================================================

describe('extractComponentTypes', () => {
  test('reads every string member of the set literal, sorted', () => {
    const types = extractComponentTypes(gateSource("  'tabs',\n  'accordion',"))
    expect(types).toContain('tabs')
    expect(types).toContain('accordion')
    expect([...types]).toEqual([...types].sort())
  })

  test('THROWS on an array SPREAD — the completeness precondition no longer holds', () => {
    expect(() => extractComponentTypes(gateSource('  ...OTHER,'))).toThrow(/array SPREAD/)
  })

  test('THROWS on a non-literal member rather than skipping it', () => {
    // Skipping would SHRINK the gate set, and a smaller gate set yields FEWER
    // findings — this check would go green by reading less. That direction of
    // failure is why every one of these is a throw.
    expect(() => extractComponentTypes(gateSource('  SOME_CONST,'))).toThrow(/cannot read/)
  })

  test('THROWS on a duplicate member (a Set silently dedupes it)', () => {
    expect(() => extractComponentTypes(gateSource("  'tabs',\n  'tabs',"))).toThrow(/twice/)
  })

  test('THROWS when the declaration is absent or renamed', () => {
    expect(() => extractComponentTypes('export const OTHER = new Set([])')).toThrow(
      /could not locate/
    )
  })

  test('THROWS when it is no longer `new Set([...])`', () => {
    expect(() => extractComponentTypes("export const ISLAND_COMPONENT_TYPES = ['tabs']")).toThrow(
      /no longer initialized as/
    )
  })

  test('THROWS when the Set is built from something other than an inline array', () => {
    expect(() =>
      extractComponentTypes('export const ISLAND_COMPONENT_TYPES = new Set(readTypes())')
    ).toThrow(/other than an inline array literal/)
  })

  test('THROWS below the member floor rather than reporting a green subset', () => {
    expect(() => extractComponentTypes(gateSource("  'tabs',", 2))).toThrow(/expected at least/)
  })

  test('unwraps `as` around the construction', () => {
    const source = gateSource("  'tabs',").replace(
      'ISLAND_COMPONENT_TYPES: ReadonlySet<string> =',
      'ISLAND_COMPONENT_TYPES ='
    )
    expect(extractComponentTypes(`${source} as ReadonlySet<string>`)).toContain('tabs')
  })
})

// =============================================================================
// 2. Emitter extraction — every value shape live in src/ today
// =============================================================================

describe('resolveIslandNames / extractEmittersFromSource — value shapes', () => {
  test('plain JSX string literal', () => {
    expect(namesIn(`const a = <div data-island="dialog" />`)).toEqual(['dialog'])
  })

  test('conditional with the name on the FALSE branch (ai-chat-component.tsx:168)', () => {
    // `data-island={disabled ? undefined : 'ai-chat'}` — reading only the truthy
    // branch would lose the name entirely and orphan a live island.
    expect(namesIn(`const a = <div data-island={disabled ? undefined : 'ai-chat'} />`)).toEqual([
      'ai-chat',
    ])
  })

  test('conditional with the name on the TRUE branch (social-components.tsx:181)', () => {
    expect(namesIn(`const a = <div data-island={islandProps ? 'comments' : undefined} />`)).toEqual(
      ['comments']
    )
  })

  test('conditional with a DIFFERENT name per branch yields BOTH', () => {
    expect(namesIn(`const a = <div data-island={x ? 'kanban' : 'gallery'} />`)).toEqual([
      'kanban',
      'gallery',
    ])
  })

  test('`??` and `||` yield BOTH operands when both resolve', () => {
    const nullish = `const A = 'chart'\nconst a = <div data-island={A ?? 'kpi'} />`
    expect(namesIn(nullish)).toEqual(['chart', 'kpi'])

    const or = `const A = 'chart'\nconst a = <div data-island={A || 'kpi'} />`
    expect(namesIn(or)).toEqual(['chart', 'kpi'])
  })

  test('`??` with an OPAQUE left operand is unresolved, not silently narrowed to the fallback', () => {
    // Returning just `['kpi']` here would drop whatever `maybe` evaluates to —
    // exactly the silent-drop that turns a live island into a false orphan.
    const extraction = extractEmittersFromSource(
      'fixture.tsx',
      `const a = <div data-island={maybe ?? 'kpi'} />`
    )
    expect(extraction.sites).toEqual([])
    expect(extraction.unresolved).toHaveLength(1)
  })

  test('same-file `const x = "lit"`', () => {
    expect(namesIn(`const NAME = 'record-drawer'\nconst a = <div data-island={NAME} />`)).toEqual([
      'record-drawer',
    ])
  })

  test('same-file type-alias union via a parameter annotation', () => {
    // The alias is declared BEFORE its use here; the next test covers the
    // declared-after case, which a single-pass collector would miss.
    //
    // NO file in `src/` emits this shape, so these two fixtures are the ONLY
    // thing pinning the extractor's alias resolution: the live-repository test
    // below cannot corroborate them. Do not delete them as redundant; a file may
    // introduce the shape, and an
    // extractor that silently stopped resolving aliases reads FEWER names and
    // reports GREEN.
    const source = `
type EditorIsland = 'schema-json-editor' | 'schema-yaml-editor' | 'schema-form-editor' | 'schema-ai-agent'
function renderMarker(island: EditorIsland) {
  return <div data-island={island} />
}`
    expect(namesIn(source)).toEqual([
      'schema-json-editor',
      'schema-yaml-editor',
      'schema-form-editor',
      'schema-ai-agent',
    ])
  })

  test('type alias declared AFTER the binding that references it still resolves', () => {
    const source = `
function renderMarker(island: EditorIsland) {
  return <div data-island={island} />
}
type EditorIsland = 'schema-json-editor' | 'schema-ai-agent'`
    expect(namesIn(source)).toEqual(['schema-json-editor', 'schema-ai-agent'])
  })

  test('a union type annotation including `undefined` drops the undefined, keeps the names', () => {
    const source = `
function renderMarker(island: 'tabs' | undefined) {
  return <div data-island={island} />
}`
    expect(namesIn(source)).toEqual(['tabs'])
  })

  test('object-literal property form — an authored page mounting an island', () => {
    const source = `const surface = { props: { 'data-island': 'admin-sidebar' } }`
    expect(namesIn(source, 'fixture.ts')).toEqual(['admin-sidebar'])
  })

  test('raw HTML string literal (low-data-mode.ts:151 FULL_VARIANT_SENTINEL)', () => {
    const source = `const S = '<div data-island="chart" data-eco-full-variant-sentinel="true"></div>'`
    expect(namesIn(source, 'fixture.ts')).toEqual(['chart'])
  })

  test('unwraps parens / `as` / non-null around the value', () => {
    expect(namesIn(`const a = <div data-island={('dialog') as IslandName} />`)).toEqual(['dialog'])
  })
})

describe('extractEmittersFromSource — negative controls', () => {
  test('does NOT read data-island-props / -ready / -mounted as emitters', () => {
    // Matching the attribute by prefix would invent island names out of prop
    // payloads and hydration state flags.
    const source = `const a = <div data-island-props="{}" data-island-ready="true" data-island-mounted="true" />`
    const extraction = extractEmittersFromSource('fixture.tsx', source)
    expect(extraction.sites).toEqual([])
    expect(extraction.unresolved).toEqual([])
  })

  test('does NOT read a bare `[data-island]` selector string as an emitter', () => {
    const source = `const els = root.querySelectorAll('[data-island]')`
    expect(extractEmittersFromSource('fixture.ts', source).sites).toEqual([])
  })

  test('a template with a SUBSTITUTION is not an emitter (low-data-mode.ts:95 replace pattern)', () => {
    // `new RegExp(\`data-island="\${island}"\`)` is a CONSUMER of markers. Reading
    // its cooked text would either invent an empty name or flag a false unresolved
    // site — the check would then throw on its own false positive.
    const source = 'const re = new RegExp(`data-island="${island}"`, "g")'
    const extraction = extractEmittersFromSource('fixture.ts', source)
    expect(extraction.sites).toEqual([])
    expect(extraction.unresolved).toEqual([])
  })

  test('an object property named data-island-props is not an emitter', () => {
    const source = `const p = { 'data-island-props': JSON.stringify(x) }`
    expect(extractEmittersFromSource('fixture.ts', source).sites).toEqual([])
  })

  test('records the site LOCATION so a marker-without-island finding is actionable', () => {
    const source = `\n\nconst a = <div data-island="ghost" />`
    const [site] = extractEmittersFromSource('src/x.tsx', source).sites
    expect(site?.location).toMatch(/:3$/)
  })
})

describe('extractEmittersFromSource — unresolved sites', () => {
  test('an opaque value is UNRESOLVED, not silently dropped', () => {
    // Silently dropping it would turn a live island into a false "orphaned key"
    // finding — which reads as an invitation to delete working code.
    const extraction = extractEmittersFromSource(
      'fixture.tsx',
      `const a = <div data-island={computeName(x)} />`
    )
    expect(extraction.sites).toEqual([])
    expect(extraction.unresolved).toHaveLength(1)
  })

  test('an identifier imported from another module is UNRESOLVED', () => {
    const extraction = extractEmittersFromSource(
      'fixture.tsx',
      `import { NAME } from './elsewhere'\nconst a = <div data-island={NAME} />`
    )
    expect(extraction.unresolved).toHaveLength(1)
  })

  test('a spread of props onto the marker is UNRESOLVED when it names data-island', () => {
    const extraction = extractEmittersFromSource(
      'fixture.tsx',
      `const p = { 'data-island': pickIsland() }`
    )
    expect(extraction.unresolved).toHaveLength(1)
  })

  test('`undefined` alone resolves to NO name — a marker deliberately not emitted', () => {
    const extraction = extractEmittersFromSource(
      'fixture.tsx',
      `const a = <div data-island={undefined} />`
    )
    expect(extraction.unresolved).toEqual([])
    expect(extraction.sites[0]?.names).toEqual([])
  })
})

describe('buildFileScope', () => {
  test('collects string consts, literal-union aliases, and annotated bindings', () => {
    const scope = buildFileScope(parse(`type K = 'a' | 'b'\nconst LIT = 'c'\nlet held: K`))
    expect(scope.constants.get('LIT')).toEqual(['c'])
    expect(scope.typeAliases.get('K')).toEqual(['a', 'b'])
    expect(scope.typedBindings.get('held')).toEqual(['a', 'b'])
  })

  test('a non-literal type annotation is NOT resolved (so its use throws, not passes)', () => {
    expect(buildFileScope(parse(`let held: string`)).typedBindings.has('held')).toBe(false)
  })

  test('resolveIslandNames returns null for an unknown identifier', () => {
    expect(resolveIslandNames(undefined, buildFileScope(parse('')))).toBeNull()
  })
})

// =============================================================================
// 3. Comparison — both directions and every stale-exemption shape
// =============================================================================

const noExemptions: ReadonlyMap<string, string> = new Map()

// The marker sites below are SYNTHETIC (`src/fixture/…`), and deliberately so.
// A real path in a fixture rots when the file moves, and nothing in this suite
// could tell, because these values are only passed through and compared to
// themselves. A fixture asserts a SHAPE; where a test needs a real path it must
// READ one rather than spell it.

describe('findIslandFindings', () => {
  test('FIRES on marker-without-island — the `signature` defect', () => {
    const findings = findIslandFindings(
      new Set(['dialog']),
      new Map([
        ['dialog', ['src/a.tsx:1']],
        ['signature', ['src/fixture/form-field-elements.tsx:209']],
      ]),
      noExemptions,
      noExemptions
    )

    expect(findings).toHaveLength(1)
    expect(findings[0]?.direction).toBe('marker-without-island')
    expect(findings[0]?.name).toBe('signature')
    expect(findings[0]?.sites).toEqual(['src/fixture/form-field-elements.tsx:209'])
  })

  test('FIRES on island-without-marker — the `dropdown` defect', () => {
    const findings = findIslandFindings(
      new Set(['select', 'dropdown']),
      new Map([['select', ['src/a.tsx:1']]]),
      noExemptions,
      noExemptions
    )

    expect(findings).toHaveLength(1)
    expect(findings[0]?.direction).toBe('island-without-marker')
    expect(findings[0]?.name).toBe('dropdown')
  })

  test('reports BOTH directions in one run', () => {
    const findings = findIslandFindings(
      new Set(['dropdown']),
      new Map([['signature', ['src/a.tsx:1']]]),
      noExemptions,
      noExemptions
    )
    expect(findings.map((f) => f.direction).sort()).toEqual([
      'island-without-marker',
      'marker-without-island',
    ])
  })

  test('is silent when both sides agree', () => {
    expect(
      findIslandFindings(
        new Set(['dialog', 'tabs']),
        new Map([
          ['dialog', ['a:1']],
          ['tabs', ['b:2']],
        ]),
        noExemptions,
        noExemptions
      )
    ).toEqual([])
  })

  test('an allow-listed name is suppressed in each direction', () => {
    expect(
      findIslandFindings(
        new Set(['dialog']),
        new Map([
          ['dialog', ['a:1']],
          ['legacy', ['b:2']],
        ]),
        noExemptions,
        new Map([['legacy', 'read by the print-stylesheet post-processor, not the island runtime']])
      )
    ).toEqual([])

    expect(
      findIslandFindings(
        new Set(['dialog', 'ghost']),
        new Map([['dialog', ['a:1']]]),
        new Map([['ghost', 'mounted directly by src/presentation/islands/client.ts:120']]),
        noExemptions
      )
    ).toEqual([])
  })
})

describe('findGateFindings', () => {
  test('FIRES on a gate type that resolves to no island — the script-with-no-component defect', () => {
    const findings = findGateFindings(['tabs', 'ghost'], new Set(['tabs']), new Map())
    expect(findings).toEqual([{ name: 'ghost', islandKey: 'ghost' }])
  })

  test('TYPE_TO_ISLAND_KEY translates a documented spelling split instead of reporting it', () => {
    expect(
      findGateFindings(
        ['pageSearch'],
        new Set(['page-search']),
        new Map([['pageSearch', split('page-search')]])
      )
    ).toEqual([])
  })

  test('a translation pointing at a NON-EXISTENT key is still a finding, not an escape hatch', () => {
    // The entry claims the island is registered under another spelling. If that
    // spelling is not in ISLANDS either, the claim is false and the gate still
    // promises a script nothing can answer.
    const findings = findGateFindings(
      ['pageSearch'],
      new Set(['tabs']),
      new Map([['pageSearch', split('page-search')]])
    )
    expect(findings[0]).toEqual({ name: 'pageSearch', islandKey: 'page-search' })
  })

  test('is ASYMMETRIC — an ISLANDS key absent from the gate is NOT a finding', () => {
    // The gate is deliberately a smaller subset: nested, enhancement and chrome
    // islands legitimately have no top-level component type. Reporting those
    // would make the check unusable, and the absence carries no signal anyway.
    expect(
      findGateFindings(['tabs'], new Set(['tabs', 'sidebar-badge', 'admin-spa-nav']), new Map())
    ).toEqual([])
  })

  test('is silent when every gate type resolves', () => {
    expect(findGateFindings(['tabs', 'dialog'], new Set(['tabs', 'dialog']), new Map())).toEqual([])
  })
})

describe('findStaleAllowListEntries', () => {
  test('TYPE_TO_ISLAND_KEY entry whose type left the gate', () => {
    const stale = findStaleAllowListEntries(
      new Set(['dialog', 'page-search']),
      new Set(['dialog', 'page-search']),
      noExemptions,
      noExemptions,
      new Set(['dialog']),
      new Map([['pageSearch', split('page-search')]])
    )
    expect(stale[0]?.list).toBe('TYPE_TO_ISLAND_KEY')
    expect(stale[0]?.reason).toMatch(/no longer a member/)
  })

  test('TYPE_TO_ISLAND_KEY entry whose two spellings have since converged', () => {
    const stale = findStaleAllowListEntries(
      new Set(['pageSearch']),
      new Set(['pageSearch']),
      noExemptions,
      noExemptions,
      new Set(['pageSearch']),
      new Map([['pageSearch', split('page-search')]])
    )
    expect(stale[0]?.reason).toMatch(/now itself an ISLANDS key/)
  })

  test('TYPE_TO_ISLAND_KEY entry that still describes a real split is NOT stale', () => {
    expect(
      findStaleAllowListEntries(
        new Set(['page-search']),
        new Set(['page-search']),
        noExemptions,
        noExemptions,
        new Set(['pageSearch']),
        new Map([['pageSearch', split('page-search')]])
      )
    ).toEqual([])
  })

  test('MOUNTED_WITHOUT_MARKER naming nothing at all', () => {
    const stale = findStaleAllowListEntries(
      new Set(['dialog']),
      new Set(['dialog']),
      new Map([['typo', 'x']]),
      noExemptions
    )
    expect(stale[0]?.reason).toMatch(/names nothing/)
  })

  test('MOUNTED_WITHOUT_MARKER whose island was deleted', () => {
    const stale = findStaleAllowListEntries(
      new Set(['dialog']),
      new Set(['dialog', 'gone']),
      new Map([['gone', 'x']]),
      noExemptions
    )
    expect(stale[0]?.reason).toMatch(/no longer an ISLANDS key/)
  })

  test('MOUNTED_WITHOUT_MARKER that has since gained an emitter', () => {
    const stale = findStaleAllowListEntries(
      new Set(['dialog']),
      new Set(['dialog']),
      new Map([['dialog', 'x']]),
      noExemptions
    )
    expect(stale[0]?.reason).toMatch(/now has a `data-island` emitter/)
  })

  test('MARKER_WITHOUT_ISLAND naming nothing at all', () => {
    const stale = findStaleAllowListEntries(
      new Set(['dialog']),
      new Set(['dialog']),
      noExemptions,
      new Map([['typo', 'x']])
    )
    expect(stale[0]?.reason).toMatch(/names nothing/)
  })

  test('MARKER_WITHOUT_ISLAND whose marker was removed', () => {
    const stale = findStaleAllowListEntries(
      new Set(['dialog', 'legacy']),
      new Set(['dialog']),
      noExemptions,
      new Map([['legacy', 'x']])
    )
    expect(stale[0]?.reason).toMatch(/no longer emitted anywhere/)
  })

  test('MARKER_WITHOUT_ISLAND that has since gained a registry entry', () => {
    const stale = findStaleAllowListEntries(
      new Set(['dialog']),
      new Set(['dialog']),
      noExemptions,
      new Map([['dialog', 'x']])
    )
    expect(stale[0]?.reason).toMatch(/now has an ISLANDS entry/)
  })

  test('is silent when both allow-lists are empty (their state at landing)', () => {
    expect(
      findStaleAllowListEntries(
        new Set(['dialog']),
        new Set(['dialog']),
        MOUNTED_WITHOUT_MARKER,
        MARKER_WITHOUT_ISLAND
      )
    ).toEqual([])
  })
})

describe('formatFindings', () => {
  test('names the mount path that silently skips an unregistered marker', () => {
    const report = formatFindings(
      [
        {
          direction: 'marker-without-island',
          name: 'signature',
          sites: ['src/fixture/form-field-elements.tsx:209'],
        },
      ],
      []
    )
    expect(report).toContain('MARKER WITHOUT ISLAND (1)')
    expect(report).toContain('signature')
    expect(report).toContain('form-field-elements.tsx:209')
    expect(report).toContain('island-client.tsx:143')
  })

  test('explains that an orphaned island can never be mounted', () => {
    const report = formatFindings([{ direction: 'island-without-marker', name: 'dropdown' }], [])
    expect(report).toContain('ISLAND WITHOUT MARKER (1)')
    expect(report).toContain('dropdown')
  })

  test('names the bundle-gate consequence — a script tag that mounts nothing', () => {
    const report = formatFindings(
      [{ direction: 'type-without-island', name: 'pageSearch', islandKey: 'page-search' }],
      []
    )
    expect(report).toContain('GATE TYPE WITHOUT ISLAND (1)')
    expect(report).toContain('/assets/islands/')
    // The translated spelling must be shown, or the reader cannot tell WHICH key
    // was looked up and will hunt for an island named `pageSearch`.
    expect(report).toContain("mapped to ISLANDS key 'page-search'")
    expect(report).toContain('normaliser')
  })

  test('the clean report claims agreement, not verification', () => {
    expect(formatFindings([], [])).toBe(
      'Every `data-island` marker has an island, every island has a marker, and every ' +
        'ISLAND_COMPONENT_TYPES gate entry names one (no drift).'
    )
  })

  test('stale entries are reported even with zero mismatches', () => {
    const report = formatFindings(
      [],
      [{ list: 'MARKER_WITHOUT_ISLAND', name: 'typo', reason: 'names nothing.' }]
    )
    expect(report).toContain('STALE ALLOW-LIST ENTRIES (1)')
  })
})

// =============================================================================
// 4. Live-repository canary
// =============================================================================

describe('live repository', () => {
  test('the real ISLANDS literal parses and clears its floor', async () => {
    const keys = await loadIslandKeys()
    expect(keys.size).toBeGreaterThanOrEqual(45)
    // Spot-check both key spellings the literal uses.
    expect(keys.has('dialog')).toBe(true)
    expect(keys.has('search-input')).toBe(true)
  })

  test('`dropdown` is gone from the registry and emitted by nothing', async () => {
    const keys = await loadIslandKeys()
    const { names } = await loadEmittedNames()
    expect(keys.has('dropdown')).toBe(false)
    expect(names.has('dropdown')).toBe(false)
    // The similarly-named island that IS live must be untouched.
    expect(keys.has('dropdown-menu')).toBe(true)
    expect(names.has('dropdown-menu')).toBe(true)
  })

  test('`signature` is emitted by nothing (the marker was removed, not exempted)', async () => {
    const { names } = await loadEmittedNames()
    expect(names.has('signature')).toBe(false)
    expect(MARKER_WITHOUT_ISLAND.has('signature')).toBe(false)
  })

  test('every real emitter resolves — no site is silently dropped', async () => {
    // `loadEmittedNames` throws on an unresolved site, so reaching an assertion
    // at all is the assertion. The counts guard against a matcher that resolves
    // everything by finding nothing.
    const { names, siteCount } = await loadEmittedNames()
    expect(siteCount).toBeGreaterThanOrEqual(40)
    expect(names.size).toBeGreaterThanOrEqual(45)
  })

  test('the computed emitter sites resolve to their real names', async () => {
    const { names } = await loadEmittedNames()
    // social-components.tsx conditionals
    expect(names.has('comments')).toBe(true)
    expect(names.has('comment-count')).toBe(true)
    // ai-chat-component.tsx inverted conditional
    expect(names.has('ai-chat')).toBe(true)
    // A type-alias union is covered by fixtures only: see the two alias tests above.
  })

  test('the three view-type islands survive the non-inline-lazy registry shape', async () => {
    // `kanban`/`event-calendar`/`gallery` reference KanbanIslandLazy & co. from
    // `view-type-islands.ts` instead of an inline `lazy(() => import(...))`.
    // The key walk reads KEYS, never initializers, so the shape is irrelevant —
    // this test pins that.
    const keys = await loadIslandKeys()
    for (const name of ['kanban', 'event-calendar', 'gallery']) {
      expect(keys.has(name)).toBe(true)
    }
  })

  test('the live repository has no island drift in either direction', async () => {
    const keys = await loadIslandKeys()
    const { names } = await loadEmittedNames()
    expect(findIslandFindings(keys, names, MOUNTED_WITHOUT_MARKER, MARKER_WITHOUT_ISLAND)).toEqual(
      []
    )
  })

  test('both allow-lists are empty at landing', () => {
    expect(MOUNTED_WITHOUT_MARKER.size).toBe(0)
    expect(MARKER_WITHOUT_ISLAND.size).toBe(0)
  })

  test('the real ISLAND_COMPONENT_TYPES gate parses and clears its floor', async () => {
    const types = await loadComponentTypes()
    expect(types.length).toBeGreaterThanOrEqual(20)
    // Spot-check two plain types. No member is spelled one way as a type and
    // another as a registry key: a key follows its type.
    expect(types).toContain('table')
    expect(types).toContain('search-input')
  })

  test('every real gate type resolves to a real island', async () => {
    const keys = await loadIslandKeys()
    const types = await loadComponentTypes()
    expect(findGateFindings(types, keys, TYPE_TO_ISLAND_KEY)).toEqual([])
  })

  test('the gate is a STRICT subset — the asymmetry is real, not an untested branch', async () => {
    // If the two sets ever became equal, `findGateFindings`' one-directionality
    // would stop being a decision and start being untested. `sidebar-badge` is a
    // chrome island: registered, emitted, and named by no top-level `type:`.
    const keys = await loadIslandKeys()
    const types = new Set(await loadComponentTypes())
    expect(types.size).toBeLessThan(keys.size)
    expect(keys.has('sidebar-badge')).toBe(true)
    expect(types.has('sidebar-badge')).toBe(false)
  })

  test('TYPE_TO_ISLAND_KEY holds exactly the splits the two vocabularies still need', async () => {
    // A camelCase->kebab NORMALISER was rejected: it would resolve a typo onto a
    // real island and pass. This pins that the closed table is complete, so the
    // rejection stays a decision rather than a latent gap.
    //
    // One split today: the organisation blocks share the registry key
    // `organization`, so that a block costs the shared registry nothing. An
    // entry appearing on either side without the other is the finding.
    const keys = await loadIslandKeys()
    const types = await loadComponentTypes()
    const needTranslation = types.filter((type) => !keys.has(type)).sort()
    expect(needTranslation).toEqual([
      'organization-api-keys',
      'organization-people',
      'organization-settings',
      'organization-switcher',
    ])
    expect([...TYPE_TO_ISLAND_KEY.keys()].sort()).toEqual(needTranslation)
    for (const [, { islandKey, reason }] of TYPE_TO_ISLAND_KEY) {
      expect(keys.has(islandKey)).toBe(true)
      expect(reason.length).toBeGreaterThan(40)
    }
  })

  test('no TYPE_TO_ISLAND_KEY entry is stale against the live repository', async () => {
    const keys = await loadIslandKeys()
    const { names } = await loadEmittedNames()
    const types = new Set(await loadComponentTypes())
    expect(
      findStaleAllowListEntries(
        keys,
        new Set(names.keys()),
        MOUNTED_WITHOUT_MARKER,
        MARKER_WITHOUT_ISLAND,
        types,
        TYPE_TO_ISLAND_KEY
      )
    ).toEqual([])
  })
})
