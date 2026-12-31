#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Kernel Duplicate Names — no name is declared and exported by two kernel
 * topics.
 *
 * ## Why this check exists
 *
 * `src/domain/kernel/` holds ten topics (`.claude/rules/layout.md`), and the
 * point of a kernel is one helper per concern. Two declarations under one name
 * are the cheapest sign of a second helper growing beside the first: an import
 * picks whichever the editor offered, and the two copies diverge one fix at a
 * time (`docs/architecture/patterns/kernel-parsers.md`).
 *
 * ## The contract
 *
 * A DECLARATION is, on the AST of a non-test `.ts`/`.tsx` under
 * `src/domain/kernel/<topic>/`, an exported `const`/`let` binding, function,
 * class, interface, type alias or enum. A re-export (`export { x } from`) is
 * the same symbol under its own name and is not a declaration.
 *
 * 1. A name declared in two or more TOPICS is a duplicate. Two files of the
 *    same topic declaring one name is that topic's own business (and `bun
 *    check` refuses it at the first import that sees both).
 * 2. Each known duplicate is a row of
 *    `scripts/baselines/kernel-duplicate-names.json` naming its topics. A new
 *    duplicate fails; a row whose name is no longer duplicated is stale and
 *    fails until `--update-baseline` prunes it (it only removes rows).
 *
 * ENFORCING against a drain-only baseline. **Fix**: keep the one helper in
 * the topic that owns the concern and import it from there; when the two
 * names really mean different things, rename one. Skip flag:
 * `--skip-kernel-duplicate-names`. `--list` prints every duplicate.
 *
 * Not covered: the same logic under two different names (a review matter), and
 * a duplicate between the kernel and a private copy outside it
 * (`sovrium/no-email-regex` holds the email case).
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

const TAG = 'Kernel Duplicate Names'
const CHECK = 'check-kernel-duplicate-names'

export const BASELINE_PATH = 'scripts/baselines/kernel-duplicate-names.json'
const KERNEL = 'src/domain/kernel'

export interface KernelSource {
  readonly path: string
  readonly text: string
}

/** One baselined duplicate: a name and the topics declaring it. */
export interface DuplicateRow {
  readonly name: string
  readonly topics: readonly string[]
}

const isExported = (statement: ts.Statement): boolean =>
  (ts.canHaveModifiers(statement) ? ts.getModifiers(statement) : undefined)?.some(
    (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword
  ) === true

/** The names a module declares and exports (re-exports excluded). */
export const declaredNames = (source: KernelSource): readonly string[] => {
  const sf = parseModule(source.path, source.text)
  return sf.statements.flatMap((statement): readonly string[] => {
    if (!isExported(statement)) return []
    if (ts.isVariableStatement(statement)) {
      return statement.declarationList.declarations.flatMap((declaration) =>
        ts.isIdentifier(declaration.name) ? [declaration.name.text] : []
      )
    }
    if (
      (ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        ts.isEnumDeclaration(statement)) &&
      statement.name !== undefined
    ) {
      return [statement.name.text]
    }
    return []
  })
}

/** `src/domain/kernel/<topic>/…` → `<topic>`; a file at the kernel root has none. */
const topicOf = (path: string): string | undefined => {
  const parts = path.split('/')
  return parts.length > 4 ? parts[3] : undefined
}

/** Every name declared by two or more topics, with the files declaring it. */
export const findDuplicates = (
  sources: readonly KernelSource[]
): ReadonlyMap<string, ReadonlyMap<string, readonly string[]>> => {
  const byName = new Map<string, Map<string, string[]>>()
  for (const source of sources) {
    const topic = topicOf(source.path)
    if (topic === undefined) continue
    for (const name of declaredNames(source)) {
      const topics = byName.get(name) ?? new Map<string, string[]>()
      topics.set(topic, [...(topics.get(topic) ?? []), source.path])
      byName.set(name, topics)
    }
  }
  return new Map([...byName].filter(([, topics]) => topics.size > 1))
}

const sameTopics = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && [...a].sort().every((topic, index) => topic === [...b].sort()[index])

/** Pure verdict over the measured duplicates and the baseline. */
export const evaluateDuplicates = (
  duplicates: ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>,
  baseline: readonly DuplicateRow[]
): DriftOutcome => {
  const rows = new Map(baseline.map((row) => [row.name, row]))
  const failures: string[] = []
  for (const [name, topics] of [...duplicates].sort(([a], [b]) => a.localeCompare(b))) {
    const row = rows.get(name)
    const where = [...topics.values()].flat().join(', ')
    if (row === undefined) {
      failures.push(
        `\`${name}\` is declared in ${topics.size} kernel topics (${where}) — keep one helper in the topic that owns the concern and import it, or rename one`
      )
    } else if (!sameTopics(row.topics, [...topics.keys()])) {
      failures.push(
        `\`${name}\` is now declared in ${[...topics.keys()].join(', ')}, the baseline froze ${row.topics.join(', ')} — a duplicate may only shrink (${where})`
      )
    }
  }
  for (const row of baseline) {
    if (!duplicates.has(row.name)) {
      failures.push(
        `\`${row.name}\` is no longer duplicated — prune it: bun run scripts/drift/${CHECK}.ts ${BASELINE_UPDATE_FLAG}`
      )
    }
  }
  const summary = `${TAG}: ${duplicates.size} duplicated name(s), ${baseline.length} frozen in ${BASELINE_PATH}.`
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
          '  One helper per concern in the kernel (docs/architecture/patterns/kernel-parsers.md).',
        ].join('\n'),
      }
}

const probe = (files: Record<string, string>): readonly KernelSource[] =>
  Object.entries(files).map(([path, text]) => ({ path: `${KERNEL}/${path}`, text }))

export const CANARIES: readonly Canary<readonly KernelSource[]>[] = [
  {
    name: 'one const in two topics',
    input: probe({
      'format/canonical.ts': 'export const canonicalJson = (v: unknown) => ""\n',
      'sanitize/canonical.ts': 'export function canonicalJson(v: unknown) { return "" }\n',
    }),
    expect: 'flag',
    why: 'The duplicate the audit found first (two canonicalJson) is no longer seen.',
  },
  {
    name: 'a type and a const of one name in two topics',
    input: probe({
      'url/a.ts': 'export type ParsedUrl = { href: string }\n',
      'format/b.ts': 'export const ParsedUrl = 1\n',
    }),
    expect: 'flag',
    why: 'Type declarations are no longer read, so a duplicated contract passes.',
  },
  {
    name: 'a re-export and a same-topic pair',
    input: probe({
      'url/a.ts': 'export const parseUrl = () => 1\n',
      'url/b.ts': 'export const parseUrl = () => 2\n',
      'format/c.ts': "export { parseUrl } from '../url/a'\n",
    }),
    expect: 'silent',
    why: 'A re-export or a same-topic pair reads as a duplicate, so the baseline fills with non-findings.',
  },
]

const flags = (sources: readonly KernelSource[]): boolean => findDuplicates(sources).size > 0

export const readSources = (root: string): readonly KernelSource[] =>
  walkSync({
    root: join(root, KERNEL),
    extensions: ['.ts', '.tsx'],
    excludeTests: true,
    filter: (absolute) => !absolute.endsWith('.d.ts'),
  }).map((absolute) => ({
    path: toPosixPath(relative(root, absolute)),
    text: readFileSync(absolute, 'utf8'),
  }))

export const readRows = (root: string): readonly DuplicateRow[] => {
  const path = join(root, BASELINE_PATH)
  if (!existsSync(path)) throw new Error(`${CHECK}: ${BASELINE_PATH} is missing`)
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as { readonly rows?: unknown }
  if (!Array.isArray(parsed.rows)) throw new TypeError(`${CHECK}: ${BASELINE_PATH} has no rows[]`)
  return parsed.rows as readonly DuplicateRow[]
}

export const runKernelDuplicateNames = (root = REPO_ROOT): DriftOutcome => {
  runCanaries(CHECK, CANARIES, flags)
  const sources = readSources(root)
  const duplicates = findDuplicates(sources)
  const names = sources.reduce((sum, source) => sum + declaredNames(source).length, 0)
  assertFloors([
    {
      check: CHECK,
      name: `non-test module(s) under ${KERNEL}`,
      actual: sources.length,
      // Well under the number of kernel files.
      min: 150,
      why: 'The kernel walk collapsed, so "no name in two topics" would hold over nothing.',
    },
    {
      check: CHECK,
      name: 'exported declaration(s) read',
      actual: names,
      // Well under the number of kernel declarations.
      min: 600,
      why: 'Declaration reading stopped working, so every duplicate reads as absent.',
    },
  ])
  censusLine(TAG, [
    `${sources.length} kernel module(s), ${names} exported declaration(s)`,
    canaryCensus(CANARIES),
    'not covered: one logic under two names, and a private copy outside the kernel',
  ])
  return evaluateDuplicates(duplicates, readRows(root))
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  if (argv.includes('--list')) {
    for (const [name, topics] of findDuplicates(readSources(REPO_ROOT))) {
      console.log(`${name}\t${[...topics.values()].flat().join(' ')}`)
    }
    process.exit(0)
  }
  if (baselineUpdateRequested(argv)) {
    const measured = new Set(findDuplicates(readSources(REPO_ROOT)).keys())
    // Drain only: a row leaves when its name is no longer duplicated; none is added.
    const path = join(REPO_ROOT, BASELINE_PATH)
    const previous = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    const kept = readRows(REPO_ROOT).filter((row) => measured.has(row.name))
    writeBaseline(path, { ...previous, rows: kept })
    console.log(`${TAG}: ${kept.length} row(s) kept in ${BASELINE_PATH}.`)
    process.exit(0)
  }
  const outcome = runKernelDuplicateNames()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
