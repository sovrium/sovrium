#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Chart Palette Drift Check
 *
 * Holds every hand-kept copy of the five chart series hues to the one place
 * they are declared, read through the GENERATED palette: `DEFAULT_CHART_COLORS`
 * in `src/domain/models/app/design/default-design.generated.ts`, shadcn's
 * `--chart-1..5` as the transformer reads them off the pinned registry snapshot
 * (ADR-045). A `var(--sv-chart-N, …)` names a variable nothing declares, so the
 * fallback reader reports one as a finding, never a match.
 *
 * ## Three readers, and which one holds the chart
 *
 *   - The chart island paints only through shadcn's `ChartConfig`: `CHART_PALETTE` in
 *     `src/presentation/islands/chart/chart-config.ts` holds one
 *     `color: 'var(--chart-N)'` entry per slot, and every mark reads the `--color-<key>`
 *     the container sets from it. The THIRD reader finds those entries, requires each N
 *     to be a declared slot, and requires the chart island to name EVERY slot
 *     1..{@link SLOT_COUNT} — a palette that lost an entry would wrap the series onto
 *     fewer hues with no other gate noticing. That population is floored at
 *     {@link SLOT_COUNT}: a sweep that reads fewer entries there has stopped seeing the
 *     palette.
 *   - The two other readers are tripwires, and both find ZERO:
 *       - the `var(--chart-N, #hex)` fallbacks: a fallback is compared the day
 *         it lands, and one spelled `--sv-chart-N` fails outright;
 *       - the registered whole-palette arrays: {@link PALETTE_COPIES} is EMPTY.
 *
 * ## The record views hold no palette
 *
 * A `colorField` option with no colour of its own takes the app's
 * `chart-1`..`chart-5` by option position, and the SERVER resolves it from the
 * design, so the calendar and timeline islands receive a resolved colour and
 * keep no palette.
 *
 * The registry and its strict reader stay, so a copy that has to exist again
 * is registered in the same commit and compared from day one. An empty
 * registry is sound and not a vacuous pass: the readings are made by mapping
 * over the registry, and a registered copy that cannot be read THROWS, so the
 * collector cannot return fewer copies than are registered; the other two
 * readers keep their own floors.
 *
 * Two kinds of copy, checked two ways:
 *
 *   1. **Palette arrays** — a `const` holding all five values, in slot order.
 *      Registered by file and const name in {@link PALETTE_COPIES} (empty
 *      today), read by a strict AST reader that refuses any element that is
 *      not a string literal (a spread or an identifier would otherwise shrink
 *      the copy unnoticed), and compared index by index AND on length.
 *   2. **`var()` fallbacks** — `var(--chart-N, #rrggbb)`, the literal a page
 *      paints when the design layer is off. These are found by SWEEPING every
 *      non-test `.ts`/`.tsx` under `src/`, not by registration, so a new one is
 *      checked the day it lands. The hex must equal slot N of the source, and N
 *      must be a slot the source declares.
 *
 * Comparison is byte for byte. `#398AD6` paints the same colour as `#398ad6`,
 * but the source comment promises the lists "can be compared byte for byte",
 * and a check that normalises is a check that has to be trusted to normalise.
 *
 * ## No ignore list
 *
 * There is nothing to waive: a copy either equals its source slot or it is
 * wrong. The only scope decision is that `*.test.*` files are not swept, since
 * a test may assert on a deliberately wrong value; that is a census line, not
 * an exemption.
 *
 * Failure discipline: a registered copy that cannot be found, or that is not an
 * all-literal array, THROWS (via `AstLookupError`) — the check cannot vouch for
 * a copy it never read. A source palette that is not exactly `chart-1..chart-5`
 * of six-digit lowercase hex is reported first and alone, because every other
 * comparison is meaningless against a malformed source.
 *
 * Invoked by:
 *   - `bun run scripts/drift/check-chart-palette-drift.ts` (standalone)
 *   - `bun run scripts/quality/check-drift.ts` (registry; also how CI runs it)
 *   - `bun run quality` (via the Global Drift Check gate)
 *
 * Skip flag: `--skip-chart-palette-drift`
 * Exit code: 0 when every copy agrees with the source, 1 otherwise. A broken
 * instrument (a failed lookup, floor or canary) THROWS rather than reporting,
 * and the registry renders the throw as a loud failed check.
 */

import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { DEFAULT_CHART_COLORS } from '@/domain/models/app/design/default-design.generated'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloor, censusLine } from '../lib/drift/floors'
import { REPO_ROOT, walkSync } from '../lib/drift/walk'
import { fail, findConstInitializer, parseModule, unwrapExpression } from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'

/** Where the five values are declared. Named in every report. */
export const SOURCE_LABEL =
  'src/domain/models/app/design/default-design.generated.ts DEFAULT_CHART_COLORS chart-1..5'

/** The generated palette: shadcn's `chart-N` rows, in slot order. */
export const generatedChartPalette = (
  values: Readonly<Record<string, string>> = DEFAULT_CHART_COLORS
): readonly (readonly [string, string])[] =>
  Object.entries(values)
    .filter(([key]) => /^chart-\d+$/.test(key))
    .sort(([a], [b]) => Number(a.slice(6)) - Number(b.slice(6)))

/** How many series slots the platform declares (`--chart-1` … `--chart-5`). */
export const SLOT_COUNT = 5

const HEX6 = /^#[0-9a-f]{6}$/

/** A registered whole-palette copy: a `const` array of `#RRGGBB` literals. */
export interface PaletteCopySite {
  readonly file: string
  readonly constName: string
}

/**
 * Every literal whole-palette copy in the tree: NONE. A NEW whole-palette copy
 * is not auto-discovered (an array of five hexes has no marker to sweep for),
 * which is why the census line names it as not covered: one that must exist is
 * registered here in the commit that adds it.
 */
export const PALETTE_COPIES: readonly PaletteCopySite[] = []

/**
 * shadcn's `var(--chart-N, #xxxxxx)` — the fallback form. The
 * `var(--sv-chart-N, #xxxxxx)` spelling is matched too, so it can be REPORTED:
 * no such variable is emitted and such a fallback would paint its literal
 * forever. Any hex length is captured so a short one is reported, not missed.
 */
const FALLBACK = /var\(\s*--(sv-)?chart-(\d+)\s*,\s*(#[0-9A-Za-z]+)\s*\)/g

/** Minimum non-test sources the `src/` sweep must walk (the corpus is thousands). */
export const SWEPT_FILE_FLOOR = 500

/** The chart island, whose `ChartConfig` must name every slot. */
export const CHART_ISLAND_DIR = 'src/presentation/islands/chart/'

/** A `ChartConfig` entry's colour: `color: 'var(--chart-N)'`. */
const CHART_CONFIG_COLOR = /\bcolor\s*:\s*['"`]var\(\s*--chart-(\d+)\s*\)['"`]/g

/** One whole-palette copy as read: where, and the values in order. */
export interface PaletteReading {
  readonly where: string
  readonly values: readonly string[]
}

/** One `var()` fallback as found: where, which slot it names, the literal it carries. */
export interface FallbackReading {
  readonly where: string
  readonly slot: number
  readonly hex: string
  /** Set to `'shadcn'` for the `--chart-N` spelling; absent for the retired `--sv-chart-N`. */
  readonly spelling?: 'shadcn'
}

/** One `ChartConfig` colour as found: where, and which slot it names. */
export interface ChartConfigReading {
  readonly where: string
  readonly slot: number
}

export interface ChartPaletteInput {
  readonly source: readonly (readonly [string, string])[]
  readonly palettes: readonly PaletteReading[]
  readonly fallbacks: readonly FallbackReading[]
  /** The third reader: every `ChartConfig` colour under `src/`. */
  readonly chartConfigs: readonly ChartConfigReading[]
}

const FIX_HINT = [
  `  ${SOURCE_LABEL} is the source. A hue changed there must be changed in every copy,`,
  '  by hand, in the same commit. Better still, delete the copy: read the token, or',
  '  let the server resolve the colour from the design, as the record views do.',
  '  If the SOURCE is what is wrong, fix it there and regenerate the layer',
  '  (`bun run build:default-design`); never edit a copy to match a wrong source.',
].join('\n')

/** Validate the source shape. Returns the problems, empty when sound. */
const sourceProblems = (source: ChartPaletteInput['source']): readonly string[] => {
  const problems: string[] = []
  if (source.length !== SLOT_COUNT) {
    problems.push(`declares ${source.length} entries, expected ${SLOT_COUNT}`)
  }
  source.forEach(([key, value], index) => {
    const expectedKey = `chart-${index + 1}`
    if (key !== expectedKey)
      problems.push(`entry ${index + 1} is '${key}', expected '${expectedKey}'`)
    if (!HEX6.test(value)) {
      problems.push(`'${key}' is '${value}', expected six-digit lowercase hex (#rrggbb)`)
    }
  })
  return problems
}

/** Every divergence between the copies and the source, one line each. */
const copyFindings = (input: ChartPaletteInput): readonly string[] => {
  const expected = input.source.map(([, value]) => value)
  const findings: string[] = []

  for (const palette of input.palettes) {
    if (palette.values.length !== expected.length) {
      findings.push(
        `  ${palette.where}: holds ${palette.values.length} value(s), the source declares ${expected.length}`
      )
    }
    const span = Math.max(palette.values.length, expected.length)
    for (let index = 0; index < span; index += 1) {
      const want = expected[index] ?? '(none)'
      const got = palette.values[index] ?? '(missing)'
      if (want !== got) {
        findings.push(
          `  ${palette.where}: index ${index} (chart-${index + 1}) expected ${want}, found ${got}`
        )
      }
    }
  }

  for (const fallback of input.fallbacks) {
    const want = expected[fallback.slot - 1]
    const token = `--chart-${fallback.slot}`
    if (fallback.spelling !== 'shadcn') {
      findings.push(
        `  ${fallback.where}: var(--sv-chart-${fallback.slot}, …) names the retired alias ` +
          `(deleted in P10, nothing declares it); read var(${token}) instead`
      )
    } else if (want === undefined) {
      findings.push(
        `  ${fallback.where}: names ${token}, which the source does not declare ` +
          `(slots 1..${expected.length})`
      )
    } else if (want !== fallback.hex) {
      findings.push(
        `  ${fallback.where}: var(${token}) fallback expected ${want}, found ${fallback.hex}`
      )
    }
  }

  for (const config of input.chartConfigs) {
    if (config.slot < 1 || config.slot > expected.length) {
      findings.push(
        `  ${config.where}: ChartConfig colour var(--chart-${config.slot}) names a slot the ` +
          `source does not declare (slots 1..${expected.length})`
      )
    }
  }

  const chartSlots = new Set(
    input.chartConfigs
      .filter((config) => config.where.startsWith(CHART_ISLAND_DIR))
      .map((config) => config.slot)
  )
  for (let slot = 1; slot <= expected.length; slot += 1) {
    if (!chartSlots.has(slot)) {
      findings.push(
        `  ${CHART_ISLAND_DIR}: no ChartConfig entry paints var(--chart-${slot}); the chart ` +
          `palette must name every slot 1..${expected.length}, or series wrap onto fewer hues`
      )
    }
  }

  return findings
}

/** Compare the readings. Pure: every canary and unit test drives this. */
export const evaluateChartPaletteDrift = (input: ChartPaletteInput): DriftOutcome => {
  const problems = sourceProblems(input.source)
  if (problems.length > 0) {
    return {
      ok: false,
      report: [
        `Chart palette drift: the source itself is malformed (${SOURCE_LABEL}).`,
        '  Every copy is compared against it, so nothing else is checked until it is sound.',
        '',
        ...problems.map((p) => `  ${p}`),
      ].join('\n'),
    }
  }

  const findings = copyFindings(input)
  if (findings.length === 0) {
    return {
      ok: true,
      report:
        `Chart palette drift check passed: ${input.palettes.length} palette copies, ` +
        `${input.fallbacks.length} var(--chart-N) fallback(s) and ` +
        `${input.chartConfigs.length} ChartConfig colour(s) agree with ${SOURCE_LABEL}`,
    }
  }

  return {
    ok: false,
    report: [
      `Chart palette drift: ${findings.length} value(s) disagree with ${SOURCE_LABEL}.`,
      '',
      ...findings,
      '',
      FIX_HINT,
    ].join('\n'),
  }
}

const SOUND_SOURCE: ChartPaletteInput['source'] = [
  ['chart-1', '#398ad6'],
  ['chart-2', '#cd5f62'],
  ['chart-3', '#479c4d'],
  ['chart-4', '#b67700'],
  ['chart-5', '#9470cd'],
]
const SOUND_VALUES = SOUND_SOURCE.map(([, value]) => value)
const SOUND_CHART_CONFIGS: readonly ChartConfigReading[] = SOUND_SOURCE.map((_, index) => ({
  where: `${CHART_ISLAND_DIR}chart-config.ts:${index + 1}`,
  slot: index + 1,
}))

/**
 * Canary inputs. Synthetic, so a hue legitimately changing at the source never
 * breaks them — they prove the comparator, and the real run proves the tree.
 */
export const CANARIES: readonly Canary<ChartPaletteInput>[] = [
  {
    name: 'every copy agrees',
    expect: 'silent',
    why: 'a tree whose copies match must pass, or the gate reports drift that does not exist and stops being read.',
    input: {
      source: SOUND_SOURCE,
      palettes: [{ where: 'a.ts COLOR_PALETTE', values: SOUND_VALUES }],
      fallbacks: [{ where: 'b.ts:1', slot: 1, hex: '#398ad6', spelling: 'shadcn' }],
      chartConfigs: SOUND_CHART_CONFIGS,
    },
  },
  {
    name: 'one hue changed in a copy',
    expect: 'flag',
    why: 'a single diverged index is the defect this gate exists for; if it reads as silent the comparator has stopped comparing.',
    input: {
      source: SOUND_SOURCE,
      palettes: [
        {
          where: 'a.ts COLOR_PALETTE',
          values: [...SOUND_VALUES.slice(0, 3), '#b67701', SOUND_VALUES[4]!],
        },
      ],
      fallbacks: [],
      chartConfigs: SOUND_CHART_CONFIGS,
    },
  },
  {
    name: 'a copy one hue short',
    expect: 'flag',
    why: 'a copy that silently lost its last slot hashes every value onto four hues; a length mismatch must fail even when every present index agrees.',
    input: {
      source: SOUND_SOURCE,
      palettes: [{ where: 'a.ts COLOR_PALETTE', values: SOUND_VALUES.slice(0, 4) }],
      fallbacks: [],
      chartConfigs: SOUND_CHART_CONFIGS,
    },
  },
  {
    name: 'a stale var() fallback',
    expect: 'flag',
    why: 'the fallback is what a page paints with the design layer off, and is the copy nobody sees until that day.',
    input: {
      source: SOUND_SOURCE,
      palettes: [{ where: 'a.ts COLOR_PALETTE', values: SOUND_VALUES }],
      fallbacks: [{ where: 'b.ts:1', slot: 1, hex: '#3b82f6', spelling: 'shadcn' }],
      chartConfigs: SOUND_CHART_CONFIGS,
    },
  },
  {
    name: 'a fallback on the retired --sv-chart-N alias',
    expect: 'flag',
    why: 'no such alias exists, so a var(--sv-chart-N, #hex) paints its literal forever even when the hex is right; tolerating the old spelling is how a dead reader hides.',
    input: {
      source: SOUND_SOURCE,
      palettes: [{ where: 'a.ts COLOR_PALETTE', values: SOUND_VALUES }],
      fallbacks: [{ where: 'b.ts:1', slot: 1, hex: '#398ad6' }],
      chartConfigs: SOUND_CHART_CONFIGS,
    },
  },
  {
    name: 'no palette copy registered, the rest sound',
    expect: 'silent',
    why: 'the tree holds no whole-palette copy since the server resolves record-view colours; an empty registry must pass, or the gate fails on the end state it exists to reach.',
    input: {
      source: SOUND_SOURCE,
      palettes: [],
      fallbacks: [],
      chartConfigs: SOUND_CHART_CONFIGS,
    },
  },
  {
    name: 'no palette copy registered, a stale fallback',
    expect: 'flag',
    why: 'with the registry empty the other readers still carry the gate; if an empty palette set short-circuits the comparison, a stale fallback reads as a pass.',
    input: {
      source: SOUND_SOURCE,
      palettes: [],
      fallbacks: [{ where: 'b.ts:1', slot: 1, hex: '#3b82f6', spelling: 'shadcn' }],
      chartConfigs: SOUND_CHART_CONFIGS,
    },
  },
  {
    name: 'the chart palette lost a slot',
    expect: 'flag',
    why: 'a ChartConfig palette one entry short wraps every series onto four hues; if this reads as silent the slot-coverage rule has stopped running.',
    input: {
      source: SOUND_SOURCE,
      palettes: [{ where: 'a.ts COLOR_PALETTE', values: SOUND_VALUES }],
      fallbacks: [],
      chartConfigs: SOUND_CHART_CONFIGS.slice(0, 4),
    },
  },
  {
    name: 'a ChartConfig colour outside the chart island',
    expect: 'flag',
    why: 'the slot coverage must be read from the chart island alone; a full palette declared elsewhere cannot stand in for the one the chart paints.',
    input: {
      source: SOUND_SOURCE,
      palettes: [{ where: 'a.ts COLOR_PALETTE', values: SOUND_VALUES }],
      fallbacks: [],
      chartConfigs: SOUND_CHART_CONFIGS.map((config) => ({
        ...config,
        where: `src/elsewhere.ts:${config.slot}`,
      })),
    },
  },
]

/**
 * Read a `const <name> = ['#…', …]` whose EVERY element must be a string
 * literal. Stricter than `readConstStringArray`, which filters non-literals out:
 * here a dropped element is exactly the count drift the check exists to see.
 */
export const readStrictHexArray = (
  file: string,
  text: string,
  constName: string
): readonly string[] => {
  const sf = parseModule(file, text)
  const initializer = findConstInitializer(sf, constName)
  if (!initializer) return fail(`const '${constName}' not found in ${file}`)
  const literal = unwrapExpression(initializer)
  if (!ts.isArrayLiteralExpression(literal)) {
    return fail(`const '${constName}' in ${file} is not an array literal`)
  }
  return literal.elements.map((element, index) =>
    ts.isStringLiteralLike(element)
      ? element.text
      : fail(`const '${constName}' in ${file}: element ${index} is not a string literal`)
  )
}

/** Every `var(--chart-N, #…)` (or retired `var(--sv-chart-N, #…)`) in one file's text, with its 1-based line. */
export const findFallbacks = (file: string, text: string): readonly FallbackReading[] =>
  [...text.matchAll(FALLBACK)].map((match) => {
    const reading = {
      where: `${file}:${text.slice(0, match.index).split('\n').length}`,
      slot: Number(match[2]),
      hex: match[3]!,
    }
    return match[1] === undefined ? { ...reading, spelling: 'shadcn' as const } : reading
  })

/** Every `color: 'var(--chart-N)'` (a `ChartConfig` entry) in one file's text. */
export const findChartConfigColors = (file: string, text: string): readonly ChartConfigReading[] =>
  [...text.matchAll(CHART_CONFIG_COLOR)].map((match) => ({
    where: `${file}:${text.slice(0, match.index).split('\n').length}`,
    slot: Number(match[1]),
  }))

/** The readings, plus how many source files the sweep walked (the corpus floor). */
export interface ChartPaletteReadings extends ChartPaletteInput {
  readonly swept: number
}

/**
 * The fallback pattern's own liveness proof. The fallback population drains to
 * zero on SUCCESS (every port to a bare `var(--chart-N)` removes one), so it
 * cannot be floored; what can break silently is the pattern, so the pattern is
 * proved against both spellings on every run instead.
 */
export const FALLBACK_PATTERN_PROBE =
  "a 'var(--sv-chart-1, #398ad6)' and b 'var( --chart-5 , #9470cd )'"

/** Throws unless {@link findFallbacks} still reads both spellings of the probe. */
export const assertFallbackPatternLive = (find: typeof findFallbacks = findFallbacks): void => {
  const found = find('probe', FALLBACK_PATTERN_PROBE)
  const live =
    found.length === 2 &&
    found[0]?.slot === 1 &&
    found[0].spelling === undefined &&
    found[1]?.slot === 5 &&
    found[1].spelling === 'shadcn' &&
    found[1].hex === '#9470cd'
  if (!live) {
    throw new Error(
      'check-chart-palette-drift: the var(--chart-N, #hex) pattern (and its retired --sv- spelling) no longer ' +
        `reads its own probe (${found.length} reading(s) of 2) — the fallback sweep is blind.`
    )
  }
}

/**
 * Collect the readings from a real tree. `sites` defaults to the registry; a
 * test passes its own so the copy reader is proved while the registry is empty.
 */
export const readChartPalette = (
  root: string = REPO_ROOT,
  sites: readonly PaletteCopySite[] = PALETTE_COPIES
): ChartPaletteReadings => {
  const palettes = sites.map((site) => ({
    where: `${site.file} ${site.constName}`,
    values: readStrictHexArray(
      site.file,
      readFileSync(join(root, site.file), 'utf8'),
      site.constName
    ),
  }))

  const files = walkSync({
    root: join(root, 'src'),
    extensions: ['.ts', '.tsx'],
    excludeTests: true,
  })
  const texts = files.map((absolute) => [relative(root, absolute), readFileSync(absolute, 'utf8')])
  const fallbacks = texts.flatMap(([file, text]) => findFallbacks(file!, text!))
  const chartConfigs = texts.flatMap(([file, text]) => findChartConfigColors(file!, text!))

  return {
    source: generatedChartPalette(),
    palettes,
    fallbacks,
    chartConfigs,
    swept: files.length,
  }
}

export const runChartPaletteDrift = (root: string = REPO_ROOT): DriftOutcome => {
  runCanaries(
    'check-chart-palette-drift',
    CANARIES,
    (input) => !evaluateChartPaletteDrift(input).ok
  )

  const input = readChartPalette(root)

  // The fallback POPULATION is not floored: a bare `var(--chart-N)` is the
  // outcome the gate encourages, so zero fallbacks is the good reading. The two
  // ways the sweep can go blind are floored instead: the pattern (proved
  // against a probe of both spellings) and the corpus walk (the non-test
  // sources under src/).
  assertFallbackPatternLive()
  assertFloor({
    check: 'check-chart-palette-drift',
    name: 'non-test .ts/.tsx source file(s) swept under src/',
    actual: input.swept,
    min: SWEPT_FILE_FLOOR,
    why: 'The fallback sweep walks every source under src/; fewer files means its root no longer resolves, and zero fallbacks would then read as a pass.',
  })

  // The chart's whole palette is the `ChartConfig` population under the chart
  // island: one entry per slot. Fewer means the pattern or the root stopped
  // matching the palette, and the slot-coverage rule would then report every
  // slot missing for the wrong reason — so the instrument fails first.
  const chartIslandConfigs = input.chartConfigs.filter((config) =>
    config.where.startsWith(CHART_ISLAND_DIR)
  ).length
  assertFloor({
    check: 'check-chart-palette-drift',
    name: `ChartConfig colour(s) under ${CHART_ISLAND_DIR}`,
    actual: chartIslandConfigs,
    min: SLOT_COUNT,
    why: `The chart palette (CHART_PALETTE) holds one ChartConfig entry per slot; reading fewer than ${SLOT_COUNT} means the sweep no longer sees it.`,
  })

  censusLine('Chart Palette Drift', [
    `${PALETTE_COPIES.length} registered palette copies (none since the server resolves record-view option colours; a copy read is a copy registered, a missing one throws)`,
    `${input.fallbacks.length} var(--chart-N) fallback(s) across ${input.swept} source file(s) swept from src/ (walk floor ${SWEPT_FILE_FLOOR}; the population itself is unfloored — it drains on success; pattern proved on a two-spelling probe)`,
    `${input.chartConfigs.length} ChartConfig colour(s) swept from src/, ${chartIslandConfigs} under ${CHART_ISLAND_DIR} (floor ${SLOT_COUNT})`,
    canaryCensus(CANARIES),
    'not covered: an UNREGISTERED whole-palette array (no marker to sweep for); *.test.* files',
  ])

  return evaluateChartPaletteDrift(input)
}

const main = (): number => {
  const outcome = runChartPaletteDrift()
  if (outcome.ok) {
    console.log(outcome.report)
    return 0
  }
  printStderr(outcome.report)
  return 1
}

if (import.meta.main) {
  process.exit(main())
}
