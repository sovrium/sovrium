#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Performance Budget Drift — the client payload surfaces nothing else weighs.
 *
 * WHY THIS EXISTS
 * ---------------
 * Payload weight grows one harmless change at a time, so it needs a ceiling.
 *
 * `Island Payload Budget` (`check-island-payload-budget.ts`) guards the EAGER static-import
 * closure behind `island-entry.js` — what every visitor downloads before any island decides it
 * needs anything. This check does not duplicate it. Its header enumerates what it deliberately
 * does NOT weigh, and this check takes two items of that list:
 *
 *   "the client runtime (client-bundle.js + client-chunks/) and the static
 *    client scripts (separate payloads)"
 *   "the lazy chunks themselves (only the eager closure is budgeted)"
 *
 * WHAT IS ASSERTED
 * ----------------
 * 1. UNIVERSAL PAYLOAD — the `client-bundle.js` loader, the core chunk, every chunk either imports
 *    STATICALLY, and `client-scripts/*.js` stay under {@link UNIVERSAL_BUDGET_BYTES}. This is a
 *    second universal payload sitting beside the eager island closure. It is small (tens of KB
 *    against the closure's hundreds), which is exactly why it needs a tight ceiling: a regression
 *    that would vanish into the closure's headroom is glaring here.
 *
 * 2. CHUNK CORPUS — the total bytes of `island-chunks/*.js` stay under {@link CORPUS_BUDGET_BYTES}.
 *    The eager closure is a small subset of this, and the large remainder is lazy.
 *    `Island Payload Budget` owns the eager figure and prints it live on every run. Lazy is not
 *    free — it is downloaded by every visitor who reaches the feature, and ALL of it is embedded
 *    into the standalone binary by `generate-embedded-runtime-assets.ts`, so corpus growth is
 *    binary growth, unconditionally, for every self-hoster.
 *
 * 3. CROSS-CHUNK DUPLICATION — no library in {@link HEAVY_LIBRARIES} may be bundled into materially
 *    more bytes than the single largest chunk holding it. This is the sharp assertion, and it is
 *    the one a byte budget cannot make: 440 KB of CodeMirror appearing in a second chunk is a 440
 *    KB regression that a corpus ceiling's headroom absorbs in silence.
 *
 * 4. LIBRARY OPERATION SETS — the gzipped operation sets under `src/library/generated/` stay within
 *    their per-provider and total ceilings. They are not client payload, but like the chunk corpus
 *    they are embedded IN FULL into every compiled binary whether or not anyone installs one
 *    operation, so they are binary weight every self-hoster pays. The ceilings and the reader live
 *    in `scripts/lib/library-sources.ts`, shared with `Library Operations`, so the two gates cannot
 *    disagree about a limit.
 *
 * 5. STYLESHEETS — the fresh compiles of three sample apps stay under their ceilings (ADR-059
 *    "Gates first", Amendments 2 and 3; rules, samples and the report-only per-part census in
 *    `scripts/lib/drift/stylesheet-ceilings.ts`): no form (CORE), a base form, every form part.
 *
 * (1) and (2) catch gross drift in aggregate; (3) catches the specific, large, silent regression
 * that aggregate headroom hides. Neither shape substitutes for the other — the same division of
 * labour `Island Payload Budget` draws between its byte budget and its lazy-only library list.
 *
 * WHY DUPLICATION IS MEASURED IN BYTES, NOT CHUNK COUNT
 * ----------------------------------------------------
 * "This library appears in more than one chunk" would fail correct builds. Two libraries
 * legitimately match two chunks each without being duplicated at all: React DOM's real body sits in
 * one 517 KB chunk beside a 3.7 KB re-export façade that merely names its exports, and Better Auth
 * is genuinely code-split into a 31 KB client module plus a symbol referenced from elsewhere. Both
 * are correct builds.
 *
 * So the question asked is a RATIO — total bytes of every chunk containing the library, over the
 * largest single such chunk. A façade moves it to 1.007; a real second copy moves it to ~2.0.
 * {@link MAX_DUPLICATION_RATIO} sits at 1.5, between the two by a wide margin in both directions.
 *
 * `runtime-assets.ts` ships a `codemirrorDedupePlugin` that keeps CodeMirror in one chunk. If it
 * breaks, ~440 KB enters the corpus twice and the only symptom is a bigger binary.
 *
 * MARKER PRECISION IS THE WHOLE GAME, AND IT CUTS BOTH WAYS
 * --------------------------------------------------------
 * A marker minified out of the build makes its entry vacuous. The ratio rule has the mirror hazard
 * too: a marker matching chunks that do not hold the library inflates the ratio and fails a
 * healthy build, which is how a check earns a permanent skip flag.
 *
 * So {@link HEAVY_LIBRARIES} is calibrated against the real build rather than written from the
 * dependency list, and three candidates are left out:
 *
 *   TanStack Query  marker `useQueryClient` matched 0 of 126 chunks — minified
 *                   away, so the entry could never have fired.
 *   React DOM       `Minified React error` matches the façade as well as the
 *                   body; the marker cannot tell a reference from a copy.
 *   Better Auth     `better-auth` matches a `Symbol.for()` string reachable from
 *                   an unrelated chunk. Same defect.
 *
 * Each listed library matches EXACTLY ONE chunk, at ratio 1.000. {@link assertMarkersAreLive}
 * re-proves on every run that each marker still matches something, so the list cannot rot into
 * decoration.
 *
 * NO BOOT-TIME BUDGET: a validate run is mostly Bun startup, and the in-process decode still
 * spreads widely from run to run. A ceiling that does not flake on CI's shared runner sits near
 * 2x, where E2E timeouts already fire, and server bundle bytes (dependencies external) miss where
 * boot cost lives. This check budgets BYTES, not TIME.
 *
 * WHAT FAILS WHEN THERE IS NOTHING TO FIND
 * ----------------------------------------
 * A budget check that stops measuring reports zero bytes and passes forever. Four defences, all
 * hard errors rather than findings:
 *
 *   - {@link runAggregationCanary} runs the measurement functions against synthetic fixtures with
 *     totals known by construction, proves the duplication classifier FIRES on a deliberately
 *     duplicated marker, and proves the eager/lazy split of the client runtime puts a static
 *     import in the universal payload and an `import()` outside it.
 *   - `partitionClientRuntime` refuses a client chunk no import reaches, so a chunk loaded by a
 *     mechanism the walk cannot see fails the gate instead of leaving the universal budget.
 *   - {@link assertMarkersAreLive} throws when a heavy-library marker matches nothing in the build.
 *   - Two floors on the measurement WALKS, {@link SENTINEL_MIN_CORPUS_BYTES} and
 *     {@link SENTINEL_MIN_UNIVERSAL_BYTES}.
 *
 * On that last point, note which populations are floored and which are not. The rule stated in
 * `check-stale-red-claims.ts` is NEVER FLOOR A POPULATION THAT SHRINKS WHEN THE CHECK SUCCEEDS. The
 * floors here sit on "did the walk find the build at all", which does not move when a budget
 * finding is fixed. The finding count itself is floored nowhere, and a payload that legitimately
 * gets SMALLER is a pass, as it must be.
 *
 * WHY A HARDCODED CONSTANT AND NOT A REGENERABLE BASELINE
 * ------------------------------------------------------
 * Following `check-island-payload-budget.ts` verbatim: raising a ceiling is a conscious edit with a
 * diff and a reason. A `--update-baseline` would turn every regression into a one-command rubber
 * stamp.
 *
 * The committed-ratchet shape used by `check-stale-red-claims.ts` IS sanctioned in this repository,
 * and deliberately not used here. It earns its baseline by meeting four conditions: every entry is
 * a defect, the healthy end state is an empty baseline, it is monotonic by mechanism, and
 * regeneration can only ever record a drain. A payload size meets none of them — it is legitimately
 * nonzero, and it legitimately rises when a real feature ships.
 *
 * Wiring: registered in the Global Drift Check gate as "Performance Budget Drift"
 * (`scripts/quality/check-drift.ts`), which `bun run quality` runs as its `Drift Checks` step.
 * Skippable with `--skip-performance-budget-drift`.
 *
 * Usage:
 *   bun run scripts/drift/check-performance-budget.ts
 *
 * Exit codes:
 *   0  every budget respected
 *   1  a budget was exceeded and/or a heavy library was duplicated
 *   2  unexpected error (build failure, collapsed measurement, dead marker)
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { readClientFeatures } from '../lib/drift/client-feature-ceilings'
import {
  measureDuplication,
  readClientRuntime,
  readJsChunks,
  runPartitionCanary,
  sumJsBytes,
  type Chunk,
  type DuplicationMeasure,
} from '../lib/drift/js-chunks'
import { readStylesheetGate } from '../lib/drift/stylesheet-ceilings'
import {
  OPERATION_SETS_TOTAL_BUDGET_BYTES,
  operationSetBudgetFindings,
  operationSetSizes,
} from '../lib/library-sources'
import {
  buildRuntimeAssets,
  CLIENT_CHUNKS_DIR,
  CLIENT_CORE_RUNTIME_CHUNK_PREFIX,
} from '../lib/runtime-assets'
import { scopeNote } from '../lib/tool-output'
import type { DriftOutcome } from '../lib/drift-types'

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))
const SRC_DIR = join(REPO_ROOT, 'src')

// =============================================================================
// Budgets
// =============================================================================

/**
 * Ceiling for the universal non-island payload, in bytes: the `client-bundle.js` loader, the core
 * chunk and their static-import closure in `client-chunks/`, and every file in `client-scripts/`.
 *
 * THE RULE — a fixed slack, checked rather than remembered
 * -------------------------------------------------------------------------------------
 * The ceiling is the last reading plus {@link UNIVERSAL_BUDGET_SLACK_BYTES}, in BOTH directions:
 *
 * - RAISE — a change that legitimately grows the payload sets this constant to `measured + slack`
 *   in the same commit, with the reason.
 * - LOWER-ON-DROP — when the payload shrinks by more than the slack, the constant comes down to
 *   `measured + slack` in the same commit, so the win is banked rather than left as silence.
 *
 * {@link universalBudgetFindings} fails the gate on either side: `measured > ceiling` (EXCEEDED)
 * and `ceiling > measured + slack` (LOOSE). The two printed messages name the exact value to write.
 * A fixed byte count stays the same size as the payload grows, where a percentage does not.
 *
 * WHY THIS PAYLOAD IS HELD THIS TIGHT. It is measured in tens of kilobytes and every page loads it,
 * so anything that lands here is a large proportional regression even when it is a small absolute
 * one.
 *
 * WHAT COUNTS: `partitionClientRuntime` (`scripts/lib/drift/js-chunks.ts`) walks the built import
 * graph from the loader and the core chunk, which every page runs (`CORE_RUNTIME_FEATURES`,
 * `render/page/page-interactivity.ts`). Their STATIC closure is universal; a chunk reached only
 * through an `import()` is weighed with the chunk corpus instead.
 */
const UNIVERSAL_BUDGET_BYTES = 53_160

/**
 * The fixed slack above the last reading that {@link UNIVERSAL_BUDGET_BYTES} may sit at, and the
 * size of drop that obliges lowering it. One number for both directions.
 */
export const UNIVERSAL_BUDGET_SLACK_BYTES = 128

/**
 * The universal-payload verdict, as a pure function so the rule is unit-tested rather than
 * described. Empty when `measured <= ceiling <= measured + slack`.
 */
export const universalBudgetFindings = (
  measured: number,
  ceiling: number = UNIVERSAL_BUDGET_BYTES,
  slack: number = UNIVERSAL_BUDGET_SLACK_BYTES
): readonly Finding[] => {
  const target = measured + slack
  if (measured > ceiling) {
    return [
      {
        message:
          `UNIVERSAL PAYLOAD BUDGET EXCEEDED by ${measured - ceiling} B — ${measured} B shipped, ` +
          `ceiling ${ceiling} B. If the growth is legitimate, set UNIVERSAL_BUDGET_BYTES to ` +
          `${target} (measured + ${slack} B) in the same commit, with its reason.`,
      },
    ]
  }
  if (ceiling > target) {
    return [
      {
        message:
          `UNIVERSAL PAYLOAD BUDGET IS LOOSE by ${ceiling - target} B — ${measured} B shipped, ` +
          `ceiling ${ceiling} B, more than ${slack} B above it. Lower UNIVERSAL_BUDGET_BYTES to ` +
          `${target} (measured + ${slack} B) in this commit, so the drop is banked rather than ` +
          `left as silent headroom.`,
      },
    ]
  }
  return []
}

/**
 * Ceiling for the whole island chunk corpus, in bytes.
 *
 * Nearly all of it is lazy — never universal, but embedded in full into the
 * standalone binary, so it is a fixed cost to every self-hoster regardless of
 * which features their app uses.
 *
 * The eager slice is not quoted here: `Island Payload Budget` owns that figure
 * and prints it live.
 *
 * Set ~14% above the measured corpus: enough that ordinary feature work does
 * not trip it, tight enough that a new heavy dependency cannot hide inside it.
 *
 * When the corpus drops, lower the ceiling with it: a win left in place is
 * silent headroom, and the import that undoes it would pass.
 *
 * That margin absorbs ~600 KB of lazy growth unseen, tolerable only because Island Payload Budget
 * holds every lazy island's mount cost.
 */
const CORPUS_BUDGET_BYTES = 4_863_000

/**
 * Maximum tolerated ratio of (total bytes of all chunks containing a library) to
 * (bytes of the largest single chunk containing it).
 *
 * A correctly split library scores 1.000. A re-export façade beside the real
 * body scores ~1.01. A genuine second copy scores ~2.0. 1.5 sits between the
 * two with wide margin on both sides — see the header for the measurements that
 * placed it there.
 */
const MAX_DUPLICATION_RATIO = 1.5

/**
 * Libraries heavy enough that a duplicated copy is a regression on its own, each
 * with markers that survive minification AND identify the library BODY rather
 * than a reference to it.
 *
 * Every entry matches exactly one chunk, at ratio 1.000. The header names three candidates left out
 * for imprecise or dead markers. Do not add an entry without measuring it against a real build
 * first: a marker that matches nothing guards nothing, and a marker that over-matches fails a
 * healthy build.
 *
 * TanStack Table's candidate markers, and the number of chunks each one matches:
 *
 *   rowSortingFeature       1   <- chosen
 *   columnResizing          1      generic identifier; over-match risk
 *   getCoreRowModel         1      still live, but a v8-era spelling
 *   tableFeatures           0      minified away (the registry call itself)
 *   createFilteredRowModel  0      minified away (the row-model factory)
 *
 * `rowSortingFeature` wins on three counts: it survives as a STRING LITERAL in v9's
 * feature-registration helpers, so no minifier can reach it; it names the library BODY rather than
 * a call into it; and it is unambiguously TanStack Table, where `columnResizing` is a word any
 * resizable grid could emit. Markers are OR-matched, so this entry keeps exactly one — a second
 * marker can only widen the hit set and inflate the very ratio the entry exists to measure.
 */
const HEAVY_LIBRARIES: readonly {
  readonly name: string
  readonly markers: readonly string[]
}[] = [
  { name: 'CodeMirror', markers: ['@codemirror', 'cm-content'] },
  { name: 'Tiptap / ProseMirror', markers: ['ProseMirror'] },
  { name: 'FullCalendar', markers: ['fc-daygrid'] },
  { name: '@dnd-kit', markers: ['DndContext'] },
  { name: 'TanStack Table', markers: ['rowSortingFeature'] },
]

/**
 * Libraries that must appear in ZERO chunks — the complement of {@link HEAVY_LIBRARIES}, which
 * measures how a PRESENT library is split.
 *
 * WHY THIS IS NOT JUST A BUDGET
 * -----------------------------
 * `CORPUS_BUDGET_BYTES` would also catch the regression below, but only in aggregate and only
 * while the headroom stays small — and it reports "corpus budget exceeded by N KB", which says
 * nothing about what came back. A budget can be absorbed by headroom, a named library cannot.
 *
 * THE ONE ENTRY, AND WHY IT IS COUNT-BASED
 * ----------------------------------------
 * Lucide's icon set reached the island graph through
 * `import * as LucideIcons from 'lucide-react'` plus a `[name]` index in
 * `lucide-resolver.ts`. A namespace read through a computed key is unshakeable
 * by construction, so all ~2,000 icons were retained: a 668,323-byte chunk
 * (174,296 gzip) statically imported by `kpi-island`, `menu-island` and
 * `admin-sidebar-island`. `Island Payload Budget` could not see it — that check
 * measures the EAGER closure and lucide sat one `import()` boundary beyond.
 * Icons now ship as server-resolved GEOMETRY in `data-island-props`, and the
 * client imports only lucide's generic `Icon` (measured: 1,073 bytes).
 *
 * The markers are icon NAME literals, which `createLucideIcon` receives as
 * string arguments and no minifier can reach. All four were verified present in
 * the pre-change build and absent from the post-change one.
 *
 * `minMarkerHits` is 2 rather than 1 deliberately. A single deliberate
 * `import { CircleArrowOutUpRight } from 'lucide-react'` is legitimate and
 * emits exactly one of these literals — it tree-shakes to ~300 bytes and is not
 * the regression. Only the barrel emits several at once, so requiring two
 * distinct obscure names separates "someone used an icon" from "the set is
 * back" without a byte threshold to tune.
 */
const CORPUS_FORBIDDEN: readonly {
  readonly name: string
  readonly remedy: string
  readonly markers: readonly string[]
  readonly minMarkerHits: number
}[] = [
  {
    name: "Lucide's full icon set",
    remedy:
      'An island (or something an island reaches) imports ' +
      '@/presentation/utils/lucide-resolver, whose namespace import retains every ' +
      'icon. Render @/presentation/utils/lucide-glyph from server-resolved ' +
      'geometry instead — see the header of either module.',
    markers: [
      'zodiac-scorpio',
      'circle-arrow-out-up-right',
      'a-large-small',
      'square-dashed-kanban',
    ],
    minMarkerHits: 2,
  },
]

/**
 * Findings for every {@link CORPUS_FORBIDDEN} entry whose marker basket is hit
 * often enough to mean the library BODY is present rather than one symbol of it.
 */
const measureForbidden = (chunks: readonly Chunk[]): readonly Finding[] =>
  CORPUS_FORBIDDEN.flatMap((entry) => {
    const hits = entry.markers.filter((marker) =>
      chunks.some((chunk) => chunk.source.includes(marker))
    )
    if (hits.length < entry.minMarkerHits) return []
    const carriers = chunks.filter((chunk) =>
      entry.markers.some((marker) => chunk.source.includes(marker))
    )
    return [
      {
        message:
          `${entry.name} IS BACK IN THE ISLAND CORPUS — ${hits.length} of ` +
          `${entry.markers.length} marker(s) matched (threshold ${entry.minMarkerHits}) in ` +
          `${carriers.map((c) => `${c.name} @ ${kb(c.size)}`).join(', ')}. ${entry.remedy}`,
      },
    ]
  })

/**
 * Floor for the chunk corpus walk. The corpus must contain the React runtime
 * (~517 KB in a single chunk), so anything below this means the walk collapsed
 * — a renamed output directory, a broken `.js` filter — and every budget above
 * became vacuously satisfied.
 *
 * This floors the MEASUREMENT, not a finding population: fixing a budget
 * violation does not reduce the number of chunks found. See the header.
 */
const SENTINEL_MIN_CORPUS_BYTES = 500_000

/**
 * Floor for the universal payload walk. The core chunk alone is tens of KB, while the loader
 * plus the client scripts WITHOUT any chunk come to ~8.6 KB, so a walk that silently lost
 * `client-chunks/` lands under this floor instead of reading as a healthy, smaller payload.
 */
const SENTINEL_MIN_UNIVERSAL_BYTES = 15_000

/** How many offending chunks a duplication finding names before summarising. */
const MAX_REPORTED_CHUNKS = 8

/** What this check does NOT cover — printed with the scope line on every run. */
const SCOPE_NOTES: readonly string[] = [
  'boot and request wall-clock time (measured and deliberately not gated — see header)',
  'gzip/brotli transfer size (raw bytes on disk are measured)',
  'CSS weight beyond the three stylesheet sample apps (other apps, the generic pre-compiled file)',
  'the eager island closure (covered by Island Payload Budget)',
  'per-chunk size of an island chunk (the corpus total and per-library duplication are budgeted; Island Payload Budget holds each island, and a lazy client chunk has its own ceiling)',
]

// =============================================================================
// Measurement (the chunk reader and the duplication ratio live in scripts/lib/drift/js-chunks.ts)
// =============================================================================

/** Human-readable KB, one decimal. */
const kb = (bytes: number): string => `${(bytes / 1024).toFixed(1)} KB`

// =============================================================================
// Canaries
// =============================================================================

/**
 * Fixture written to a temp directory on every run. Sizes are known by
 * construction, so {@link runAggregationCanary} can assert exact totals: if
 * `sumJsBytes` stops matching `.js`, stops reading, or starts double-counting,
 * the arithmetic changes and the canary throws.
 *
 * `dup-a` and `dup-b` both carry CANARY_MARKER at equal size, so the classifier
 * must report ratio 2.0. `solo` carries it nowhere. `notes.txt` must be ignored.
 */
const CANARY_MARKER = 'SOVRIUM_CANARY_HEAVY_LIBRARY'
const CANARY_FILES: readonly { readonly name: string; readonly body: string }[] = [
  { name: 'dup-a.js', body: `/*${CANARY_MARKER}*/${'x'.repeat(1000)}` },
  { name: 'dup-b.js', body: `/*${CANARY_MARKER}*/${'x'.repeat(1000)}` },
  { name: 'solo.js', body: 'y'.repeat(500) },
  { name: 'notes.txt', body: 'z'.repeat(9999) },
]

/**
 * Prove the measurement functions still measure, before any real number is
 * trusted. Throws — never reports a finding — because a broken detector is not
 * a budget violation, it is a check that has stopped working.
 */
export const runAggregationCanary = (): void => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-perf-canary-'))
  try {
    mkdirSync(dir, { recursive: true })
    for (const file of CANARY_FILES) writeFileSync(join(dir, file.name), file.body)

    const expectedBytes = CANARY_FILES.filter((f) => f.name.endsWith('.js')).reduce(
      (total, f) => total + Buffer.byteLength(f.body),
      0
    )
    const measuredBytes = sumJsBytes(dir)
    if (measuredBytes !== expectedBytes) {
      throw new Error(
        `aggregation canary: sumJsBytes returned ${measuredBytes} for a fixture of ` +
          `${expectedBytes} bytes across 3 .js files (plus one .txt that must be ignored). ` +
          `Byte aggregation has broken, so every budget in this check is measuring the ` +
          `wrong number.`
      )
    }

    const chunks = readJsChunks(dir)
    if (chunks.length !== 3) {
      throw new Error(
        `aggregation canary: readJsChunks found ${chunks.length} chunk(s) in a fixture of ` +
          `exactly 3 .js files. The directory walk has broken.`
      )
    }

    const [duplicated, clean] = measureDuplication(chunks, [
      { name: 'canary-duplicated', markers: [CANARY_MARKER] },
      { name: 'canary-absent', markers: ['SOVRIUM_CANARY_STRING_THAT_IS_NOWHERE'] },
    ])
    if (duplicated === undefined || Math.abs(duplicated.ratio - 2) > 0.001) {
      throw new Error(
        `aggregation canary: a marker present in two equally-sized chunks scored ratio ` +
          `${duplicated?.ratio.toFixed(3) ?? 'undefined'}, expected 2.000. The duplication ` +
          `classifier has stopped detecting duplication — the sharpest assertion in this ` +
          `check is inert.`
      )
    }
    if (clean === undefined || clean.ratio !== 0) {
      throw new Error(
        `aggregation canary: a marker present in NO chunk scored ratio ` +
          `${clean?.ratio.toFixed(3) ?? 'undefined'}, expected 0. The classifier is matching ` +
          `chunks it should not, which would fail healthy builds.`
      )
    }
    runPartitionCanary(CLIENT_CORE_RUNTIME_CHUNK_PREFIX)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * Throw if any {@link HEAVY_LIBRARIES} marker matches nothing in the built
 * corpus. Such an entry can never fire, so it reads as protection and gives
 * none. Remedy: the library left the bundle (delete its entry) or its marker no
 * longer survives minification (replace the marker with one that does).
 */
const assertMarkersAreLive = (measures: readonly DuplicationMeasure[]): void => {
  const dead = measures.filter((measure) => measure.chunks.length === 0)
  if (dead.length > 0) {
    throw new Error(
      `heavy-library entr(ies) match nothing in the built island corpus: ` +
        `${dead.map((d) => d.name).join(', ')}. Such an entry can never fire, so it guards ` +
        `nothing. Either the library left the bundle (remove its entry from HEAVY_LIBRARIES ` +
        `in scripts/drift/check-performance-budget.ts) or its marker no longer survives ` +
        `minification (replace it with one that does).`
    )
  }
}

// =============================================================================
// Reporting
// =============================================================================

interface Finding {
  readonly message: string
}

export const formatPerformanceReport = (
  findings: readonly Finding[],
  universalBytes: number,
  corpusBytes: number,
  chunkCount: number
): string => {
  if (findings.length === 0) {
    return (
      `Performance Budget Drift — universal payload ${universalBytes} B / ` +
      `${UNIVERSAL_BUDGET_BYTES} B (slack ${UNIVERSAL_BUDGET_SLACK_BYTES} B), chunk corpus ${kb(corpusBytes)} / ` +
      `${kb(CORPUS_BUDGET_BYTES)} across ${chunkCount} chunk(s), no heavy library duplicated.`
    )
  }

  const lines: string[] = [
    'Performance Budget Drift — the client payload is out of budget.',
    '',
    `  Universal payload (loader + core + their static imports + client-scripts/): ${universalBytes} B`,
    `  Island chunk corpus: ${kb(corpusBytes)} across ${chunkCount} chunk(s)`,
    '',
  ]

  for (const finding of findings) lines.push(`  ${finding.message}`)

  lines.push(
    '',
    '  These are the payload surfaces Island Payload Budget deliberately does not',
    '  weigh. The chunk corpus is embedded IN FULL into the standalone binary, so',
    '  corpus growth is binary growth for every self-hoster, lazy or not.',
    '',
    '  Inspect the numbers yourself with:',
    '      bun run scripts/drift/check-performance-budget.ts',
    '',
    '  If the growth is legitimate, raise the corresponding constant in',
    '  scripts/drift/check-performance-budget.ts in the same commit, with a reason.',
    `  The universal ceiling is always measured + ${UNIVERSAL_BUDGET_SLACK_BYTES} B, raised and lowered alike.`,
    '  A duplication finding is almost never legitimate — it usually means a',
    '  shared dependency stopped being hoisted into one chunk (see the',
    '  codemirrorDedupePlugin in scripts/lib/runtime-assets.ts).'
  )

  return lines.join('\n')
}

// =============================================================================
// Runner
// =============================================================================

export const runPerformanceBudgetDrift = async (): Promise<DriftOutcome> => {
  // Prove the instruments before trusting a reading from them.
  runAggregationCanary()

  const outDir = mkdtempSync(join(tmpdir(), 'sovrium-perf-budget-'))

  try {
    // Build the REAL artifact with the REAL builder, into a temp dir — never
    // `dist/`, so this cannot perturb the mutating Generated Assets Drift check
    // and can run concurrently with every other drift check.
    await buildRuntimeAssets(outDir, SRC_DIR)

    const chunks = readJsChunks(join(outDir, 'island-chunks'))
    const runtime = readClientRuntime(outDir, CLIENT_CHUNKS_DIR, CLIENT_CORE_RUNTIME_CHUNK_PREFIX)
    // A lazy client chunk loads on first use, like a lazy island chunk, and is embedded in the binary
    // like one, so it is weighed with the corpus. Every client chunk lands in exactly one of the two.
    const lazyClientBytes = runtime.lazy.reduce((total, chunk) => total + chunk.size, 0)
    const corpusBytes = chunks.reduce((total, chunk) => total + chunk.size, lazyClientBytes)
    const universalBytes =
      runtime.eager.reduce((total, chunk) => total + chunk.size, 0) +
      sumJsBytes(join(outDir, 'client-scripts'))

    if (corpusBytes < SENTINEL_MIN_CORPUS_BYTES) {
      throw new Error(
        `island chunk corpus measured only ${kb(corpusBytes)} across ${chunks.length} chunk(s), below ` +
          `the ${kb(SENTINEL_MIN_CORPUS_BYTES)} sentinel, yet it MUST hold the React runtime: the walk ` +
          `(output directory, .js filter, readJsChunks) has broken and every budget here is vacuous.`
      )
    }
    if (universalBytes < SENTINEL_MIN_UNIVERSAL_BYTES) {
      throw new Error(
        `universal payload measured only ${kb(universalBytes)}, below the ` +
          `${kb(SENTINEL_MIN_UNIVERSAL_BYTES)} sentinel. The core client chunk alone is ~38 KB, ` +
          `so the walk has broken (most likely ${CLIENT_CHUNKS_DIR}/ was renamed or not ` +
          `read) and the universal budget is vacuous.`
      )
    }

    const measures = measureDuplication(chunks, HEAVY_LIBRARIES)
    assertMarkersAreLive(measures)

    const operationSets = operationSetSizes()
    const operationSetBytes = operationSets.reduce((sum, { bytes }) => sum + bytes, 0)
    const findings: Finding[] = [
      ...measureForbidden(chunks),
      ...operationSetBudgetFindings(operationSets).map((detail) => ({
        message: `LIBRARY OPERATION SET BUDGET EXCEEDED — ${detail}.`,
      })),
    ]

    const features = readClientFeatures(runtime, CLIENT_CORE_RUNTIME_CHUNK_PREFIX)
    findings.push(...universalBudgetFindings(universalBytes), ...features.findings)
    const stylesheets = await readStylesheetGate()
    findings.push(...stylesheets.findings.map((message) => ({ message })))

    if (corpusBytes > CORPUS_BUDGET_BYTES) {
      findings.push({
        message:
          `CHUNK CORPUS BUDGET EXCEEDED by ${kb(corpusBytes - CORPUS_BUDGET_BYTES)} — ` +
          `${kb(corpusBytes)} across ${chunks.length} chunk(s), ceiling ` +
          `${kb(CORPUS_BUDGET_BYTES)}.`,
      })
    }

    for (const measure of measures) {
      if (measure.ratio > MAX_DUPLICATION_RATIO) {
        // Name the heaviest offenders only. A real duplication involves two or
        // three chunks; an over-broad MARKER can match a hundred, and dumping
        // all of them buries the ratio — the one number that says which of the
        // two just happened — under a screenful of filenames.
        const shown = measure.chunks.slice(0, MAX_REPORTED_CHUNKS)
        const rest = measure.chunks.length - shown.length
        findings.push({
          message:
            `${measure.name} IS DUPLICATED across chunks — ${kb(measure.totalBytes)} total in ` +
            `${measure.chunks.length} chunk(s) against a largest single chunk of ` +
            `${kb(measure.largestBytes)} (ratio ${measure.ratio.toFixed(2)}, max ` +
            `${MAX_DUPLICATION_RATIO}). Heaviest: ` +
            `${shown.map((c) => `${c.name} @ ${kb(c.size)}`).join(', ')}` +
            `${rest > 0 ? `, and ${rest} more` : ''}.`,
        })
      }
    }

    if (findings.length > 0) {
      const top = chunks
        .toSorted((a, b) => b.size - a.size)
        .slice(0, 5)
        .map((c) => `      ${kb(c.size).padStart(9)}  ${c.name}`)
        .join('\n')
      findings.push({ message: `Largest chunks:\n${top}` })
    }

    scopeNote(
      'performance-budget',
      `  Performance Budget scope — universal payload ${universalBytes} B / ` +
        `${UNIVERSAL_BUDGET_BYTES} B (measured + at most ${UNIVERSAL_BUDGET_SLACK_BYTES} B; eager: ` +
        `${runtime.eager.map((c) => c.name).join(', ')}); ${features.scope}; chunk corpus ${kb(corpusBytes)} / ` +
        `${kb(CORPUS_BUDGET_BYTES)} across ${chunks.length} island chunk(s) + ${runtime.lazy.length} ` +
        `lazy client chunk(s) (${lazyClientBytes} B); library operation sets ` +
        `${kb(operationSetBytes)} / ${kb(OPERATION_SETS_TOTAL_BUDGET_BYTES)} across ` +
        `${operationSets.length} provider(s); duplication ratio ` +
        `(max ${MAX_DUPLICATION_RATIO}) for ` +
        `${measures.map((m) => `${m.name} ${m.ratio.toFixed(2)}`).join(', ')}; ` +
        `absent from the corpus: ${CORPUS_FORBIDDEN.map((f) => f.name).join(', ')}; ` +
        `${stylesheets.scope}; ` +
        `not covered: ${SCOPE_NOTES.join('; ')}.`
    )

    return {
      ok: findings.length === 0,
      report: formatPerformanceReport(findings, universalBytes, corpusBytes, chunks.length),
    }
  } finally {
    rmSync(outDir, { recursive: true, force: true })
  }
}

// =============================================================================
// CLI
// =============================================================================

const main = async (): Promise<void> => {
  const outcome = await runPerformanceBudgetDrift()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-performance-budget failed: ${message}`)
    process.exit(2)
  })
}
