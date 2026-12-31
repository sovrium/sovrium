#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Canonical JSON Single Definition — `src/` defines `canonicalJson` once, in
 * `src/domain/kernel/format/canonical-json.ts`.
 *
 * ## Why this check exists
 *
 * Signature evidence hashes the output of `canonicalJson`, the boot ledger
 * compares it, seed replay keys on it. Several definitions would agree byte
 * for byte only by accident, and a fix to one (key order, `undefined`, a
 * non-finite number) would silently change what the others hash.
 * `Kernel Duplicate Names` sees the two kernel copies but not a private one
 * outside the kernel; this check sees every one.
 *
 * ## The contract
 *
 * A DEFINITION is, on the AST of a non-test `.ts`/`.tsx` under `src/`, a
 * variable declarator or a function declaration whose name is
 * `canonicalJson`, at any depth, exported or not. An import, a re-export and
 * an alias (`import { canonicalJson as c }`) define nothing.
 *
 * 1. The home `src/domain/kernel/format/canonical-json.ts` defines it exactly
 *    once.
 * 2. Every other definition is a row of
 *    `scripts/baselines/canonical-json-definitions.json`, which freezes the
 *    known copies. A new copy fails; a row whose file no longer defines it is
 *    stale and fails until `--update-baseline` prunes it (it only removes
 *    rows).
 *
 * ENFORCING against a drain-only baseline. **Fix**: import `canonicalJson`
 * from `@/domain/kernel/format/canonical-json`; if the home's output is wrong
 * for a caller, fix it there, after proving byte-equivalence for the hashing
 * callers. Skip flag: `--skip-canonical-json-definition`. `--list` prints
 * every definition.
 *
 * Not covered: the same logic under another name (a private
 * `stableStringify`), which review and `Kernel Duplicate Names` catch only
 * inside the kernel.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { BASELINE_UPDATE_FLAG, baselineUpdateRequested, writeBaseline } from '../lib/drift/baseline'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT, walkSync } from '../lib/drift/walk'
import { toPosixPath } from '../lib/posix-path'
import { parseModule } from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'

const TAG = 'Canonical JSON Single Definition'
const CHECK = 'check-canonical-json-definition'

export const NAME = 'canonicalJson'
export const HOME = 'src/domain/kernel/format/canonical-json.ts'
export const BASELINE_PATH = 'scripts/baselines/canonical-json-definitions.json'

export interface SourceFile {
  readonly path: string
  readonly text: string
}

/** One frozen copy outside the home. */
export interface CopyRow {
  readonly path: string
}

/** How many times a module defines `canonicalJson` (any depth, exported or not). */
export const countDefinitions = (source: SourceFile): number => {
  if (!source.text.includes(NAME)) return 0
  const visit = (node: ts.Node): number => {
    const here =
      (ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node)) &&
      node.name !== undefined &&
      ts.isIdentifier(node.name) &&
      node.name.text === NAME
        ? 1
        : 0
    let below = 0
    ts.forEachChild(node, (child) => {
      below += visit(child)
    })
    return here + below
  }
  return visit(parseModule(source.path, source.text))
}

/** Every file defining `canonicalJson`, with its count, sorted by path. */
export const findDefinitions = (sources: readonly SourceFile[]): ReadonlyMap<string, number> =>
  new Map(
    sources
      .map((source) => [source.path, countDefinitions(source)] as const)
      .filter(([, count]) => count > 0)
      .sort(([a], [b]) => a.localeCompare(b))
  )

/** Pure verdict over the measured definitions and the baseline. */
export const evaluateDefinitions = (
  definitions: ReadonlyMap<string, number>,
  baseline: readonly CopyRow[]
): DriftOutcome => {
  const frozen = new Set(baseline.map((row) => row.path))
  const failures: string[] = []
  const atHome = definitions.get(HOME) ?? 0
  if (atHome !== 1) {
    failures.push(
      `${HOME} defines \`${NAME}\` ${atHome} time(s), not once — the kernel home is the one definition every caller imports`
    )
  }
  for (const [path, count] of definitions) {
    if (path === HOME || frozen.has(path)) continue
    failures.push(
      `${path} defines its own \`${NAME}\` (${count}) — import it from \`@/domain/kernel/format/canonical-json\` instead (a hash that reads a copy drifts from the evidence)`
    )
  }
  for (const row of baseline) {
    if (!definitions.has(row.path)) {
      failures.push(
        `${row.path} no longer defines \`${NAME}\` — prune it: bun run scripts/drift/${CHECK}.ts ${BASELINE_UPDATE_FLAG}`
      )
    }
  }
  const copies = [...definitions.keys()].filter((path) => path !== HOME).length
  const summary = `${TAG}: ${definitions.size} file(s) define \`${NAME}\`, ${copies} outside ${HOME}, ${baseline.length} frozen in ${BASELINE_PATH}.`
  return failures.length === 0
    ? { ok: true, report: summary }
    : {
        ok: false,
        report: [
          `${TAG}: ${failures.length} failure(s):`,
          '',
          ...failures.map((failure) => `  ${failure}`),
          '',
          `  ${summary}`,
          '  One canonicalJson in src/ (docs/architecture/patterns/kernel-parsers.md).',
        ].join('\n'),
      }
}

const HOME_TEXT = 'export const canonicalJson = (value: unknown): string => ""\n'

const probe = (files: Record<string, string>): readonly SourceFile[] =>
  Object.entries(files).map(([path, text]) => ({ path, text }))

const flags = (sources: readonly SourceFile[]): boolean =>
  !evaluateDefinitions(findDefinitions(sources), []).ok

export const CANARIES: readonly Canary<readonly SourceFile[]>[] = [
  {
    name: 'a second exported definition outside the kernel',
    input: probe({
      [HOME]: HOME_TEXT,
      'src/application/use-cases/x/y.ts': 'export const canonicalJson = (v: unknown) => ""\n',
    }),
    expect: 'flag',
    why: 'A new copy of canonicalJson (the shape the audit found three times) passes.',
  },
  {
    name: 'a private function declaration nested in another function',
    input: probe({
      [HOME]: HOME_TEXT,
      'src/presentation/api/x.ts':
        'export const f = () => { function canonicalJson(v: unknown) { return "" } return canonicalJson }\n',
    }),
    expect: 'flag',
    why: 'Only top-level exported consts are read, so a private nested copy passes.',
  },
  {
    name: 'the home alone, imported, re-exported and aliased elsewhere',
    input: probe({
      [HOME]: HOME_TEXT,
      'src/application/x.ts':
        "import { canonicalJson as c } from '@/domain/kernel/format/canonical-json'\nexport { canonicalJson } from '@/domain/kernel/format/canonical-json'\nexport const h = c(1)\n",
    }),
    expect: 'silent',
    why: 'An import or re-export reads as a definition, so every caller of the home fails.',
  },
]

export const readSources = (root: string): readonly SourceFile[] =>
  walkSync({
    root: join(root, 'src'),
    extensions: ['.ts', '.tsx'],
    excludeTests: true,
    filter: (absolute) => !absolute.endsWith('.d.ts'),
  }).map((absolute) => ({
    path: toPosixPath(relative(root, absolute)),
    text: readFileSync(absolute, 'utf8'),
  }))

export const readRows = (root: string): readonly CopyRow[] => {
  const path = join(root, BASELINE_PATH)
  if (!existsSync(path)) throw new Error(`${CHECK}: ${BASELINE_PATH} is missing`)
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as { readonly rows?: unknown }
  if (!Array.isArray(parsed.rows)) throw new TypeError(`${CHECK}: ${BASELINE_PATH} has no rows[]`)
  return parsed.rows as readonly CopyRow[]
}

export const runCanonicalJsonDefinition = (root = REPO_ROOT): DriftOutcome => {
  runCanaries(CHECK, CANARIES, flags)
  const sources = readSources(root)
  const mentioning = sources.filter((source) => source.text.includes(NAME)).length
  const definitions = findDefinitions(sources)
  assertFloors([
    {
      check: CHECK,
      name: 'non-test module(s) under src/',
      actual: sources.length,
      // Far under the number of modules read.
      min: 6000,
      why: 'The src/ walk collapsed, so "one definition" would hold over nothing.',
    },
    {
      check: CHECK,
      name: `module(s) naming \`${NAME}\``,
      actual: mentioning,
      // The home, its callers and the copies.
      min: 3,
      why: 'The text pre-filter stopped matching, so every definition reads as absent.',
    },
  ])
  censusLine(TAG, [
    `${sources.length} module(s) walked, ${mentioning} naming ${NAME}, ${definitions.size} defining it`,
    canaryCensus(CANARIES),
    'not covered: the same logic under another name',
  ])
  return evaluateDefinitions(definitions, readRows(root))
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  if (argv.includes('--list')) {
    for (const [path, count] of findDefinitions(readSources(REPO_ROOT))) {
      console.log(`${path}\t${count}`)
    }
    process.exit(0)
  }
  if (baselineUpdateRequested(argv)) {
    const measured = findDefinitions(readSources(REPO_ROOT))
    // Drain only: a row leaves when its file no longer defines the name; none is added.
    const path = join(REPO_ROOT, BASELINE_PATH)
    const previous = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    const kept = readRows(REPO_ROOT).filter((row) => measured.has(row.path))
    writeBaseline(path, { ...previous, rows: kept })
    console.log(`${TAG}: ${kept.length} row(s) kept in ${BASELINE_PATH}.`)
    process.exit(0)
  }
  const outcome = runCanonicalJsonDefinition()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
