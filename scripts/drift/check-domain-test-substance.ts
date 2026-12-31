#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Domain Test Substance — every `src/domain` unit test asserts more than once.
 *
 * `Test File Presence` requires a co-located `*.test.ts` beside each domain
 * source file, and checks nothing else: a test that restates one constant, or
 * asserts nothing at all, satisfies it. This gate freezes the list of such
 * files and refuses a new one.
 *
 * ## What counts as an assertion
 *
 * Read off the PARSED file, never a regex over its text:
 *
 *   - a call whose callee is the identifier `expect` (`expect(x)`,
 *     `expect<T>(x)`), or any identifier starting with `expect` or `assert`
 *     (`expectTypeOf(x)`, an imported `assertConfigIsTree(app)`);
 *   - a call to a function declared in the same file whose body asserts (a
 *     local `check(...)` wrapping `expect`), weighted by the number of
 *     assertion sites in that body, at least one. The sites INSIDE such a helper
 *     are counted at its call sites only, so a helper nobody calls counts zero;
 *   - a site that repeats — inside a `for`/`while` loop, inside a callback of
 *     `.forEach`/`.map`/`.every`/`.some`/`.flatMap`/`.filter`/`.reduce`, or
 *     inside a `test.each`/`it.each`/`describe.each` body — counts as two,
 *     because a table-driven test asserts once per row and its static count
 *     is only a lower bound.
 *
 * `expect.assertions(n)` and `expect.hasAssertions()` are NOT assertions: they
 * count other assertions.
 *
 * ## What makes a file thin
 *
 * A weighted count of 0 or 1. Not covered, and said so in the census line:
 * WHAT a single assertion asserts (`toEqual([])` over a validator that checks
 * forty words is one site), assertions in a helper module imported from
 * elsewhere under a name that does not start with `expect`/`assert`, and test
 * files outside `src/domain/`.
 *
 * ## The ratchet
 *
 * `scripts/baselines/domain-test-substance.json` lists the known thin files.
 * It is DRAIN-ONLY:
 *
 *   - a thin file absent from the baseline fails (a new thin domain test);
 *   - a listed file that is no longer thin, or no longer exists, fails too: a
 *     stale row would otherwise let a future thin file of the same path in.
 *     `--update-baseline` prunes it;
 *   - `--update-baseline` refuses to write while any unlisted thin file
 *     exists. The baseline is never raised.
 *
 * Usage:
 *   bun run scripts/drift/check-domain-test-substance.ts                    # check
 *   bun run scripts/drift/check-domain-test-substance.ts --list             # every thin file, with its count
 *   bun run scripts/drift/check-domain-test-substance.ts --update-baseline  # prune drained rows
 *
 * Exit codes: 0 the thin set equals the baseline, 1 otherwise.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as Schema from 'effect/Schema'
import ts from 'typescript'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  BASELINE_UPDATE_FLAG,
  baselineUpdateRequested,
  readBaseline,
  writeBaseline,
} from '../lib/drift/baseline'
import { runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT, toRepoRelative, walkSync } from '../lib/drift/walk'
import { parseModule, visitAll } from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'

export const BASELINE_PATH = join(REPO_ROOT, 'scripts', 'baselines', 'domain-test-substance.json')

const CHECK = 'check-domain-test-substance'

const UPDATE_COMMAND = `bun run scripts/drift/${CHECK}.ts ${BASELINE_UPDATE_FLAG}`

/** A file whose weighted assertion count is below this is thin. */
export const MIN_ASSERTIONS = 2

// =============================================================================
// Reading one file
// =============================================================================

const ASSERTION_NAME = /^(?:expect|assert)/

const ITERATORS: ReadonlySet<string> = new Set([
  'forEach',
  'map',
  'flatMap',
  'every',
  'some',
  'filter',
  'reduce',
])

const isFunctionLike = (node: ts.Node): node is ts.ArrowFunction | ts.FunctionExpression =>
  ts.isArrowFunction(node) || ts.isFunctionExpression(node)

/** Every function the file declares by name, with its body. */
const namedFunctionsOf = (sf: ts.SourceFile): ReadonlyMap<string, ts.Node> => {
  const functions = new Map<string, ts.Node>()
  visitAll(sf, (node) => {
    if (ts.isFunctionDeclaration(node) && node.name !== undefined && node.body !== undefined) {
      functions.set(node.name.text, node.body)
    }
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer !== undefined &&
      isFunctionLike(node.initializer)
    ) {
      functions.set(node.name.text, node.initializer.body)
    }
  })
  return functions
}

const calleeName = (node: ts.CallExpression): string | undefined =>
  ts.isIdentifier(node.expression) ? node.expression.text : undefined

/** True when the call is a direct assertion: `expect…(…)` or `assert…(…)`. */
const isDirectAssertion = (node: ts.CallExpression): boolean => {
  const name = calleeName(node)
  return name !== undefined && ASSERTION_NAME.test(name)
}

/** `test.each(…)`, `it.each(…)`, `describe.each(…)` — the inner call of `X.each(rows)(name, fn)`. */
const isEachTable = (node: ts.Expression): boolean =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  node.expression.name.text === 'each'

/**
 * True when `node` sits where it runs more than once: a loop body, an
 * iterator callback, or the body of an `X.each(rows)(…)` test.
 */
const repeats = (node: ts.Node, stopAt: ts.Node | undefined): boolean => {
  let current: ts.Node | undefined = node.parent
  while (current !== undefined && current !== stopAt) {
    if (
      ts.isForStatement(current) ||
      ts.isForOfStatement(current) ||
      ts.isForInStatement(current) ||
      ts.isWhileStatement(current) ||
      ts.isDoStatement(current)
    ) {
      return true
    }
    if (isFunctionLike(current) && ts.isCallExpression(current.parent)) {
      const call = current.parent
      if (
        ts.isPropertyAccessExpression(call.expression) &&
        ITERATORS.has(call.expression.name.text)
      ) {
        return true
      }
      if (isEachTable(call.expression)) return true
    }
    current = current.parent
  }
  return false
}

/** The innermost named helper body enclosing `node`, if any. */
const enclosingHelper = (
  node: ts.Node,
  bodies: ReadonlyMap<ts.Node, string>
): string | undefined => {
  let current: ts.Node | undefined = node.parent
  while (current !== undefined) {
    const name = bodies.get(current)
    if (name !== undefined) return name
    current = current.parent
  }
  return undefined
}

/**
 * The weighted assertion count of one test file. Exported so the canaries and
 * the unit test drive the same predicate the scan uses.
 */
export const countAssertions = (path: string, text: string): number => {
  const sf = parseModule(path, text)
  const functions = namedFunctionsOf(sf)
  const bodies = new Map<ts.Node, string>([...functions].map(([name, body]) => [body, name]))

  // A helper asserts when its body holds a direct assertion or calls a helper
  // that does: a fixpoint over the call graph, bounded by the function count.
  const direct = new Map<string, number>()
  for (const [name, body] of functions) {
    let sites = 0
    visitAll(body, (child) => {
      if (ts.isCallExpression(child) && isDirectAssertion(child)) sites += 1
    })
    direct.set(name, sites)
  }
  const helpers = new Set([...direct].flatMap(([name, sites]) => (sites > 0 ? [name] : [])))
  for (const _ of functions) {
    const before = helpers.size
    for (const [name, body] of functions) {
      if (helpers.has(name)) continue
      visitAll(body, (child) => {
        if (ts.isCallExpression(child) && helpers.has(calleeName(child) ?? '')) helpers.add(name)
      })
    }
    if (helpers.size === before) break
  }

  let total = 0
  visitAll(sf, (node) => {
    if (!ts.isCallExpression(node)) return
    const name = calleeName(node)
    if (name === undefined) return
    // A site inside a helper body is counted where the helper is called.
    if (enclosingHelper(node, bodies) !== undefined) return
    const weight = isDirectAssertion(node)
      ? 1
      : helpers.has(name)
        ? Math.max(1, direct.get(name) ?? 0)
        : 0
    if (weight === 0) return
    total += repeats(node, undefined) ? Math.max(2, weight) : weight
  })
  return total
}

export const isThin = (path: string, text: string): boolean =>
  countAssertions(path, text) < MIN_ASSERTIONS

// =============================================================================
// Corpus
// =============================================================================

const isUnitTest = (absolute: string): boolean => /\.test\.tsx?$/.test(absolute)

/** Every unit test file under `src/domain/`. */
export const collectDomainTests = (root: string = REPO_ROOT): readonly string[] =>
  walkSync({ root: join(root, 'src', 'domain'), extensions: ['.ts', '.tsx'], filter: isUnitTest })

export interface Census {
  /** Repo-relative path → weighted count, thin files only. */
  readonly thin: Readonly<Record<string, number>>
  readonly filesRead: number
  /** Weighted assertions summed over every file read. */
  readonly assertionsRead: number
}

export const takeCensus = (files: readonly string[]): Census => {
  const thin: Record<string, number> = {}
  let assertionsRead = 0
  for (const absolute of files) {
    const count = countAssertions(absolute, readFileSync(absolute, 'utf8'))
    assertionsRead += count
    if (count < MIN_ASSERTIONS) thin[toRepoRelative(absolute)] = count
  }
  return { thin, filesRead: files.length, assertionsRead }
}

// =============================================================================
// Ratchet
// =============================================================================

const BaselineShape = Schema.Array(Schema.String)

export interface Verdict {
  /** Thin files the baseline does not list. */
  readonly added: readonly string[]
  /** Listed files that are no longer thin or no longer exist. */
  readonly stale: readonly string[]
}

export const compareToBaseline = (
  thin: readonly string[],
  baseline: readonly string[]
): Verdict => {
  const frozen = new Set(baseline)
  const current = new Set(thin)
  return {
    added: thin.filter((file) => !frozen.has(file)).toSorted(),
    stale: baseline.filter((file) => !current.has(file)).toSorted(),
  }
}

const verdictFails = (verdict: Verdict): boolean =>
  verdict.added.length > 0 || verdict.stale.length > 0

export const formatVerdict = (verdict: Verdict, census: Census): string =>
  [
    ...(verdict.added.length > 0
      ? [
          `${verdict.added.length} domain test file(s) assert fewer than ${MIN_ASSERTIONS} times and are not in the baseline:`,
          ...verdict.added.map((file) => `  ${file}: ${census.thin[file] ?? 0} assertion(s)`),
          '',
          '  Test File Presence only checks that the file exists. Assert the behaviour: the',
          '  accepted and the refused input of a schema, each branch of a function, the edge',
          '  a caller relies on. A table of cases in one loop counts as many.',
          '  The baseline only ever goes down; it is never raised to admit a new thin test.',
        ]
      : []),
    ...(verdict.stale.length > 0
      ? [
          ...(verdict.added.length > 0 ? [''] : []),
          `${verdict.stale.length} baselined file(s) are no longer thin or no longer exist:`,
          ...verdict.stale.map((file) => `  ${file}`),
          '',
          `  A drained file must leave the baseline: run \`${UPDATE_COMMAND}\`.`,
        ]
      : []),
  ].join('\n')

// =============================================================================
// Canaries
// =============================================================================

const CANARIES: readonly Canary<string>[] = [
  {
    name: 'one expect restating a constant',
    input: "test('is 120', () => { expect(LIMIT).toBe(120) })\n",
    expect: 'flag',
    why: 'the commonest thin shape reads as substantive, so the gate admits the very file F10 counted.',
  },
  {
    name: 'a test that asserts nothing',
    input: "test('runs', () => { build({}) })\n",
    expect: 'flag',
    why: 'a zero count reads as not thin, the emptiest test of all.',
  },
  {
    name: 'expect.hasAssertions() beside one expect',
    input: "test('t', () => { expect.hasAssertions(); expect(f()).toBe(1) })\n",
    expect: 'flag',
    why: 'a count of other assertions is itself counted, so any file can pad itself to two.',
  },
  {
    name: 'a helper with three expects that nobody calls',
    input:
      "const check = (x: number) => { expect(x).toBe(1); expect(x).toBe(1); expect(x).toBe(1) }\ntest('t', () => { expect(f()).toBe(1) })\n",
    expect: 'flag',
    why: 'expects inside an uncalled helper are counted, so dead code makes a file read as substantive.',
  },
  {
    name: 'two expects',
    input: "test('a', () => { expect(f(1)).toBe(1) })\ntest('b', () => { expect(f(2)).toBe(2) })\n",
    expect: 'silent',
    why: 'the reader stopped seeing `expect(` calls, so every domain test reads as thin.',
  },
  {
    name: 'one expect in a for-of over cases',
    input:
      'const cases = [[1, 1], [2, 2]]\nfor (const [input, out] of cases) { test(String(input), () => { expect(f(input)).toBe(out) }) }\n',
    expect: 'silent',
    why: 'a table-driven test reads as thin, and the drain would split good tests into worse ones.',
  },
  {
    name: 'one expect inside test.each',
    input: "test.each([[1], [2]])('row %p', (n) => { expect(f(n)).toBe(n) })\n",
    expect: 'silent',
    why: 'the `X.each(rows)(…)` shape is no longer recognised as repeating.',
  },
  {
    name: 'a local helper wrapping expect, called twice',
    input:
      "function check(x: number) { expect(f(x)).toBe(x) }\ntest('a', () => { check(1) })\ntest('b', () => { check(2) })\n",
    expect: 'silent',
    why: 'a helper call stopped counting, so every file that factors its assertion reads as thin.',
  },
  {
    name: 'an imported assert helper beside one expect',
    input:
      "test('t', () => { assertConfigIsTree(app); expect(app.name).toBe('x') })\nimport { assertConfigIsTree } from './fixtures'\n",
    expect: 'silent',
    why: 'an `assert…(` call no longer counts, though the repository uses them as assertions.',
  },
]

const VERDICT_CANARIES: readonly Canary<{
  readonly thin: readonly string[]
  readonly baseline: readonly string[]
}>[] = [
  {
    name: 'a planted thin file the baseline does not list',
    input: {
      thin: ['src/domain/a.test.ts', 'src/domain/planted.test.ts'],
      baseline: ['src/domain/a.test.ts'],
    },
    expect: 'flag',
    why: 'a new thin domain test passes, which is the regression this gate exists to refuse.',
  },
  {
    name: 'a baselined file that drained',
    input: { thin: [], baseline: ['src/domain/a.test.ts'] },
    expect: 'flag',
    why: 'a stale row stays as a silent licence for a future thin file of the same path.',
  },
  {
    name: 'the thin set equal to the baseline',
    input: { thin: ['src/domain/a.test.ts'], baseline: ['src/domain/a.test.ts'] },
    expect: 'silent',
    why: 'the frozen census itself fails, so the gate is red on the tree it was frozen on.',
  },
]

/** A floor on the unit test files of `src/domain/`. */
const MIN_FILES = 2000

/** Those files held over 45,000 weighted assertion sites. */
const MIN_ASSERTIONS_READ = 30_000

// =============================================================================
// Run
// =============================================================================

export interface RunOptions {
  readonly rewriteBaseline?: boolean
  readonly files?: readonly string[]
  readonly baselinePath?: string
}

export interface RunResult extends DriftOutcome {
  readonly census: Census
}

export const runDomainTestSubstance = (options: RunOptions = {}): RunResult => {
  runCanaries(CHECK, CANARIES, (input) => isThin('canary.test.ts', input))
  runCanaries(CHECK, VERDICT_CANARIES, (input) =>
    verdictFails(compareToBaseline(input.thin, input.baseline))
  )

  const files = options.files ?? collectDomainTests()
  const census = takeCensus(files)
  if (options.files === undefined) {
    assertFloors([
      {
        check: CHECK,
        name: 'unit test file(s) under src/domain/',
        actual: census.filesRead,
        min: MIN_FILES,
        why: 'the walk lost the domain tree, and an empty corpus holds no thin test.',
      },
      {
        check: CHECK,
        name: 'weighted assertion site(s) read',
        actual: census.assertionsRead,
        min: MIN_ASSERTIONS_READ,
        why: 'the reader stopped seeing `expect(` calls, so every count is wrong.',
      },
    ])
  }

  const thin = Object.keys(census.thin).toSorted()
  const baselinePath = options.baselinePath ?? BASELINE_PATH
  const counted = `${thin.length} thin file(s) (fewer than ${MIN_ASSERTIONS} assertions) of ${census.filesRead}`

  if (options.rewriteBaseline === true) {
    const existing = existsSync(baselinePath)
      ? readBaseline(baselinePath, BaselineShape, { check: CHECK, updateCommand: UPDATE_COMMAND })
      : undefined
    const added = existing === undefined ? [] : compareToBaseline(thin, existing).added
    if (added.length > 0) {
      return {
        ok: false,
        census,
        report: `Refusing to write the baseline: it only ever goes down.\n${formatVerdict(
          { added, stale: [] },
          census
        )}`,
      }
    }
    writeBaseline(baselinePath, thin)
    return { ok: true, census, report: `Wrote the baseline: ${counted}.` }
  }

  const baseline = readBaseline(baselinePath, BaselineShape, {
    check: CHECK,
    updateCommand: UPDATE_COMMAND,
  })
  const verdict = compareToBaseline(thin, baseline)

  censusLine('domain-tests', [
    `read ${census.filesRead} unit test file(s) under src/domain/, ${census.assertionsRead} weighted assertion site(s)`,
    counted,
    `baseline holds ${baseline.length}, ${verdict.added.length} new, ${verdict.stale.length} stale`,
    `canaries ${CANARIES.length + VERDICT_CANARIES.length}`,
    'not covered: what one assertion asserts, assertions in imported helpers not named expect*/assert*, tests outside src/domain/',
  ])

  const ok = !verdictFails(verdict)
  return { ok, census, report: ok ? '' : formatVerdict(verdict, census) }
}

const listThin = (census: Census): string =>
  Object.entries(census.thin)
    .toSorted(([a, ca], [b, cb]) => ca - cb || a.localeCompare(b))
    .map(([file, count]) => `${count}  ${file}`)
    .join('\n')

const main = (argv: readonly string[]): number => {
  const outcome = runDomainTestSubstance({ rewriteBaseline: baselineUpdateRequested(argv) })
  if (argv.includes('--list')) console.log(listThin(outcome.census))
  if (outcome.report !== '') printStderr(outcome.report)
  console.log(`Thin domain test files: ${Object.keys(outcome.census.thin).length}`)
  return outcome.ok ? 0 : 1
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)))
}
