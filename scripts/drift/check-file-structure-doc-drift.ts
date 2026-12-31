#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * File Structure Doc Drift — the map matches the territory, byte for byte.
 *
 * ## What it holds
 *
 * Two generated blocks:
 *
 *   - the directory tree in
 *     `docs/architecture/layer-based-architecture/13-file-structure.md`
 *   - the "File shapes" suffix table in `docs/architecture/layout.md`
 *
 * Both are rendered by `scripts/build/generate-file-structure-doc.ts` from the
 * directories that hold files and from `DIRECTORY_POLICY` in
 * `eslint/layout-policy.ts`. This gate re-renders them and compares the result
 * with what is committed.
 *
 * ## Why a gate rather than a convention
 *
 * Nothing else reports a stale directory tree: it is not a type error, not a
 * broken link, and not a lint finding — it is prose that still parses.
 * `Docs Link Drift` sees only the markdown LINKS in a document, and a directory
 * listing contains none.
 *
 * A block labelled generated and edited by hand is worse than an honest hand
 * table, because the label tells the next reader not to check it.
 *
 * ## The instrument, and why it fails loudly
 *
 * Three floors and six canaries throw rather than returning a verdict. A
 * `DriftOutcome` can say "I looked and found drift"; it must never be able to
 * say "I could not look". The floors are on the CORPUS — directories walked,
 * policy rows read, targets rendered — never on findings, because a finding
 * count legitimately reaches zero and stays there, which is the whole point.
 *
 * Invoked by:
 *   - `bun run scripts/drift/check-file-structure-doc-drift.ts`
 *   - `bun run quality` -> `check-drift.ts` (skip with `--skip-file-structure-doc`)
 *
 * Exit codes: 0 in sync, 1 a block is stale or a target is unreadable.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { DIRECTORY_POLICY } from '../../eslint/layout-policy'
import {
  BlockError,
  FIX_COMMAND,
  RENDERED_ROOTS,
  collectDirectories,
  purposeFor,
  renderSuffixTable,
  renderTree,
  renderTargets,
  spliceBlock,
} from '../build/generate-file-structure-doc'
import { CanaryFailure, canaryCensus, runCanaries } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT } from '../lib/drift/walk'
import type { Canary } from '../lib/drift/canaries'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-file-structure-doc-drift'
const TAG = 'file-structure-doc'

/**
 * Floors on the CORPUS.
 *
 * The floors sit far below the directories of `src/` and `scripts/` and the
 * policy rows — they are asking "did the walk happen at all", not "has the tree
 * shrunk". A change that legitimately deletes a hundred directories must not go
 * red here; a walk that resolved the wrong root and returned four must.
 */
const MIN_DIRECTORIES = 200
const MIN_POLICY_ROWS = 20
const MIN_TARGETS = 2

// =============================================================================
// Pure detection
// =============================================================================

/** One target whose committed text differs from the rendering. */
export interface StaleBlock {
  readonly path: string
  readonly block: string
  /** First differing line, 1-based, for a report a human can act on. */
  readonly firstDifferingLine: number
  readonly committedLines: number
  readonly renderedLines: number
}

/** The 1-based index of the first line that differs, or 0 when they are equal. */
export const firstDifference = (committed: string, rendered: string): number => {
  if (committed === rendered) return 0
  const left = committed.split('\n')
  const right = rendered.split('\n')
  const shared = Math.min(left.length, right.length)
  for (let index = 0; index < shared; index += 1) {
    if (left[index] !== right[index]) return index + 1
  }
  return shared + 1
}

/** Compare one committed document against the text it should hold. PURE. */
export const detectStaleBlock = (
  path: string,
  block: string,
  committed: string,
  rendered: string
): readonly StaleBlock[] =>
  committed === rendered
    ? []
    : [
        {
          path,
          block,
          firstDifferingLine: firstDifference(committed, rendered),
          committedLines: committed.split('\n').length,
          renderedLines: rendered.split('\n').length,
        },
      ]

/** The verdict, rendered. Never opens with a mark; the printer supplies the word. */
export const formatFileStructureReport = (stale: readonly StaleBlock[]): string => {
  if (stale.length === 0) {
    return `File structure doc in sync — ${MIN_TARGETS} generated block(s) byte-equal to the tree.`
  }
  const rows = stale.map(
    (item) =>
      `  ${item.path} (block '${item.block}') — first differs at line ${item.firstDifferingLine}; ` +
      `committed ${item.committedLines} line(s), rendered ${item.renderedLines}`
  )
  return [
    `${stale.length} generated block(s) no longer match the tree they describe.`,
    ...rows,
    '',
    'The block is GENERATED — do not hand-edit it. Regenerate and commit:',
    `  ${FIX_COMMAND}`,
    '',
    'If the diff is larger than the change you made, that is the point: the block had already',
    'drifted, and your change is only what made it visible.',
  ].join('\n')
}

// =============================================================================
// Canaries
// =============================================================================

/** A synthetic corpus and policy, so the probes never depend on the real tree. */
const PROBE_DIRS: readonly string[] = ['src', 'src/domain', 'src/domain/errors']

interface Probe {
  readonly committed: string
  readonly rendered: string
}

const CANARIES: readonly Canary<Probe>[] = [
  {
    name: 'identical text',
    input: { committed: 'a\nb', rendered: 'a\nb' },
    expect: 'silent',
    why: 'byte equality no longer reads as in sync, so this gate would fail every green run.',
  },
  {
    name: 'one changed line',
    input: { committed: 'a\nb', rendered: 'a\nc' },
    expect: 'flag',
    why: 'a changed line is invisible, which is exactly the drift the gate exists to catch.',
  },
  {
    name: 'one added directory',
    input: { committed: 'a\nb', rendered: 'a\nb\nc' },
    expect: 'flag',
    why: 'a directory added to the tree does not register, so a new directory is never documented.',
  },
  {
    name: 'one removed directory',
    input: { committed: 'a\nb\nc', rendered: 'a\nb' },
    expect: 'flag',
    why: 'a deleted directory stays in the document forever — the exact defect that stood for 18 months.',
  },
  {
    name: 'trailing whitespace only',
    input: { committed: 'a\nb ', rendered: 'a\nb' },
    expect: 'flag',
    why: 'the comparison is not byte-exact, so a hand edit that only reformats survives the gate.',
  },
  {
    name: 'trailing newline only',
    input: { committed: 'a\nb\n', rendered: 'a\nb' },
    expect: 'flag',
    why: 'the comparison ignores the final newline, so a rewrite that changes it is undetectable.',
  },
]

/**
 * Two probes on the RENDERERS themselves, which the text canaries cannot reach.
 *
 * They answer a different question: the six above prove the comparison
 * discriminates, these prove the thing being compared is not empty. A renderer
 * that silently produced an empty tree would pass every canary above and every
 * floor, because the committed document would be regenerated to match it.
 *
 * @throws {CanaryFailure}
 */
const assertRenderersProduce = (): void => {
  const tree = renderTree(PROBE_DIRS, DIRECTORY_POLICY)
  if (!tree.includes('errors/')) {
    throw new CanaryFailure(
      `${CHECK} canary FAILED (tree renderer): a three-directory corpus rendered without ` +
        'its leaf. The renderer is producing a tree that is not the corpus, so the committed ' +
        'document would be regenerated to match a fiction.'
    )
  }
  const table = renderSuffixTable(DIRECTORY_POLICY)
  if (!table.includes('| Directory | Accepts | Ceiling |')) {
    throw new CanaryFailure(
      `${CHECK} canary FAILED (suffix renderer): the table header is missing, so the layout ` +
        'document block would be regenerated into something that is not a table.'
    )
  }
  if (purposeFor('src/domain/errors', DIRECTORY_POLICY) === undefined) {
    throw new CanaryFailure(
      `${CHECK} canary FAILED (purpose lookup): src/domain/errors matches no policy row. The ` +
        'glob matcher has stopped agreeing with DIRECTORY_POLICY, so every purpose comment ' +
        'would silently vanish from the tree.'
    )
  }
}

// =============================================================================
// I/O shell
// =============================================================================

/**
 * Re-render both targets and compare.
 *
 * A malformed or missing marker block is a FAILED verdict rather than a throw:
 * unlike a broken instrument, it is a real, actionable finding about the
 * document — somebody edited the markers out — and the report names the fix.
 */
export const runFileStructureDocDrift = (): DriftOutcome => {
  runCanaries(
    CHECK,
    CANARIES,
    (probe) => detectStaleBlock('p', 'b', probe.committed, probe.rendered).length > 0
  )
  assertRenderersProduce()

  const directories = collectDirectories()
  assertFloors([
    {
      check: CHECK,
      name: `directory(ies) under ${RENDERED_ROOTS.join('/ and ')}/`,
      actual: directories.length,
      min: MIN_DIRECTORIES,
      why: 'A reading this low means the walk resolved the wrong root, not that the trees shrank.',
    },
    {
      check: CHECK,
      name: 'DIRECTORY_POLICY row(s)',
      actual: DIRECTORY_POLICY.length,
      min: MIN_POLICY_ROWS,
      why: 'The suffix table is rendered from this list; an empty one renders an empty table that byte-matches nothing meaningful.',
    },
  ])

  let stale: readonly StaleBlock[]
  try {
    const targets = renderTargets()
    assertFloors([
      {
        check: CHECK,
        name: 'render target(s)',
        actual: targets.length,
        min: MIN_TARGETS,
        why: 'A target dropped from the list is a document this gate stops watching, silently.',
      },
    ])
    stale = targets.flatMap((target) => {
      const committed = readFileSync(join(REPO_ROOT, target.path), 'utf8')
      return detectStaleBlock(
        target.path,
        target.block,
        committed,
        spliceBlock(committed, target.block, target.body)
      )
    })
  } catch (error) {
    if (!(error instanceof BlockError)) throw error
    return {
      ok: false,
      report: `${error.message}\n\n  Then regenerate: ${FIX_COMMAND}`,
    }
  }

  censusLine(TAG, [
    `compared ${MIN_TARGETS} generated block(s) over ${directories.length} directory(ies) and ` +
      `${DIRECTORY_POLICY.length} policy row(s)`,
    `${canaryCensus(CANARIES)} plus 3 renderer probe(s)`,
    'not covered: whether the PROSE around each block is still true, and whether a directory ' +
      'is in the right place at all (Layout Drift owns that)',
  ])

  return { ok: stale.length === 0, report: formatFileStructureReport(stale) }
}

const main = (): number => {
  const outcome = runFileStructureDocDrift()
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
