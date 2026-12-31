/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the island payload budget's closure walk.
 *
 * `collectEagerClosure` is the whole check. Every assertion the gate makes is
 * computed from the set it returns, so the two ways it can be wrong are the two
 * ways the gate can be wrong:
 *
 *   - Traversing a DYNAMIC import overstates the payload and fails a healthy
 *     build, which gets the check skipped.
 *   - Missing a STATIC import understates it and passes the exact regression
 *     the check exists to catch — the failure mode that matters, because it is
 *     silent. A walk that returns only the entry file reports ~1.8 KB and is
 *     green forever.
 *
 * Both directions are pinned. The production check additionally carries a
 * sentinel that fails when the measured closure drops below the size of the
 * React runtime it must always contain, so a total collapse is loud rather than
 * green — these tests cover the shapes ABOVE that floor, which the sentinel
 * cannot see.
 *
 * `collectLazyRoots` and `compareIslandBudgets` are the other side of the same
 * boundary — the per-island assertion — and fail the same two ways. A root scan
 * that finds nothing budgets nothing (floored in production by
 * SENTINEL_MIN_LAZY_ROOTS, and pinned here for the shapes above that floor); a
 * comparison that collapses a collision group onto its largest member lets the
 * small members grow to the large one's ceiling in silence, which is the exact
 * blind spot the per-island table exists to close.
 *
 * One thing these unit tests deliberately do NOT establish: that the production
 * check fires on the real build. Prove that by MUTATION, by re-adding the
 * `lucide-resolver` import to `kpi-card.tsx` and rebuilding: a fixture cannot
 * tell you the bundler still behaves the way the walk assumes.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ISLAND_MOUNT_CEILINGS } from '../lib/drift/island-mount-ceilings'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import { buildRuntimeAssets } from '../lib/runtime-assets'
import {
  buildBudgetTable,
  collectEagerClosure,
  collectLazyRoots,
  compareIslandBudgets,
  derivedCeiling,
  formatBudgetTable,
  islandCeilingKey,
  parseChunkGraph,
} from './check-island-payload-budget'

let dir: string

/** Write `name` with `content` into the fixture dir. */
const chunk = (name: string, content: string): void => {
  writeFileSync(join(dir, name), content)
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'sovrium-closure-test-'))
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

/** Lazy-root basenames, sorted. */
const lazyRootsOf = (entry: string): readonly string[] =>
  [...collectLazyRoots(join(dir, entry))].map((f) => basename(f)).sort()

/** Closure basenames, sorted — the shape every assertion below compares. */
const closureOf = (entry: string): readonly string[] =>
  [...collectEagerClosure(join(dir, entry))].map((f) => basename(f)).sort()

describe('collectEagerClosure', () => {
  test('follows a bare side-effect import', () => {
    chunk('a-entry.js', `import "./a-dep.js";`)
    chunk('a-dep.js', `export const x = 1;`)
    expect(closureOf('a-entry.js')).toEqual(['a-dep.js', 'a-entry.js'])
  })

  test('follows a named import and a re-export, transitively', () => {
    // The real island-entry.js is exactly this shape: a re-export façade.
    chunk('b-entry.js', `import{a}from"./b-mid.js";export{a as m};`)
    chunk('b-mid.js', `export{z as a}from"./b-leaf.js";`)
    chunk('b-leaf.js', `export const z = 1;`)
    expect(closureOf('b-entry.js')).toEqual(['b-entry.js', 'b-leaf.js', 'b-mid.js'])
  })

  test('does NOT follow a dynamic import — that is the boundary being protected', () => {
    chunk('c-entry.js', `export const f = () => import("./c-lazy.js");`)
    chunk('c-lazy.js', `export const heavy = 1;`)
    expect(closureOf('c-entry.js')).toEqual(['c-entry.js'])
  })

  test('a specifier that is both static and dynamic counts as dynamic, not eager', () => {
    // Bun emits the chunk once; counting it eager would overstate the payload.
    chunk('d-entry.js', `import"./d-x.js";export const f=()=>import("./d-x.js");`)
    expect(closureOf('d-entry.js')).toEqual(['d-entry.js'])
  })

  test('ignores bare specifiers — an external has no emitted chunk to weigh', () => {
    chunk('e-entry.js', `import "react";import "./e-dep.js";`)
    chunk('e-dep.js', `export const x = 1;`)
    expect(closureOf('e-entry.js')).toEqual(['e-dep.js', 'e-entry.js'])
  })

  test('terminates on a dependency cycle and counts each file once', () => {
    chunk('f-entry.js', `import "./f-a.js";`)
    chunk('f-a.js', `import "./f-b.js";export const a=1;`)
    chunk('f-b.js', `import "./f-a.js";export const b=1;`)
    expect(closureOf('f-entry.js')).toEqual(['f-a.js', 'f-b.js', 'f-entry.js'])
  })

  test('a diamond is visited once, not twice', () => {
    chunk('g-entry.js', `import "./g-l.js";import "./g-r.js";`)
    chunk('g-l.js', `import "./g-base.js";export const l=1;`)
    chunk('g-r.js', `import "./g-base.js";export const r=1;`)
    chunk('g-base.js', `export const b=1;`)
    expect(closureOf('g-entry.js')).toEqual(['g-base.js', 'g-entry.js', 'g-l.js', 'g-r.js'])
  })

  test('REGRESSION SHAPE: an eager import beside a lazy one is still counted', () => {
    // This is the defect verbatim — a value import added next to an intact
    // dynamic boundary. If the walk missed it the gate would stay green while
    // the payload doubled.
    chunk(
      'h-entry.js',
      `import{Heavy}from"./h-heavy.js";export const f=()=>import("./h-other.js");`
    )
    chunk('h-heavy.js', `export const Heavy = 1;`)
    chunk('h-other.js', `export const Other = 1;`)
    expect(closureOf('h-entry.js')).toEqual(['h-entry.js', 'h-heavy.js'])
  })

  test('minified single-line output with many adjacent imports is fully traversed', () => {
    // island-entry.js ships as ONE line of ~48 concatenated imports; a
    // line-oriented or non-global match would see only the first.
    const names = Array.from({ length: 12 }, (_, i) => `i-c${i}.js`)
    for (const n of names) chunk(n, `export const x=1;`)
    chunk('i-entry.js', names.map((n) => `import"./${n}";`).join(''))
    expect(closureOf('i-entry.js')).toEqual([...names, 'i-entry.js'].sort())
  })
})

describe('collectLazyRoots', () => {
  test('collects the dynamic-import targets the eager walk deliberately skips', () => {
    chunk('l-entry.js', `import"./l-eager.js";export const f=()=>import("./l-lazy.js");`)
    chunk('l-eager.js', `export const e=1;`)
    chunk('l-lazy.js', `export const z=1;`)
    expect(lazyRootsOf('l-entry.js')).toEqual(['l-lazy.js'])
  })

  test('finds a target reached through an eager chunk, not just the entry', () => {
    // The real registry chunk holds 56 of the 57 import() calls and is itself a
    // static dependency of island-entry.js. A scan of the entry file alone would
    // find almost nothing.
    chunk('m-entry.js', `import"./m-registry.js";`)
    chunk('m-registry.js', `export const f=()=>import("./m-island.js");`)
    chunk('m-island.js', `export const i=1;`)
    expect(lazyRootsOf('m-entry.js')).toEqual(['m-island.js'])
  })

  test('recurses — an island that itself defers something', () => {
    chunk('n-entry.js', `export const f=()=>import("./n-a.js");`)
    chunk('n-a.js', `export const g=()=>import("./n-b.js");`)
    chunk('n-b.js', `export const b=1;`)
    expect(lazyRootsOf('n-entry.js')).toEqual(['n-a.js', 'n-b.js'])
  })

  test('never returns the entry itself — that is the universal payload, not an island', () => {
    chunk(
      'o-entry.js',
      `export const f=()=>import("./o-entry.js");export const g=()=>import("./o-x.js");`
    )
    chunk('o-x.js', `export const x=1;`)
    expect(lazyRootsOf('o-entry.js')).toEqual(['o-x.js'])
  })

  test('terminates on a cycle between two lazy roots', () => {
    chunk('p-entry.js', `export const f=()=>import("./p-a.js");`)
    chunk('p-a.js', `export const g=()=>import("./p-b.js");`)
    chunk('p-b.js', `export const h=()=>import("./p-a.js");`)
    expect(lazyRootsOf('p-entry.js')).toEqual(['p-a.js', 'p-b.js'])
  })

  test('ignores a bare specifier — an external has no emitted chunk to weigh', () => {
    chunk('q-entry.js', `export const f=()=>import("some-package");`)
    expect(lazyRootsOf('q-entry.js')).toEqual([])
  })
})

describe('islandCeilingKey', () => {
  test.each([
    ['kpi-island-ma067avs.js', 'kpi-island'],
    ['index-1wmjngy6.js', 'index'],
    ['rich-text-editor-j7j5deq7.js', 'rich-text-editor'],
    // No hash to strip — the key is still the bare name.
    ['island-entry.js', 'island-entry'],
  ] as const)('%s -> %s', (name, expected) => {
    expect(islandCeilingKey(name)).toBe(expected)
  })
})

/** One measured island, for the budget-comparison fixtures. */
const island = (name: string, mountBytes: number) => ({ name, mountBytes, fileCount: 1 })

describe('compareIslandBudgets', () => {
  test('silent when every island is under its own ceiling', () => {
    expect(
      compareIslandBudgets([island('kpi-island-aaaaaaaa.js', 10_000)], { 'kpi-island': [20_000] })
    ).toEqual([])
  })

  test('THE REGRESSION SHAPE: a small island grows past its own row', () => {
    // Verbatim: kpi-island at ~15 KB pulling in a 668 KB icon set. A single
    // corpus-wide ceiling calibrated on the largest island misses this; a row
    // of its own does not.
    const [message] = compareIslandBudgets([island('kpi-island-aaaaaaaa.js', 683_000)], {
      'kpi-island': [24_000],
    })
    expect(message).toContain('PER-ISLAND BUDGET EXCEEDED by 659000 B')
    expect(message).toContain('kpi-island')
    // The red names what a raise under the headroom rule would allow at least.
    expect(message).toContain('allows at least 683256 B (measured 683000 + 256;')
    expect(message).toContain('ceiling now 24000')
    expect(message).toContain('bun run raise:allowance --base')
  })

  test('a collision group is compared elementwise, so the SMALL member is still budgeted', () => {
    // Four islands emit as `index-<hash>.js`. Comparing the group against its
    // max would let the small one grow to the large one's ceiling in silence.
    const messages = compareIslandBudgets(
      [island('index-aaaaaaaa.js', 700_000), island('index-bbbbbbbb.js', 400_000)],
      { index: [800_000, 20_000] }
    )
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('index-bbbbbbbb.js')
  })

  test('an island with no ceiling fails rather than passing unbudgeted', () => {
    expect(compareIslandBudgets([island('new-island-aaaaaaaa.js', 1)], {})[0]).toContain(
      'NO CEILING'
    )
  })

  test('a group that grew past its ceiling list fails on the extra member', () => {
    const messages = compareIslandBudgets(
      [island('index-aaaaaaaa.js', 10), island('index-bbbbbbbb.js', 5)],
      { index: [20] }
    )
    expect(messages.some((m) => m.includes('NO CEILING'))).toBe(true)
  })

  test('a ceiling with no island left fails, so the table cannot rot', () => {
    expect(compareIslandBudgets([], { 'deleted-island': [1000] })[0]).toContain('STALE CEILING')
  })

  test('a shrunken group leaves a stale ceiling that would cover the wrong member', () => {
    const messages = compareIslandBudgets([island('index-aaaaaaaa.js', 10)], { index: [20, 15] })
    expect(messages.some((m) => m.includes('STALE CEILING'))).toBe(true)
  })
})

describe('derivedCeiling', () => {
  test('uses the 8 KB floor for a small island, where 15% would be meaningless', () => {
    // 1,227 bytes x 1.15 is 1,411 — a 184-byte allowance no real change fits in.
    expect(derivedCeiling(1227)).toBe(10_000)
  })

  test('uses 15% for a large island, where 8 KB would be meaningless', () => {
    // 720,426 + 8 KB is 728,618; 15% is the binding term at 828,490 -> 829,000.
    expect(derivedCeiling(720_426)).toBe(829_000)
  })

  test('the two terms cross where 15% of measured equals 8 KB', () => {
    // Below ~54,613 bytes the 8 KB floor binds; above it, the 15% term does.
    expect(derivedCeiling(50_000)).toBe(59_000) // 58,192 (floor) > 57,500 (15%)
    expect(derivedCeiling(60_000)).toBe(69_000) // 69,000 (15%) > 68,192 (floor)
  })

  test('reproduces ceilings the table holds, from their measurements', () => {
    // Rows whose measurement sits close to their ceiling.
    expect(derivedCeiling(21_296)).toBe(30_000) // the smallest `index` member
    expect(derivedCeiling(29_670)).toBe(38_000) // comment-thread-island
    expect(derivedCeiling(25_201)).toBe(34_000) // timeline-island
    expect(derivedCeiling(18_381)).toBe(27_000) // page-record-system-island
    expect(derivedCeiling(18_029)).toBe(27_000) // api-key-manager-island
    expect(derivedCeiling(18_168)).toBe(27_000) // design-system-share-island
    expect(derivedCeiling(14_537)).toBe(23_000) // admin-command-palette-island
  })
})

describe('buildBudgetTable', () => {
  test('pairs a collision group elementwise, exactly as compareIslandBudgets does', () => {
    // A table that paired rows differently from the assertion would report
    // headroom against a ceiling the check never applies to that island.
    const rows = buildBudgetTable(
      [island('index-aaaaaaaa.js', 700_000), island('index-bbbbbbbb.js', 10_000)],
      { index: [800_000, 20_000] }
    )
    expect(rows.map((r) => [r.measured, r.ceiling])).toEqual([
      [700_000, 800_000],
      [10_000, 20_000],
    ])
  })

  test('an island with no ceiling reports undefined rather than silently borrowing one', () => {
    const [row] = buildBudgetTable([island('new-island-aaaaaaaa.js', 5000)], {})
    expect(row?.ceiling).toBeUndefined()
    expect(row?.headroomPct).toBeUndefined()
    expect(row?.derived).toBe(14_000)
  })

  test('row order is measured-descending, so two runs diff cleanly', () => {
    const rows = buildBudgetTable(
      [island('b-island-aaaaaaaa.js', 10), island('a-island-bbbbbbbb.js', 900)],
      { 'a-island': [1000], 'b-island': [1000] }
    )
    expect(rows.map((r) => r.key)).toEqual(['a-island', 'b-island'])
  })
})

describe('formatBudgetTable', () => {
  test('flags a ceiling sitting above the formula as LOOSE — the silent failure', () => {
    // 188,679 bytes under a 452,000 ceiling: the row cannot fail on any plausible
    // regression. Nothing else in the check says so.
    const output = formatBudgetTable(
      buildBudgetTable([island('record-drawer-island-aaaaaaaa.js', 188_679)], {
        'record-drawer-island': [452_000],
      })
    )
    expect(output).toContain('LOOSE')
    expect(output).toContain('217,000')
  })

  test('flags an over-ceiling island as OVER, not LOOSE', () => {
    const output = formatBudgetTable(
      buildBudgetTable([island('kpi-island-aaaaaaaa.js', 683_000)], { 'kpi-island': [24_000] })
    )
    expect(output).toContain('OVER')
    expect(output).not.toContain('LOOSE')
  })

  test('a ceiling exactly on the formula carries no note', () => {
    const output = formatBudgetTable(
      buildBudgetTable([island('timeline-island-aaaaaaaa.js', 25_201)], {
        'timeline-island': [34_000],
      })
    )
    expect(output).not.toContain('LOOSE')
    expect(output).not.toContain('OVER')
  })
})

/**
 * Hold one ISLAND_MOUNT_CEILINGS row to the ratchet property, reading its
 * ceiling from the table rather than restating it: a measured raise lands in
 * `island-mount-ceilings.ts` alone and these tests keep holding. The row must
 * be one positive integer at or above the recorded measurement; the
 * measurement and the ceiling itself pass, and one byte over fails.
 */
const expectTableRowIsARatchet = (key: string, measured: number): void => {
  const ceilings = ISLAND_MOUNT_CEILINGS[key]
  expect(ceilings).toHaveLength(1)
  const ceiling = ceilings?.[0] ?? 0
  expect(Number.isInteger(ceiling)).toBe(true)
  expect(ceiling).toBeGreaterThan(0)
  expect(ceiling).toBeGreaterThanOrEqual(measured)
  const row = { [key]: [ceiling] }
  expect(compareIslandBudgets([island(`${key}-aaaaaaaa.js`, measured)], row)).toEqual([])
  expect(compareIslandBudgets([island(`${key}-aaaaaaaa.js`, ceiling)], row)).toEqual([])
  const [message] = compareIslandBudgets([island(`${key}-aaaaaaaa.js`, ceiling + 1)], row)
  expect(message).toContain('PER-ISLAND BUDGET EXCEEDED')
}

describe('ISLAND_MOUNT_CEILINGS — rows re-baselined for the page-wide filter channel', () => {
  // Each row is proved to stay a RATCHET: its own measurement, from a cold build, passes, and
  // one byte over its ceiling fails.
  //
  // The ceiling is READ from the table (see `expectTableRowIsARatchet`).
  test.each([
    ['chart-island', 640_601],
    ['kanban-island', 130_552],
    ['timeline-island', 41_355],
    ['shared-filter-channel', 3647],
    ['shared-filter-publish', 3088],
  ] as const)('%s passes at its table ceiling and fails one byte over', (key, measured) => {
    expectTableRowIsARatchet(key, measured)
  })

  test.each([
    ['shared-filter-channel', 3647],
    ['shared-filter-publish', 3088],
  ] as const)('%s sits far below the formula, so a dependency behind it fails', (key, measured) => {
    // The 8 KB arm of the formula would admit a whole recipe module in silence.
    const ceiling = ISLAND_MOUNT_CEILINGS[key]?.[0] ?? 0
    expect(ceiling).toBeLessThan(derivedCeiling(measured))
  })
})

describe('ISLAND_MOUNT_CEILINGS — rows for the card QR code and the list row click', () => {
  // Pinned for the same reason as the block above: each row is a ratchet, its measurement
  // passes and one byte over its ceiling fails.
  //
  // The ceiling is READ from the table (see `expectTableRowIsARatchet`).
  test.each([
    ['list-island', 60_568],
    ['qr-code-service', 7618],
  ] as const)('%s passes at its table ceiling and fails one byte over', (key, measured) => {
    expectTableRowIsARatchet(key, measured)
  })

  test('the QR encoder sits far below the formula, so a dependency behind it fails', () => {
    const ceiling = ISLAND_MOUNT_CEILINGS['qr-code-service']?.[0] ?? 0
    expect(ceiling).toBeLessThan(derivedCeiling(7618))
  })

  test('the list row moved by its measured feature, not to the formula', () => {
    // Set from the measured size, not from the headroom formula, which would give
    // 81,000.
    const ceiling = ISLAND_MOUNT_CEILINGS['list-island']?.[0] ?? 0
    expect(ceiling).toBeLessThan(derivedCeiling(70_366))
    expect(ceiling).toBeGreaterThan(70_366)
  })
})

describe("parseChunkGraph — Bun's modulepreload table in the entry", () => {
  // The minified shape Bun 1.4.2 emits, verbatim in structure: a renamed
  // `__chunks` called with the base URL, the id array, the node array and the
  // entry index, sitting between the static imports and the entry's own code.
  const CALL =
    'Zp(import.meta.url,["pvjj55et","emr1d6gg","g4xnsnns"],' +
    '[["./island-entry.js",1,2],["./island-client-emr1d6gg.js",2],["./island-client-g4xnsnns.js"]],0)'
  const ENTRY = `import{id}from"./island-client-emr1d6gg.js";${CALL};o();function Co(){return[1,[2]]}`

  test('measures exactly the call, from the callee through its closing paren', () => {
    const parsed = parseChunkGraph(ENTRY)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.graph.bytes).toBe(CALL.length)
    expect(parsed.graph.chunkCount).toBe(3)
    expect(parsed.graph.chunkPaths).toEqual([
      './island-entry.js',
      './island-client-emr1d6gg.js',
      './island-client-g4xnsnns.js',
    ])
  })

  test('a bracket inside a quoted chunk path does not unbalance the scan', () => {
    const call = 'q(import.meta.url,["a1","b2"],[["./a]x.js",1],["./b[.js"]],0)'
    const parsed = parseChunkGraph(`${call};`)
    expect(parsed.ok && parsed.graph.bytes).toBe(call.length)
  })

  test.each([
    ['no call at all (Bun stopped emitting the graph)', 'import"./a.js";o();'],
    ['two calls', `${CALL};${CALL};`],
    ['ids and nodes of different lengths', 'q(import.meta.url,["a1","b2"],[["./a.js"]],0)'],
    ['a dependency index out of range', 'q(import.meta.url,["a1"],[["./a.js",4]],0)'],
    ['an entry index out of range', 'q(import.meta.url,["a1"],[["./a.js"]],3)'],
    ['a node without a path', 'q(import.meta.url,["a1"],[[0]],0)'],
    [
      'a fourth argument (the call signature changed)',
      'q(import.meta.url,["a1"],[["./a.js"]],0,1)',
    ],
    ['an unterminated nodes array', 'q(import.meta.url,["a1"],[["./a.js"]'],
  ])('refuses %s instead of measuring a wrong span', (_label, source) => {
    const parsed = parseChunkGraph(source)
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.reason.length).toBeGreaterThan(0)
  })

  // A synthetic fixture cannot prove the bundler still emits this shape, so
  // one test parses a REAL entry built by the same builder the gate runs
  // (~0.2 s). When Bun changes its output this fails here, not only in the gate.
  test(
    'parses the entry the real builder emits, and every node names a built chunk',
    async () => {
      const outDir = mkdtempSync(join(tmpdir(), 'sovrium-chunk-graph-test-'))
      try {
        await buildRuntimeAssets(outDir, resolve(import.meta.dir, '../../src'))
        const chunkDir = join(outDir, 'island-chunks')
        const parsed = parseChunkGraph(readFileSync(join(chunkDir, 'island-entry.js'), 'utf-8'))
        expect(parsed.ok).toBe(true)
        if (!parsed.ok) return
        expect(parsed.graph.chunkPaths).toContain('./island-entry.js')
        expect(parsed.graph.chunkPaths.every((path) => existsSync(join(chunkDir, path)))).toBe(true)
        // Order-of-magnitude pins, not ceilings: the gate owns the numbers.
        expect(parsed.graph.chunkCount).toBeGreaterThan(30)
        expect(parsed.graph.bytes / parsed.graph.chunkCount).toBeGreaterThan(20)
        expect(parsed.graph.bytes / parsed.graph.chunkCount).toBeLessThan(200)
      } finally {
        rmSync(outDir, { recursive: true, force: true })
      }
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
