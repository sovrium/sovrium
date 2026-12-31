/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the Chart Palette Drift check.
 *
 * Three halves. The EVALUATOR is driven with synthetic readings so each
 * failure shape (a diverged index, a short copy, a stale fallback, a malformed
 * source) is pinned with the message it must produce. The READERS are driven
 * with source strings, because a reader that silently drops an element is the
 * false green this gate exists to prevent. And the real tree is run once, so a
 * moved or renamed copy fails here as well as in the registry.
 */

import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import { AstLookupError } from '../lib/ts-ast-reader'
import {
  assertFallbackPatternLive,
  CANARIES,
  CHART_ISLAND_DIR,
  evaluateChartPaletteDrift,
  findChartConfigColors,
  findFallbacks,
  generatedChartPalette,
  PALETTE_COPIES,
  type PaletteCopySite,
  readChartPalette,
  readStrictHexArray,
  runChartPaletteDrift,
  SLOT_COUNT,
  SWEPT_FILE_FLOOR,
  type ChartPaletteInput,
} from './check-chart-palette-drift'

/** Every scratch directory this file creates, removed once its tests finish. */
const scratchDirs: string[] = []
const trackScratch = (dir: string): string => {
  scratchDirs.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of scratchDirs) rmSync(dir, { recursive: true, force: true })
})

const SOURCE: ChartPaletteInput['source'] = [
  ['chart-1', '#398ad6'],
  ['chart-2', '#cd5f62'],
  ['chart-3', '#479c4d'],
  ['chart-4', '#b67700'],
  ['chart-5', '#9470cd'],
]
const VALUES = SOURCE.map(([, value]) => value)
const CHART_PALETTE_TEXT = VALUES.map(
  (_, i) => `  'chart-${i + 1}': { color: 'var(--chart-${i + 1})' },`
).join('\n')
const CHART_CONFIGS = findChartConfigColors(
  `${CHART_ISLAND_DIR}chart-config.ts`,
  `export const CHART_PALETTE = {\n${CHART_PALETTE_TEXT}\n}\n`
)

const input = (overrides: Partial<ChartPaletteInput>): ChartPaletteInput => ({
  source: SOURCE,
  palettes: [{ where: 'a.ts COLOR_PALETTE', values: VALUES }],
  fallbacks: [],
  chartConfigs: CHART_CONFIGS,
  ...overrides,
})

describe('evaluateChartPaletteDrift', () => {
  test('passes when every copy and fallback agrees', () => {
    const outcome = evaluateChartPaletteDrift(
      input({ fallbacks: [{ where: 'b.ts:3', slot: 2, hex: '#cd5f62', spelling: 'shadcn' }] })
    )
    expect(outcome.ok).toBe(true)
  })

  test('names the index, the expected value and the found value of a diverged hue', () => {
    const values = [...VALUES]
    values[3] = '#b67701'
    const outcome = evaluateChartPaletteDrift(
      input({ palettes: [{ where: 'a.ts COLOR_PALETTE', values }] })
    )
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain(
      'a.ts COLOR_PALETTE: index 3 (chart-4) expected #b67700, found #b67701'
    )
  })

  test('fails a short copy on length AND on the missing index', () => {
    const outcome = evaluateChartPaletteDrift(
      input({ palettes: [{ where: 'a.ts COLOR_PALETTE', values: VALUES.slice(0, 4) }] })
    )
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('holds 4 value(s), the source declares 5')
    expect(outcome.report).toContain('index 4 (chart-5) expected #9470cd, found (missing)')
  })

  test('fails a long copy on the extra index', () => {
    const outcome = evaluateChartPaletteDrift(
      input({ palettes: [{ where: 'a.ts COLOR_PALETTE', values: [...VALUES, '#000000'] }] })
    )
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('index 5 (chart-6) expected (none), found #000000')
  })

  test('compares byte for byte: an upper-case copy of the same colour is drift', () => {
    const values = [...VALUES]
    values[0] = '#398AD6'
    expect(evaluateChartPaletteDrift(input({ palettes: [{ where: 'a', values }] })).ok).toBe(false)
  })

  test('fails a stale var() fallback and one naming an undeclared slot', () => {
    const outcome = evaluateChartPaletteDrift(
      input({
        fallbacks: [
          { where: 'b.ts:1', slot: 1, hex: '#3b82f6', spelling: 'shadcn' },
          { where: 'c.ts:9', slot: 6, hex: '#000000', spelling: 'shadcn' },
        ],
      })
    )
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain(
      'b.ts:1: var(--chart-1) fallback expected #398ad6, found #3b82f6'
    )
    expect(outcome.report).toContain('c.ts:9: names --chart-6, which the source does not declare')
  })

  test('fails a fallback on the retired --sv-chart-N alias even when its hex is right', () => {
    const outcome = evaluateChartPaletteDrift(
      input({ fallbacks: [{ where: 'b.ts:1', slot: 1, hex: '#398ad6' }] })
    )
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain(
      'b.ts:1: var(--sv-chart-1, …) names the retired alias (deleted in P10, nothing declares it); read var(--chart-1) instead'
    )
  })

  test('reports a malformed source first and alone', () => {
    const outcome = evaluateChartPaletteDrift(
      input({
        source: [...SOURCE.slice(0, 4), ['chart-5', 'oklch(0.62 0.14 300)']],
        palettes: [{ where: 'a', values: ['#ffffff'] }],
      })
    )
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('the source itself is malformed')
    expect(outcome.report).toContain("'chart-5' is 'oklch(0.62 0.14 300)'")
    expect(outcome.report).not.toContain('index 0')
  })

  test('passes with no palette copy registered, and still compares the fallbacks', () => {
    expect(evaluateChartPaletteDrift(input({ palettes: [] })).ok).toBe(true)
    const outcome = evaluateChartPaletteDrift(
      input({
        palettes: [],
        fallbacks: [{ where: 'b.ts:1', slot: 1, hex: '#3b82f6', spelling: 'shadcn' }],
      })
    )
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('var(--chart-1) fallback expected #398ad6')
  })

  test('canaries probe both directions', () => {
    expect(CANARIES.some((c) => c.expect === 'silent')).toBe(true)
    expect(CANARIES.some((c) => c.expect === 'flag')).toBe(true)
    for (const canary of CANARIES) {
      expect(!evaluateChartPaletteDrift(canary.input).ok).toBe(canary.expect === 'flag')
    }
  })
})

describe('readStrictHexArray', () => {
  test('reads an `as const` array in order', () => {
    const text = "const COLOR_PALETTE = ['#111111', '#222222'] as const\n"
    expect(readStrictHexArray('x.ts', text, 'COLOR_PALETTE')).toEqual(['#111111', '#222222'])
  })

  test('reads a typed array spread over several lines with comments', () => {
    const text = [
      'const COLOR_PALETTE: readonly string[] = [',
      "  '#111111', // blue",
      "  '#222222', // red",
      '] as const',
    ].join('\n')
    expect(readStrictHexArray('x.ts', text, 'COLOR_PALETTE')).toEqual(['#111111', '#222222'])
  })

  test('throws on a non-literal element instead of dropping it', () => {
    const text = "const A = '#000000'\nconst COLOR_PALETTE = ['#111111', A] as const\n"
    expect(() => readStrictHexArray('x.ts', text, 'COLOR_PALETTE')).toThrow(AstLookupError)
  })

  test('throws when the const is absent', () => {
    expect(() => readStrictHexArray('x.ts', 'const OTHER = []\n', 'COLOR_PALETTE')).toThrow(
      AstLookupError
    )
  })
})

describe('findFallbacks', () => {
  test('finds each var() fallback with its slot, literal and line', () => {
    const text = [
      "const A = 'var(--chart-1, #398ad6)'",
      '',
      "const B = 'bg-[var(--sv-chart-3,#479c4d)]'",
      "const C = 'var(--chart-2)'",
    ].join('\n')
    expect(findFallbacks('f.ts', text)).toEqual([
      { where: 'f.ts:1', slot: 1, hex: '#398ad6', spelling: 'shadcn' },
      { where: 'f.ts:3', slot: 3, hex: '#479c4d' },
    ])
  })

  test('captures a short hex so it is reported rather than missed', () => {
    expect(findFallbacks('f.ts', 'var(--chart-1, #39d)')).toEqual([
      { where: 'f.ts:1', slot: 1, hex: '#39d', spelling: 'shadcn' },
    ])
  })
})

const tree = (files: Record<string, string>): string => {
  const root = trackScratch(mkdtempSync(join(tmpdir(), 'sovrium-chart-palette-')))
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}
const palette = (values: readonly string[]): string =>
  `const COLOR_PALETTE = [${values.map((v) => `'${v}'`).join(', ')}] as const\n`

/** Synthetic sites: the real registry is empty, so the copy reader is proved on these. */
const SITES: readonly PaletteCopySite[] = [
  { file: 'src/x/one.ts', constName: 'COLOR_PALETTE' },
  { file: 'src/y/two.tsx', constName: 'COLOR_PALETTE' },
]

describe('readChartPalette over a synthetic tree', () => {
  test('reads every registered copy and sweeps fallbacks outside test files', () => {
    const root = tree({
      [SITES[0]!.file]: palette(VALUES),
      [SITES[1]!.file]: palette(VALUES),
      'src/a/b.ts': "export const X = 'var(--chart-1, #398ad6)'\n",
      'src/a/b.test.ts': "const Y = 'var(--chart-1, #000000)'\n",
    })
    const readings = readChartPalette(root, SITES)
    expect(readings.palettes).toEqual([
      { where: 'src/x/one.ts COLOR_PALETTE', values: VALUES },
      { where: 'src/y/two.tsx COLOR_PALETTE', values: VALUES },
    ])
    expect(readings.fallbacks).toEqual([
      { where: 'src/a/b.ts:1', slot: 1, hex: '#398ad6', spelling: 'shadcn' },
    ])
  })

  test('a registered copy that diverges is read as it is, and fails the evaluator', () => {
    const drifted = [...VALUES]
    drifted[2] = '#000000'
    const root = tree({ [SITES[0]!.file]: palette(drifted) })
    const readings = readChartPalette(root, SITES.slice(0, 1))
    const outcome = evaluateChartPaletteDrift(input({ palettes: readings.palettes }))
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain(
      'src/x/one.ts COLOR_PALETTE: index 2 (chart-3) expected #479c4d, found #000000'
    )
  })

  test('a missing registered copy throws rather than shrinking the corpus', () => {
    const root = tree({ [SITES[0]!.file]: palette(VALUES) })
    expect(() => readChartPalette(root, SITES)).toThrow()
  })

  test('the default registry is empty: the record views hold no palette', () => {
    expect(PALETTE_COPIES).toEqual([])
    const root = tree({ 'src/a/b.ts': 'export const X = 1\n' })
    expect(readChartPalette(root).palettes).toEqual([])
  })
})

describe('the real tree', () => {
  test('the generated palette declares exactly the platform slot count', () => {
    expect(generatedChartPalette().map(([key]) => key)).toEqual([
      'chart-1',
      'chart-2',
      'chart-3',
      'chart-4',
      'chart-5',
    ])
    expect(generatedChartPalette()).toHaveLength(SLOT_COUNT)
  })

  test('every copy agrees with the generated palette', () => {
    const outcome = runChartPaletteDrift()
    expect(outcome.report).toContain('passed')
    expect(outcome.ok).toBe(true)
  })
})

describe('the shadcn spelling, and the retired one reported', () => {
  test("shadcn's var(--chart-N, #hex) is swept and marked", () => {
    expect(findFallbacks('f.ts', "'var(--chart-2, #cd5f62)'")).toEqual([
      { where: 'f.ts:1', slot: 2, hex: '#cd5f62', spelling: 'shadcn' },
    ])
  })

  test('a stale shadcn-spelled fallback is reported under its own name', () => {
    const outcome = evaluateChartPaletteDrift(
      input({ fallbacks: [{ where: 'b.ts:1', slot: 1, hex: '#000000', spelling: 'shadcn' }] })
    )
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('var(--chart-1) fallback')
  })

  test('a ChartConfig colour is read, and an undeclared slot fails', () => {
    const text = "const config = { revenue: { label: 'Revenue', color: 'var(--chart-6)' } }"
    const chartConfigs = findChartConfigColors('c.ts', text)
    expect(chartConfigs).toEqual([{ where: 'c.ts:1', slot: 6 }])
    const outcome = evaluateChartPaletteDrift(
      input({ chartConfigs: [...CHART_CONFIGS, ...chartConfigs] })
    )
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('ChartConfig colour var(--chart-6)')
  })

  test('a ChartConfig colour on a declared slot passes', () => {
    const outcome = evaluateChartPaletteDrift(
      input({
        chartConfigs: [
          ...CHART_CONFIGS,
          ...findChartConfigColors('c.ts', "{ color: 'var(--chart-5)' }"),
        ],
      })
    )
    expect(outcome.ok).toBe(true)
  })
})

describe('the chart palette names every slot', () => {
  test('the five CHART_PALETTE entries are read with their slots', () => {
    expect(CHART_CONFIGS.map((config) => config.slot)).toEqual([1, 2, 3, 4, 5])
    expect(CHART_CONFIGS[0]!.where).toBe(`${CHART_ISLAND_DIR}chart-config.ts:2`)
  })

  test('a palette one entry short names the missing slot', () => {
    const outcome = evaluateChartPaletteDrift(
      input({ chartConfigs: CHART_CONFIGS.filter((config) => config.slot !== 3) })
    )
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('no ChartConfig entry paints var(--chart-3)')
    expect(outcome.report).not.toContain('var(--chart-1);')
  })

  test('entries outside the chart island do not cover a slot', () => {
    const outcome = evaluateChartPaletteDrift(
      input({
        chartConfigs: CHART_CONFIGS.map((config) => ({ ...config, where: 'src/other.ts:1' })),
      })
    )
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('no ChartConfig entry paints var(--chart-1)')
  })

  test(
    'the real chart island holds the whole palette',
    () => {
      const { chartConfigs } = readChartPalette()
      const slots = chartConfigs
        .filter((config) => config.where.startsWith(CHART_ISLAND_DIR))
        .map((config) => config.slot)
      expect(new Set(slots)).toEqual(new Set([1, 2, 3, 4, 5]))
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})

describe('the fallback sweep goes blind loudly, not silently', () => {
  test('the real pattern reads both spellings of its probe', () => {
    expect(() => assertFallbackPatternLive()).not.toThrow()
  })

  test('a pattern that stopped matching throws', () => {
    expect(() => assertFallbackPatternLive(() => [])).toThrow(/fallback sweep is blind/)
  })

  test('a pattern that lost the shadcn spelling throws', () => {
    expect(() =>
      assertFallbackPatternLive((file, text) =>
        findFallbacks(file, text).filter((reading) => reading.spelling !== 'shadcn')
      )
    ).toThrow(/1 reading\(s\) of 2/)
  })

  test(
    'the real walk clears its corpus floor, and zero fallbacks still pass',
    () => {
      const readings = readChartPalette()
      expect(readings.swept).toBeGreaterThanOrEqual(SWEPT_FILE_FLOOR)
      expect(runChartPaletteDrift().ok).toBe(true)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
