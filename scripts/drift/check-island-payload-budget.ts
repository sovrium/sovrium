#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Island Payload Budget (standalone)
 *
 * Guards the EAGER island payload — the bytes every visitor downloads before
 * a single island has decided it needs anything — against silent regression.
 *
 * WHY THIS EXISTS
 * ---------------
 * The island bundle is code-split: `island-entry.js` is a re-export façade and
 * each heavy component (rich-text editor, code editor, calendar, charts,
 * drag-and-drop) lives behind a `import()` boundary so it ships only to the
 * pages that mount it. That split keeps most of the corpus off a page's first
 * load, and it is held together by nothing but the shape of the import
 * statements.
 *
 * One plain VALUE import undoes it. Changing
 *
 *     const load = () => import('../rich-text-editor-field')      // lazy
 *     import type { X } from '../rich-text-editor-field/props'    // erased
 *
 * into
 *
 *     import { RichTextEditorField } from '../rich-text-editor-field'  // EAGER
 *
 * pulls Tiptap + ProseMirror into the universal payload, and the eager closure
 * roughly doubles. Lint and typecheck both pass: a value import is perfectly
 * legal code.
 *
 * The `props.ts` split covers *type* imports structurally; this check covers a
 * deliberate value import from the barrel.
 *
 * MEASURE THE CLOSURE, NEVER THE ENTRY FILE
 * -----------------------------------------
 * `island-entry.js` is a ~1.8 KB façade over a ~233 KB static closure, and a new
 * eager dependency lands in a CHUNK, never in the façade. Every number here is
 * the closure.
 *
 * WHAT IS ASSERTED
 * ----------------
 * 1. BUDGET — the eager static-import closure's CODE (its bytes minus Bun's
 *    modulepreload chunk graph, see {@link parseChunkGraph}) stays under
 *    {@link BUDGET_BYTES}, and the graph stays under
 *    {@link GRAPH_BYTES_PER_CHUNK} per chunk it lists. Catches gross regression
 *    in aggregate without letting the chunk COUNT spend the code headroom.
 * 2. LAZY-ONLY LIBRARIES — none of {@link LAZY_ONLY_LIBRARIES} appears anywhere
 *    in the eager closure. This is the sharp assertion: each of those libraries
 *    is hundreds of KB and belongs behind an `import()`, so naming them
 *    directly catches the exact regression above regardless of where the byte
 *    budget happens to sit. A budget alone can be absorbed by headroom; a
 *    named library cannot.
 * 3. PER-ISLAND MOUNT COST — for every lazy island, the bytes a visitor
 *    downloads to mount THAT island stay under its own row in
 *    {@link ISLAND_MOUNT_CEILINGS}. See the next section: (1) and (2) are blind
 *    to everything past the first `import()` boundary.
 *
 * 4. PER-ISLAND CHUNK COUNT — the files in each lazy island's static closure
 *    stay at or under their frozen row in `scripts/baselines/island-chunk-counts.json`,
 *    a ratchet that only goes down (ADR-059; the rules are in
 *    `scripts/lib/drift/island-chunk-counts.ts`). Bytes alone let a two-island page
 *    fetch 85 modules: every chunk is one more step of the import waterfall.
 *
 * 5. LAZY RUNTIME — `applyWrite` and its refresh half are `import()` roots no mount
 *    or eager chunk reaches (`scripts/lib/drift/write-runtime-laziness.ts`, DEC-1667),
 *    and no sidebar island mounts the query observer (`.../query-free-islands.ts`).
 *
 * (1) and (2) are needed together. (1) without (2) tolerates a heavy library
 * sneaking in under remaining headroom; (2) without (1) tolerates unbounded
 * growth in first-party code. (3) and (4) cover a different population.
 *
 * WHY (3) EXISTS — a namespace import of `lucide-react` read by a computed key cannot
 * be tree-shaken, so Bun hoists the whole ~2,000-icon set into ONE shared chunk every
 * island importing it pays for. (1) and (2) do not move a byte: the chunk sits one
 * `import()` boundary beyond the walk. (3) measures the population neither looks at:
 * each lazy island's own closure minus the eager closure the visitor already has.
 *
 * ONE CEILING FOR EVERY ISLAND would not do: it must clear the largest island (the data
 * table), so a small island carrying a whole icon set sails under it. Hence per-island
 * ceilings ({@link ISLAND_MOUNT_CEILINGS}), each ~15% (or 8 KB) above its reading; ~25
 * closures share Base UI and floating-ui, so a large shared bump moves many rows at
 * once.
 *
 * HOW IT MEASURES
 * ---------------
 * It runs the REAL builder (`buildRuntimeAssets`, which `build.ts` and
 * `build-binary.ts` call) into a temp directory, never `dist/`, then walks static
 * imports from `island-entry.js`. A guard that re-implemented the bundler config
 * would measure an artifact that does not ship. The build costs ~350ms, and the
 * temp dir keeps it out of `Generated Assets Drift`'s way.
 *
 * Static vs dynamic: `import x from './c.js'`, `import './c.js'` and
 * `export … from './c.js'` are EAGER and traversed. `import('./c.js')` is a
 * split point and is NOT traversed by {@link collectEagerClosure} — that is
 * precisely the boundary assertions (1) and (2) protect. Assertion (3) walks the
 * OTHER side of it: {@link collectLazyRoots} collects every dynamic-import
 * target, transitively, and each becomes the entry of its own closure walk.
 *
 * Lazy roots are discovered STRUCTURALLY (whatever some chunk `import()`s), never
 * by filename: there is ONE bundler entrypoint, so every island chunk is a split
 * point, and several of them are called `index-<hash>.js`.
 *
 * Wiring: "Island Payload Budget" in the Global Drift Check (`scripts/quality/check-drift.ts`),
 * skippable from `bun run quality` with `--skip-island-payload-budget`.
 *
 * Usage: `bun run scripts/drift/check-island-payload-budget.ts [--table | --freeze-chunk-counts]`
 *
 * `--table` additionally prints the per-island measured / ceiling / headroom /
 * re-derived table used to re-baseline {@link ISLAND_MOUNT_CEILINGS}. It is a
 * reporting mode layered on top of the assertions, never a bypass: the same
 * findings are computed and the same exit code is returned either way.
 * `--freeze-chunk-counts` lowers the chunk-count rows to this build and refuses
 * (exit 2) when any row would rise.
 *
 * Exit codes:
 *   0  eager payload within budget and free of lazy-only libraries, and every
 *      lazy island within its mount-cost ceiling
 *   1  a budget was exceeded and/or a lazy-only library went eager
 *   2  unexpected error (build failure, unreadable output, collapsed walk)
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  compareChunkCounts,
  freezeChunkCounts,
  groupChunkCounts,
  readChunkCountBaseline,
} from '../lib/drift/island-chunk-counts'
import { ISLAND_MOUNT_CEILINGS, raiseAllowance } from '../lib/drift/island-mount-ceilings'
import { readJsChunks } from '../lib/drift/js-chunks'
import { LAZY_ONLY_LIBRARIES } from '../lib/drift/lazy-only-libraries'
import { checkQueryFreeIslands } from '../lib/drift/query-free-islands'
import { listDirSync } from '../lib/drift/walk'
import {
  checkWriteRuntimeBuild,
  checkWriteRuntimeImporters,
} from '../lib/drift/write-runtime-laziness'
import { buildRuntimeAssets } from '../lib/runtime-assets'
import { scopeNote } from '../lib/tool-output'
import type { DriftOutcome } from '../lib/drift-types'

// =============================================================================
// Budget
// =============================================================================

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))
const SRC_DIR = join(REPO_ROOT, 'src')

/**
 * Ceiling for the eager static-import closure, in bytes.
 *
 * Almost all of it is the `react-dom` + `scheduler` chunk. That React runtime
 * is the irreducible floor — the island bootstrap cannot mount anything without
 * it — so the first-party eager surface is a few tens of KB.
 *
 * Re-measure, never quote. The scope line prints the live closure on every run; it
 * is the only figure that cannot rot.
 *
 * Deliberately tight: a legitimate change raises this constant IN THE SAME COMMIT
 * with a reason — a bumped number with a rationale is a decision; a wide budget
 * nobody ever touches is decoration.
 *
 * The two form islands stay OUT of this closure thanks to the SSR-emitted
 * `<link rel="modulepreload">` (`src/infrastructure/assets/island-preload-manifest.ts`),
 * not an optimisation: without it `crud-form` mounts after `load` and ten upload specs
 * fail on a form that silently discards the file.
 *
 * HEADROOM IS SPENT — READ THIS BEFORE THE NEXT EAGER CHANGE
 * ----------------------------------------------------------------------
 * The margin is consumed by drift: look for a trim (something that could sit
 * behind an `import()`) before a raise; a raise re-measures, never nudges.
 *
 * CODE AND CHUNK GRAPH ARE BOUND APART
 * -------------------------------------------------------------------
 * The graph grows with the CHUNK COUNT, so counting it here would spend
 * headroom meant to catch code. This constant bounds CODE only — the eager
 * closure minus the `__chunks(...)` call that {@link parseChunkGraph} locates
 * in `island-entry.js` — and the graph gets its own bound,
 * {@link GRAPH_BYTES_PER_CHUNK}, that scales with the chunk count. If the call
 * cannot be found intact the check fails with exit 2 (Bun changed its output
 * shape) rather than measuring against a wrong span.
 *
 * WHAT MAY RAISE IT — each measured cold, and stated in the commit that raises
 * it:
 *
 * - An island registration: a loader and an `ISLANDS` entry in the registry chunk
 *   (about 100 B), which a lazy island cannot shed. Demoting a
 *   `PRIORITY_ISLAND_LOADERS` entry saves ~25 B and revives the first-gesture
 *   race.
 * - A rule that must run before the first mount (`islands/runtime/island-mount-timing.ts`), so
 *   cannot sit behind an `import()`; or a new version of a library the islands load eagerly. The
 *   headroom is kept to a few hundred bytes on purpose: it is what makes the next eager growth fail
 *   here and get the review above.
 */
const BUDGET_BYTES = 265_444

/**
 * Bound on Bun's chunk graph, in bytes PER CHUNK it lists — see
 * {@link parseChunkGraph}. The graph is asserted as
 * `graph.bytes <= chunkCount x GRAPH_BYTES_PER_CHUNK`, so a new chunk brings its
 * own allowance and only FATTER nodes (more dependency edges per chunk, longer
 * chunk names) can trip it.
 *
 * A chunk costs an id (~11 B) and a node that grows with its dependency edges, and an index past 99
 * costs a digit more. The bound sits just above the measured mean — the same "conscious edit with a
 * reason" discipline as {@link BUDGET_BYTES}: if dependency fan-out legitimately grows, re-measure
 * and raise it.
 */
const GRAPH_BYTES_PER_CHUNK = 71

/**
 * Minimum plausible closure size. The closure MUST contain the React runtime;
 * anything under this means the walk collapsed (Bun changed its chunk naming,
 * the import regex stopped matching, the entry moved) and every assertion above
 * became vacuously true. Failing loudly beats passing forever on a broken
 * measurement.
 */
const SENTINEL_MIN_BYTES = 200_000

/**
 * Minimum plausible number of lazy roots. Floors the measurement WALK, not a
 * finding count — the rule from `check-stale-red-claims.ts` is never to floor a
 * population that SHRINKS when the check succeeds, and this one does not: fixing
 * an over-budget island does not remove islands. If the dynamic-import scan
 * stops matching (Bun changes how it emits `import()`, or the regex drifts),
 * assertion (3) silently checks nothing, and a floor is the only thing that
 * notices.
 */
const SENTINEL_MIN_LAZY_ROOTS = 30

/** What this check does NOT cover — printed with the scope line each run. */
const SCOPE_NOTES: readonly string[] = [
  'the corpus TOTAL across all chunks, and any chunk no import() reaches (Performance Budget Drift owns both)',
  'gzip/brotli transfer size (raw bytes on disk are measured)',
  'the client runtime (client-bundle.js + client-chunks/) and the static client scripts (separate payloads)',
  'CSS weight',
  'a chunk shared by several islands is counted in each of their mount costs',
]

// =============================================================================
// Closure walk
// =============================================================================

/**
 * Static (eager) module specifiers: `import … from 'x'`, bare `import 'x'`, and
 * `export … from 'x'`. Deliberately does NOT match `import('x')` — call
 * expressions are split points, and the leading-delimiter class rejects the
 * `(` that follows `import` in a dynamic call.
 */
const STATIC_IMPORT_RE =
  /(?:^|[;}\s])(?:import|export)\s*(?:[\w*{}\s,$]*?\s*from\s*)?["']([^"']+)["']/g

/** Dynamic `import('x')` specifiers — collected so they can be EXCLUDED. */
const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g

/**
 * Walk the eager static-import graph from `entryPath`, returning every reachable
 * file (including the entry).
 *
 * A specifier that appears in BOTH a static and a dynamic position within the
 * same file is treated as dynamic — Bun emits the chunk once, and counting it as
 * eager would overstate the payload.
 */
export const collectEagerClosure = (entryPath: string): ReadonlySet<string> => {
  const seen = new Set<string>()

  const visit = (file: string): void => {
    if (seen.has(file)) return
    seen.add(file)

    const source = readFileSync(file, 'utf-8')
    const dynamic = new Set([...source.matchAll(DYNAMIC_IMPORT_RE)].map((m) => m[1]))

    for (const match of source.matchAll(STATIC_IMPORT_RE)) {
      const specifier = match[1]
      if (specifier === undefined) continue
      // Only relative specifiers resolve to emitted chunks; a bare specifier in
      // a browser bundle is an unbundled external and has no file to weigh.
      if (!specifier.startsWith('.')) continue
      if (dynamic.has(specifier)) continue
      visit(resolve(dirname(file), specifier))
    }
  }

  visit(entryPath)
  return seen
}

/**
 * Every chunk some reachable chunk `import()`s, transitively — the roots of the
 * lazy half of the graph, one per island Bun split out.
 *
 * Starts from `entryPath`'s eager closure, collects its dynamic-import targets,
 * then repeats from each target (a lazy island may itself defer something: three
 * do today). Discovery is purely structural — what is `import()`ed — never a
 * filename pattern; see the header for why that distinction matters.
 *
 * Exported for direct unit testing, for the same reason `collectEagerClosure`
 * is: a walk that quietly returns nothing makes every assertion built on it
 * vacuously true.
 */
export const collectLazyRoots = (entryPath: string): ReadonlySet<string> => {
  const roots = new Set<string>()
  const pending: string[] = [entryPath]
  const walked = new Set<string>()

  while (pending.length > 0) {
    const start = pending.pop()
    if (start === undefined || walked.has(start)) continue
    walked.add(start)

    for (const file of collectEagerClosure(start)) {
      const source = readFileSync(file, 'utf-8')
      for (const match of source.matchAll(DYNAMIC_IMPORT_RE)) {
        const specifier = match[1]
        // Same rule as the eager walk: only a relative specifier resolves to an
        // emitted chunk.
        if (specifier === undefined || !specifier.startsWith('.')) continue
        const target = resolve(dirname(file), specifier)
        // The entry is the UNIVERSAL payload, not an island. A chunk `import()`s
        // it back today; counting it as a root would add a permanent 0-byte row.
        if (target === entryPath) continue
        if (roots.has(target)) continue
        roots.add(target)
        pending.push(target)
      }
    }
  }

  return roots
}

// =============================================================================
// Bun's chunk graph (the `__chunks(...)` call in the entry)
// =============================================================================

/**
 * Bun's modulepreload chunk graph, as parsed out of `island-entry.js`.
 *
 * `RUNTIME_PRELOAD_BROWSER` (`vendor/bun/src/bundler/ParseTask.rs`) defines
 * `__chunks(base, ids, nodes, entry)`, and the bundler emits ONE call to it in
 * the entry chunk listing every chunk of the split build: an 8-char id per
 * chunk, then a `["./<name>-<hash>.js", <dep index>...]` node per chunk, then
 * the entry's own index. The minifier renames `__chunks`, so the call is
 * recognised by its ARGUMENT shape —
 * `<ident>(import.meta.url,[...],[...],<int>)` — never by the name.
 */
export interface ChunkGraph {
  /** Bytes of the call, from the callee identifier through its closing `)`. */
  readonly bytes: number
  /** Chunks the graph lists (`ids.length`, equal to `nodes.length`). */
  readonly chunkCount: number
  /** Each node's chunk path as emitted, e.g. `./island-entry.js`. */
  readonly chunkPaths: readonly string[]
}

export type ChunkGraphParse =
  | { readonly ok: true; readonly graph: ChunkGraph }
  | { readonly ok: false; readonly reason: string }

const CHUNK_GRAPH_CALL_RE = /[A-Za-z_$][\w$]*\(import\.meta\.url,\[/g

/**
 * Index just past the `]` closing the array whose `[` is at `open`, skipping
 * string literals so a bracket inside a quoted path cannot unbalance the scan.
 * `undefined` when the array never closes.
 */
const endOfArray = (source: string, open: number): number | undefined => {
  let depth = 0
  for (let i = open; i < source.length; i++) {
    const char = source[i]
    if (char === '"' || char === "'") {
      i++
      while (i < source.length && source[i] !== char) i += source[i] === '\\' ? 2 : 1
      continue
    }
    if (char === '[') depth++
    else if (char === ']' && --depth === 0) return i + 1
  }
  return undefined
}

const parseJsonArray = (text: string): readonly unknown[] | undefined => {
  try {
    const value: unknown = JSON.parse(text)
    return Array.isArray(value) ? value : undefined
  } catch {
    return undefined
  }
}

const isDepIndex = (dep: unknown, count: number): boolean =>
  typeof dep === 'number' && Number.isInteger(dep) && dep >= 0 && dep < count

/**
 * Locate and validate the chunk-graph call in an entry chunk's source.
 *
 * Returns a REASON rather than a graph whenever the shape is not exactly the
 * one Bun emits today — zero calls, two calls, an unterminated array, ids and
 * nodes of different lengths, a dependency index out of range. The caller turns
 * that into a hard failure: the eager budget subtracts `bytes`, so a parser that
 * silently matched the wrong span would hand the code budget free headroom.
 */
export const parseChunkGraph = (source: string): ChunkGraphParse => {
  const calls = [...source.matchAll(CHUNK_GRAPH_CALL_RE)]
  const call = calls[0]
  if (calls.length !== 1 || call === undefined) {
    return {
      ok: false,
      reason: `expected exactly one \`<fn>(import.meta.url,[ids],[nodes],<entry>)\` call, found ${calls.length}`,
    }
  }
  const start = call.index
  const idsOpen = start + call[0].length - 1
  const idsEnd = endOfArray(source, idsOpen)
  if (idsEnd === undefined || source.slice(idsEnd, idsEnd + 2) !== ',[') {
    return { ok: false, reason: 'the ids array is not followed by a nodes array' }
  }
  const nodesEnd = endOfArray(source, idsEnd + 1)
  const tail = nodesEnd === undefined ? null : /^,(\d+)\)/.exec(source.slice(nodesEnd))
  if (nodesEnd === undefined || tail === null) {
    return { ok: false, reason: 'the nodes array is not followed by `,<entry index>)`' }
  }

  const ids = parseJsonArray(source.slice(idsOpen, idsEnd))
  const nodes = parseJsonArray(source.slice(idsEnd + 1, nodesEnd))
  if (ids === undefined || nodes === undefined) {
    return { ok: false, reason: 'the ids or nodes array is not a JSON literal' }
  }
  if (ids.length === 0 || ids.length !== nodes.length) {
    return {
      ok: false,
      reason: `ids (${ids.length}) and nodes (${nodes.length}) must be equal and non-empty`,
    }
  }
  const chunkPaths = nodes.map((node) =>
    Array.isArray(node) &&
    typeof node[0] === 'string' &&
    node.slice(1).every((dep) => isDepIndex(dep, ids.length))
      ? node[0]
      : undefined
  )
  if (
    !ids.every((id) => typeof id === 'string') ||
    !isDepIndex(Number(tail[1]), ids.length) ||
    chunkPaths.some((path) => path === undefined)
  ) {
    return {
      ok: false,
      reason:
        'an id is not a string, a node is not `["<path>", <dep index>...]`, or an index is out of range',
    }
  }

  return {
    ok: true,
    graph: {
      bytes: nodesEnd + tail[0].length - start,
      chunkCount: ids.length,
      chunkPaths: chunkPaths.filter((path): path is string => path !== undefined),
    },
  }
}

/** One lazy island, measured from its own chunk. */
interface IslandClosure {
  /** The root chunk's basename, hash included — the name Bun emitted. */
  readonly name: string
  /**
   * Bytes a visitor downloads to mount this island: its transitive static
   * closure minus whatever the universal eager closure already delivered.
   */
  readonly mountBytes: number
  /** Chunks in the closure, shared ones included. */
  readonly fileCount: number
}

/**
 * Measure each lazy root's mount cost, largest first.
 *
 * `alreadyLoaded` is the universal eager closure. Subtracting it is what makes
 * the number mean "extra bytes for THIS island" rather than "bytes plus the
 * React runtime every island reports identically" — without it, ~237 KB of
 * shared floor would sit under every row and swamp the signal.
 */
export const measureIslandClosures = (
  roots: ReadonlySet<string>,
  alreadyLoaded: ReadonlySet<string>
): readonly IslandClosure[] =>
  [...roots]
    .map((root) => {
      const closure = collectEagerClosure(root)
      const mountBytes = [...closure]
        .filter((file) => !alreadyLoaded.has(file))
        .reduce((total, file) => total + statSync(file).size, 0)
      return { name: basename(root), mountBytes, fileCount: closure.size }
    })
    .sort((a, b) => b.mountBytes - a.mountBytes)

/**
 * The key an island's chunk name maps to in {@link ISLAND_MOUNT_CEILINGS}: the
 * basename with Bun's content hash and the extension removed.
 *
 * Exported for direct unit testing — a key derivation that stops stripping the
 * hash makes every lookup miss, and the check would then report the whole corpus
 * as "no ceiling" rather than measuring anything.
 */
export const islandCeilingKey = (chunkName: string): string =>
  chunkName.replace(/-[a-z0-9]{8}\.js$/, '').replace(/\.js$/, '')

/**
 * Compare measured mount costs against {@link ISLAND_MOUNT_CEILINGS}.
 *
 * Islands are grouped by {@link islandCeilingKey} because the key is not unique
 * (see the table's own comment), and each group's measurements are compared
 * elementwise against its ceilings, both sorted descending. A count mismatch in
 * either direction is reported: an island with no ceiling is unbudgeted, and a
 * ceiling with no island would silently slide onto a different member.
 *
 * Exported so the unit tests can drive it with fixture numbers rather than a
 * real build.
 */
export const compareIslandBudgets = (
  islands: readonly IslandClosure[],
  ceilings: Readonly<Record<string, readonly number[]>> = ISLAND_MOUNT_CEILINGS
): readonly string[] => {
  const grouped = new Map<string, IslandClosure[]>()
  for (const island of islands) {
    const key = islandCeilingKey(island.name)
    const bucket = grouped.get(key)
    if (bucket === undefined) grouped.set(key, [island])
    else bucket.push(island)
  }

  const messages: string[] = []

  for (const [key, members] of grouped) {
    const budgeted = [...members].sort((a, b) => b.mountBytes - a.mountBytes)
    const allowed = [...(ceilings[key] ?? [])].sort((a, b) => b - a)

    if (allowed.length === 0) {
      messages.push(
        `NO CEILING for lazy island \`${key}\` (${budgeted
          .map((m) => kb(m.mountBytes))
          .join(', ')}). Add it to ISLAND_MOUNT_CEILINGS in ` +
          `scripts/lib/drift/island-mount-ceilings.ts — an island with no ceiling is unbudgeted.`
      )
      continue
    }

    for (const [index, island] of budgeted.entries()) {
      const ceiling = allowed[index]
      if (ceiling === undefined) {
        messages.push(
          `NO CEILING for a ${index + 1}${index === 1 ? 'nd' : index === 2 ? 'rd' : 'th'} ` +
            `\`${key}\` chunk (${kb(island.mountBytes)}). The group grew; add a ceiling for it.`
        )
        continue
      }
      if (island.mountBytes > ceiling) {
        messages.push(
          `PER-ISLAND BUDGET EXCEEDED by ${island.mountBytes - ceiling} B — ${island.name} ` +
            `costs ${island.mountBytes} B to mount across ${island.fileCount} chunk(s), ` +
            `ceiling ${ceiling} B. ${raiseAllowance(island.mountBytes, ceiling)}`
        )
      }
    }

    if (allowed.length > budgeted.length) {
      messages.push(
        `STALE CEILING(S) for \`${key}\`: ${allowed.length} listed, ${budgeted.length} island(s) ` +
          `built. Delete the extra entr(ies) from ISLAND_MOUNT_CEILINGS — a leftover ceiling ` +
          `slides onto a different member and covers the wrong one.`
      )
    }
  }

  for (const key of Object.keys(ceilings)) {
    if (grouped.has(key)) continue
    messages.push(
      `STALE CEILING for \`${key}\`: no such lazy island is built any more. Delete its entry ` +
        `from ISLAND_MOUNT_CEILINGS in scripts/lib/drift/island-mount-ceilings.ts.`
    )
  }

  return messages
}

// =============================================================================
// --table (re-derivation aid)
// =============================================================================

/**
 * The formula every row of {@link ISLAND_MOUNT_CEILINGS} is derived from:
 * `max(measured × 1.15, measured + 8 KB)`, rounded UP to the nearest KB.
 *
 * Exported so the `--table` output and the unit tests compute the ceiling the
 * same way the table's own comment describes. A second hand-rolled copy of this
 * arithmetic is how a "formula" becomes a suggestion.
 */
export const derivedCeiling = (measured: number): number =>
  Math.ceil(Math.max(measured * 1.15, measured + 8 * 1024) / 1000) * 1000

/** One row of the `--table` report. */
export interface BudgetTableRow {
  /** {@link ISLAND_MOUNT_CEILINGS} key — the chunk name with its hash stripped. */
  readonly key: string
  /** Index within a collision group (0 for the common one-island-per-key case). */
  readonly groupIndex: number
  /** Measured mount cost in bytes, on THIS build. */
  readonly measured: number
  /** The ceiling currently in the table, or `undefined` when the row is unbudgeted. */
  readonly ceiling: number | undefined
  /** `ceiling / measured - 1`, as a percentage. `undefined` when unbudgeted. */
  readonly headroomPct: number | undefined
  /** What the ceiling WOULD be if re-derived from `measured` right now. */
  readonly derived: number
}

/**
 * Pair every measured island with the ceiling it is actually compared against.
 *
 * The grouping and the elementwise descending pairing mirror
 * {@link compareIslandBudgets} exactly — deliberately, because a table that
 * pairs rows differently from the assertion would show headroom for a ceiling
 * the check never applies to that island, which is worse than no table.
 *
 * Row order is measured-descending with the ceiling key as tiebreak, so the
 * output is stable across builds and diffable between runtimes.
 *
 * Exported for unit testing: a table built from fixture numbers proves the
 * pairing without paying for a real build.
 */
export const buildBudgetTable = (
  islands: readonly IslandClosure[],
  ceilings: Readonly<Record<string, readonly number[]>> = ISLAND_MOUNT_CEILINGS
): readonly BudgetTableRow[] => {
  const grouped = new Map<string, IslandClosure[]>()
  for (const island of islands) {
    const key = islandCeilingKey(island.name)
    const bucket = grouped.get(key)
    if (bucket === undefined) grouped.set(key, [island])
    else bucket.push(island)
  }

  const rows: BudgetTableRow[] = []
  for (const [key, members] of grouped) {
    const budgeted = [...members].sort((a, b) => b.mountBytes - a.mountBytes)
    const allowed = [...(ceilings[key] ?? [])].sort((a, b) => b - a)

    for (const [groupIndex, island] of budgeted.entries()) {
      const ceiling = allowed[groupIndex]
      rows.push({
        key,
        groupIndex,
        measured: island.mountBytes,
        ceiling,
        headroomPct: ceiling === undefined ? undefined : (ceiling / island.mountBytes - 1) * 100,
        derived: derivedCeiling(island.mountBytes),
      })
    }
  }

  return rows.sort((a, b) => b.measured - a.measured || a.key.localeCompare(b.key))
}

/**
 * Render {@link buildBudgetTable} as fixed-width text.
 *
 * `OVER` flags a row above its ceiling (the assertion would fail); `LOOSE` flags
 * a ceiling sitting higher than the formula would put it — the failure mode this
 * mode exists for, because a ceiling that is too high never fails and therefore
 * stops guarding without ever saying so.
 */
export const formatBudgetTable = (rows: readonly BudgetTableRow[]): string => {
  const keyWidth = Math.max(20, ...rows.map((r) => r.key.length + (r.groupIndex > 0 ? 4 : 0)))
  const header =
    `  ${'island'.padEnd(keyWidth)}  ${'measured'.padStart(10)}  ${'ceiling'.padStart(10)}  ` +
    `${'headroom'.padStart(9)}  ${'re-derived'.padStart(10)}  note`

  const lines = rows.map((row) => {
    const label = row.groupIndex > 0 ? `${row.key} [${row.groupIndex}]` : row.key
    const ceiling = row.ceiling === undefined ? '—' : row.ceiling.toLocaleString('en-US')
    const headroom = row.headroomPct === undefined ? '—' : `${row.headroomPct.toFixed(1)}%`
    const note =
      row.ceiling === undefined
        ? 'UNBUDGETED'
        : row.measured > row.ceiling
          ? 'OVER'
          : row.ceiling > row.derived
            ? `LOOSE (formula: ${row.derived.toLocaleString('en-US')})`
            : ''
    return (
      `  ${label.padEnd(keyWidth)}  ${row.measured.toLocaleString('en-US').padStart(10)}  ` +
      `${ceiling.padStart(10)}  ${headroom.padStart(9)}  ` +
      `${row.derived.toLocaleString('en-US').padStart(10)}  ${note}`.trimEnd()
    )
  })

  return [header, ...lines].join('\n')
}

// =============================================================================
// Findings
// =============================================================================

interface Finding {
  readonly kind:
    | 'budget'
    | 'chunk-count'
    | 'chunk-graph'
    | 'lazy-only-library'
    | 'per-island-budget'
    | 'lazy-runtime'
  readonly message: string
}

/** Human-readable KB, one decimal. */
const kb = (bytes: number): string => `${(bytes / 1024).toFixed(1)} KB`

/** What one run measured of the eager closure, split into code and Bun's graph. */
export interface EagerMeasure {
  /** Eager closure bytes minus the chunk graph — what {@link BUDGET_BYTES} bounds. */
  readonly codeBytes: number
  /** Bytes of Bun's `__chunks(...)` call in the entry. */
  readonly graphBytes: number
  /** Chunks the graph lists. */
  readonly graphChunks: number
  /** Files in the eager closure. */
  readonly fileCount: number
}

const describeEager = (m: EagerMeasure): string =>
  `${kb(m.codeBytes)} of code across ${m.fileCount} chunk(s), plus Bun's chunk graph ` +
  `${kb(m.graphBytes)} for ${m.graphChunks} chunk(s)`

export const formatPayloadReport = (
  findings: readonly Finding[],
  measure: EagerMeasure,
  islandCount = 0
): string => {
  if (findings.length === 0) {
    return (
      `Island Payload Budget — eager closure ${describeEager(measure)}; code under the ` +
      `${kb(BUDGET_BYTES)} ceiling, graph under ${GRAPH_BYTES_PER_CHUNK} B/chunk; ` +
      `${islandCount} lazy island(s) each under their own mount-cost ceiling and chunk count.`
    )
  }

  const eagerRegressed = findings.some(
    (f) => f.kind !== 'per-island-budget' && f.kind !== 'chunk-count'
  )

  const lines: string[] = [
    eagerRegressed
      ? 'Island Payload Budget — the eager island payload regressed.'
      : 'Island Payload Budget — a lazy island got too expensive to mount.',
    '',
    `  Eager static-import closure: ${describeEager(measure)}.`,
    '',
  ]

  for (const finding of findings) {
    lines.push(`  ${finding.message}`)
  }

  if (findings.some((f) => f.kind === 'chunk-graph')) {
    lines.push(
      '',
      "  The chunk graph is Bun's modulepreload table in island-entry.js: every chunk of",
      '  the split build costs an id and a node there, whatever it contains. A per-chunk',
      '  mean above the bound means the NODES got fatter (more dependency edges per',
      '  chunk, or longer chunk names) — not that code went eager.'
    )
  }

  if (findings.some((f) => f.kind === 'budget' || f.kind === 'lazy-only-library')) {
    lines.push(
      '',
      '  The eager closure is what EVERY visitor downloads before any island decides',
      '  it needs anything. Heavy components belong behind a dynamic import.',
      '',
      '  Most likely cause: a plain value import replaced a lazy boundary, e.g.',
      '',
      "      import { HeavyField } from '../heavy-field'          // EAGER — pulls it in",
      '',
      '  should be a deferred load plus a type-only import from the props module:',
      '',
      "      import type { HeavyFieldProps } from '../heavy-field/props'",
      "      const loadHeavyField = () => import('../heavy-field').then((m) => m.HeavyField)",
      '',
      '  See src/presentation/islands/parts/crud-form/rich-text-field-boundary.tsx',
      '  for the established pattern (useDeferredComponent + props.ts).'
    )
  } else if (!eagerRegressed) {
    lines.push(
      '',
      '  A per-island figure is what a visitor downloads to mount THAT island, on top',
      '  of the eager closure they already have. It moves when the island reaches new',
      '  code — most often a shared module that drags a whole library in behind it.',
      '',
      '  Most likely cause: an import whose module namespace-imports a large package',
      '  and reads it by a computed key, which no bundler can tree-shake. That is the',
      '  668 KB Lucide case in the header, verbatim.',
      '',
      '  Find it by diffing the closure against the previous build:',
      '      bun run scripts/drift/check-island-payload-budget.ts'
    )
  }

  lines.push(
    '',
    '  Inspect the closures yourself with:',
    '      bun run scripts/drift/check-island-payload-budget.ts',
    '',
    `  If the growth is legitimate, raise ${eagerRegressed ? 'BUDGET_BYTES (code) or GRAPH_BYTES_PER_CHUNK (graph)' : "this island's row in ISLAND_MOUNT_CEILINGS"} in`,
    `  ${eagerRegressed ? 'scripts/drift/check-island-payload-budget.ts' : 'scripts/lib/drift/island-mount-ceilings.ts'} in the same commit, with a reason.`
  )

  return lines.join('\n')
}

/**
 * Throw if ANY marker of a {@link LAZY_ONLY_LIBRARIES} entry matches nothing in the whole build
 * (per marker, so a dead one beside a live one fails too) — see SENTINEL 2 at the call site for
 * why that is a failure and not a pass. Remedy: the library genuinely left the bundle (delete its
 * entry), or that marker no longer survives minification (replace it).
 */
const assertMarkersAreLive = (chunkDir: string): void => {
  const sources = readJsChunks(chunkDir).map((chunk) => chunk.source)

  const dead = LAZY_ONLY_LIBRARIES.flatMap(({ name, markers }) =>
    markers.filter((m) => !sources.some((s) => s.includes(m))).map((m) => `${name} [${m}]`)
  )

  if (dead.length > 0) {
    throw new Error(
      `lazy-only library marker(s) match nothing in the built island bundle: ` +
        `${dead.join('; ')}. A dead marker can never fire, so it guards nothing. ` +
        `Either the library left the ` +
        `bundle (remove its entry from LAZY_ONLY_LIBRARIES in ` +
        `scripts/lib/drift/lazy-only-libraries.ts) or its marker no longer survives ` +
        `minification (replace the marker with one that does).`
    )
  }
}

// =============================================================================
// Runner
// =============================================================================

export const runIslandPayloadBudget = async (
  options: { readonly table?: boolean; readonly freezeChunkCounts?: boolean } = {}
): Promise<DriftOutcome> => {
  const outDir = mkdtempSync(join(tmpdir(), 'sovrium-island-budget-'))

  try {
    // Build the REAL artifact with the REAL builder — see header.
    await buildRuntimeAssets(outDir, SRC_DIR)

    const chunkDir = join(outDir, 'island-chunks')
    const entryPath = join(chunkDir, 'island-entry.js')
    const closure = collectEagerClosure(entryPath)

    let totalBytes = 0
    for (const file of closure) totalBytes += statSync(file).size

    // SENTINEL 0: Bun's chunk graph must be found, whole, in the entry. The
    // code budget below subtracts its bytes, so a missed or mis-sized graph
    // would silently move the ceiling — fail on any shape change instead.
    const parsed = parseChunkGraph(readFileSync(entryPath, 'utf-8'))
    if (!parsed.ok) {
      throw new Error(
        `Bun's modulepreload chunk graph (\`__chunks(base, ids, nodes, entry)\`, minified) was ` +
          `not found intact in island-entry.js: ${parsed.reason}. Bun's output shape changed — ` +
          `re-read RUNTIME_PRELOAD_BROWSER in vendor/bun/src/bundler/ParseTask.rs and update ` +
          `parseChunkGraph in scripts/drift/check-island-payload-budget.ts. The code budget is ` +
          `vacuous until it is fixed.`
      )
    }
    const { graph } = parsed
    const missing = graph.chunkPaths.filter((path) => !existsSync(resolve(chunkDir, path)))
    if (missing.length > 0 || !graph.chunkPaths.includes('./island-entry.js')) {
      throw new Error(
        `the parsed chunk graph names ${missing.length} chunk(s) that were not built ` +
          `(${missing.slice(0, 3).join(', ')}) or omits island-entry.js — the span parseChunkGraph ` +
          `matched is not Bun's graph.`
      )
    }
    const codeBytes = totalBytes - graph.bytes
    const graphCeiling = graph.chunkCount * GRAPH_BYTES_PER_CHUNK

    // SENTINEL: a collapsed walk makes every assertion below vacuously true.
    if (totalBytes < SENTINEL_MIN_BYTES) {
      throw new Error(
        `eager closure measured only ${kb(totalBytes)} across ${closure.size} file(s), below the ` +
          `${kb(SENTINEL_MIN_BYTES)} sentinel. The closure MUST contain the React runtime, so the ` +
          `walk has broken (chunk naming, entry path, or STATIC_IMPORT_RE in ` +
          `scripts/drift/check-island-payload-budget.ts). Every assertion in this check is vacuous ` +
          `until it is fixed.`
      )
    }

    // SENTINEL 2: every lazy-only library must be findable SOMEWHERE in the
    // build (eager or lazy). A library whose markers match nothing is not being
    // guarded — it is an assertion that cannot fail, which reads as protection
    // and gives none. This
    // stops the list from silently rotting into decoration.
    assertMarkersAreLive(chunkDir)

    // SENTINEL 3: the lazy half of the graph must be found. A dynamic-import
    // scan that stops matching returns zero roots, and assertion (3) then passes
    // forever while measuring nothing — the exact failure mode the eager
    // sentinel exists to prevent, one boundary further out. This floors the
    // measurement WALK, never a finding count: fixing an over-budget island does
    // not remove islands.
    const lazyRoots = collectLazyRoots(entryPath)
    if (lazyRoots.size < SENTINEL_MIN_LAZY_ROOTS) {
      throw new Error(
        `found only ${lazyRoots.size} lazy island root(s), below the ${SENTINEL_MIN_LAZY_ROOTS} ` +
          `sentinel. Every island in src/presentation/islands/island-registry.ts is registered ` +
          `behind an import(), so the graph MUST have dozens — the dynamic-import scan has broken ` +
          `(DYNAMIC_IMPORT_RE in scripts/drift/check-island-payload-budget.ts, or Bun's emitted call ` +
          `shape). The per-island assertion is vacuous until it is fixed.`
      )
    }

    const islands = measureIslandClosures(lazyRoots, closure)
    const chunkCounts = groupChunkCounts(islands, islandCeilingKey)
    const countBaseline = readChunkCountBaseline()
    if (options.freezeChunkCounts === true) {
      console.log(freezeChunkCounts(chunkCounts, countBaseline))
    }
    const countVerdict = compareChunkCounts(
      chunkCounts,
      options.freezeChunkCounts === true ? chunkCounts : countBaseline.counts
    )

    const findings: Finding[] = []

    if (codeBytes > BUDGET_BYTES) {
      findings.push({
        kind: 'budget',
        message:
          `BUDGET EXCEEDED by ${kb(codeBytes - BUDGET_BYTES)} ` +
          `(${codeBytes - BUDGET_BYTES} B) — ${kb(codeBytes)} of eager code ` +
          `(${codeBytes} B, chunk graph excluded), ceiling ${kb(BUDGET_BYTES)} (${BUDGET_BYTES} B).`,
      })
    }

    if (graph.bytes > graphCeiling) {
      findings.push({
        kind: 'chunk-graph',
        message:
          `CHUNK GRAPH OVER BOUND — ${graph.bytes} B for ${graph.chunkCount} chunk(s) ` +
          `(${(graph.bytes / graph.chunkCount).toFixed(1)} B/chunk), bound ` +
          `${GRAPH_BYTES_PER_CHUNK} B/chunk (${graphCeiling} B).`,
      })
    }

    // Largest eager chunks, so a budget failure names its own cause.
    const ranked = [...closure]
      .map((file) => ({ name: basename(file), size: statSync(file).size }))
      .sort((a, b) => b.size - a.size)

    for (const library of LAZY_ONLY_LIBRARIES) {
      const offenders = ranked.filter((chunk) => {
        const source = readFileSync(join(chunkDir, chunk.name), 'utf-8')
        return library.markers.some((marker) => source.includes(marker))
      })
      if (offenders.length > 0) {
        findings.push({
          kind: 'lazy-only-library',
          message: `${library.name} is in the EAGER closure (${offenders
            .map((o) => `${o.name} @ ${kb(o.size)}`)
            .join(', ')}). It must stay behind a dynamic import.`,
        })
      }
    }

    const eagerFindingCount = findings.length
    for (const message of countVerdict.failures) findings.push({ kind: 'chunk-count', message })

    for (const message of compareIslandBudgets(islands)) {
      findings.push({ kind: 'per-island-budget', message })
    }
    // 5. LAZY RUNTIME (`write-runtime-laziness.ts`, `query-free-islands.ts`): import() only.
    const writeRuntime = [
      ...checkWriteRuntimeBuild({
        eager: closure,
        lazyRoots,
        closureOf: collectEagerClosure,
        keyOf: islandCeilingKey,
      }),
      ...checkWriteRuntimeImporters(REPO_ROOT),
      ...checkQueryFreeIslands(chunkDir, lazyRoots, collectEagerClosure),
    ]
    for (const message of writeRuntime) findings.push({ kind: 'lazy-runtime', message })

    if (findings.length > eagerFindingCount) {
      const heaviest = islands
        .slice(0, 5)
        .map((i) => `      ${kb(i.mountBytes).padStart(9)}  ${i.name}`)
        .join('\n')
      findings.push({
        kind: 'per-island-budget',
        message: `Most expensive islands to mount:\n${heaviest}`,
      })
    }

    if (eagerFindingCount > 0) {
      const top = ranked
        .slice(0, 5)
        .map((c) => `      ${kb(c.size).padStart(9)}  ${c.name}`)
        .join('\n')
      findings.push({ kind: 'budget', message: `Largest eager chunks:\n${top}` })
    }

    scopeNote(
      'island-payload-budget',
      `  Island Payload Budget scope — eager closure ${kb(totalBytes)} across ${closure.size} ` +
        `chunk(s) of ${listDirSync({ root: chunkDir, extensions: ['.js'] }).length} built = ` +
        `${codeBytes} B code (ceiling ${BUDGET_BYTES} B) + ${graph.bytes} B chunk graph for ` +
        `${graph.chunkCount} chunk(s), ${(graph.bytes / graph.chunkCount).toFixed(1)} B/chunk ` +
        `(bound ${GRAPH_BYTES_PER_CHUNK}); lazy-only libraries checked: ` +
        `${LAZY_ONLY_LIBRARIES.map((l) => l.name).join(', ')}; ` +
        `${islands.length} lazy island(s) budgeted individually, heaviest ` +
        `${islands[0]?.name ?? 'n/a'} at ${kb(islands[0]?.mountBytes ?? 0)}; chunk counts ` +
        `frozen for ${Object.keys(countBaseline.counts).length} key(s), max ` +
        `${Math.max(...islands.map((i) => i.fileCount))}, below frozen (bank with ` +
        `--freeze-chunk-counts): ${countVerdict.drops.join(', ') || 'none'}; write runtime lazy: ` +
        `${writeRuntime.length === 0 ? 'yes' : 'NO'}; ` +
        `not covered: ${SCOPE_NOTES.join('; ')}.`
    )

    // Printed AFTER the assertions have been computed, never instead of them:
    // `--table` is a reporting mode, not a bypass. The findings below are
    // returned unchanged whether or not the table was asked for.
    if (options.table === true) {
      console.log(
        `\n  Per-island mount cost — measured by this run, on Bun ${Bun.version}.\n` +
          `  Ceilings are max(measured x 1.15, measured + 8 KB) rounded up to the nearest KB.\n` +
          `  LOOSE = the ceiling sits above that formula and has stopped guarding.\n`
      )
      console.log(formatBudgetTable(buildBudgetTable(islands)))
      console.log('')
    }

    return {
      ok: findings.length === 0,
      report: formatPayloadReport(
        findings,
        {
          codeBytes,
          graphBytes: graph.bytes,
          graphChunks: graph.chunkCount,
          fileCount: closure.size,
        },
        islands.length
      ),
    }
  } finally {
    rmSync(outDir, { recursive: true, force: true })
  }
}

// =============================================================================
// CLI
// =============================================================================

const main = async (): Promise<void> => {
  const outcome = await runIslandPayloadBudget({
    table: Bun.argv.includes('--table'),
    freezeChunkCounts: Bun.argv.includes('--freeze-chunk-counts'),
  })
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-island-payload-budget failed: ${message}`)
    process.exit(2)
  })
}
