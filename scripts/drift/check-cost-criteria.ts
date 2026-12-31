#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Cost Criteria Comparisons — two read costs compared with `toBe`/`toEqual`
 * where either may have been served from the read-set cache.
 *
 * A server keeps a read's answer until a write touches what it read (ADR-070),
 * so one read has two costs: LIVE, right after a write, and ASKED AGAIN, with
 * nothing written since. A criterion that compares two costs must compare live
 * with live and asked-again with asked-again. Comparing "the read over 250 rows"
 * with "the read over 2,500" after a warm-up read may compare a read with a
 * memory hit, or two hits. The live-then-again helpers write, read, read again,
 * and return `{ live, again }`.
 *
 * WHAT IS A FINDING. In a cost-counting spec file (`lib/cost-criteria.ts`), an
 * `expect(A).toBe(B)` / `toEqual` / `toStrictEqual` where BOTH sides are cost
 * values: the header read directly, a call to a function of the file that reads
 * a cost (found to a fixpoint), a variable bound to such a call, or a property
 * of one. It is NOT a finding when both sides go through `.live`, or both
 * through `.again`, or when it sits inside a function named `*LiveThenAgain`
 * (where the comparison of the two IS the measurement), or when the line (or
 * the one above) carries `// cost-compare: <live|again|uncached> -- <reason>`,
 * a reviewed site (the read cannot be kept, or both sides are known to be one
 * kind). A literal on either side is an absolute count, not a comparison of
 * two reads, and is not read. Names are file-wide: a variable that is a cost in
 * one test makes the same name a cost in every test of the file.
 *
 * KIND: ENFORCING against a DRAIN-ONLY per-file baseline
 * (`scripts/baselines/cost-criteria-comparisons.json`): a file whose count rises fails, so no new
 * criterion compares two costs that may be hits; the frozen rows are each a criterion to restate
 * live-then-again or to mark. The trigger list `gates:lane` prints from is held to the tree here
 * too: a trigger path that no longer exists FAILS.
 *
 * Floors on the files WALKED and the expect calls READ; canaries both ways.
 *
 * `--files` prints the cost-counting spec files, space-separated, for
 * `bun test:e2e -- $(bun run scripts/drift/check-cost-criteria.ts --files)`.
 * Skip flag: `--skip-cost-criteria`. Lower the baseline after a drain:
 *   bun run scripts/drift/check-cost-criteria.ts --update-baseline
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as Schema from 'effect/Schema'
import ts from 'typescript'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  COST_CRITERIA_TRIGGERS,
  COST_HEADER_PATTERN,
  isCostCountingSpec,
} from '../lib/cost-criteria'
import {
  baselineUpdateRequested,
  BASELINE_UPDATE_FLAG,
  readBaseline,
  writeBaseline,
} from '../lib/drift/baseline'
import { runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors } from '../lib/drift/floors'
import { REPO_ROOT, toRepoRelative, walkSync } from '../lib/drift/walk'
import { scopeNote } from '../lib/tool-output'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-cost-criteria'
const BASELINE_PATH = join(REPO_ROOT, 'scripts', 'baselines', 'cost-criteria-comparisons.json')
const UPDATE_COMMAND = `bun run scripts/drift/check-cost-criteria.ts ${BASELINE_UPDATE_FLAG}`
const MATCHERS: ReadonlySet<string> = new Set(['toBe', 'toEqual', 'toStrictEqual'])
const HELPER_NAME = /[Ll]iveThenAgain$/
/** A reviewed site: `// cost-compare: <live|again|uncached> -- <reason>` on its line or the one above. */
const MARKER_RE = /\/\/\s*cost-compare:\s*(live|again|uncached)\s+--\s+\S/
/** Properties of a cost reader's result that are not a cost (the answer it carried). */
const NOT_COST_PROPERTIES: ReadonlySet<string> = new Set([
  'body',
  'status',
  'json',
  'text',
  'data',
  'records',
  'items',
])

export interface Finding {
  readonly file: string
  readonly line: number
  readonly text: string
}

/** What one file holds: its findings, and how many `expect(…).<matcher>(…)` calls it read. */
export interface FileScan {
  readonly findings: readonly Finding[]
  readonly expects: number
}

const declaredName = (node: ts.Node): string | undefined => {
  if (ts.isFunctionDeclaration(node) && node.name !== undefined) return node.name.text
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) return node.name.text
  return undefined
}

/**
 * The names of the file that read a cost: a declaration whose text reads the
 * header or calls another cost reader, to a fixpoint. A variable whose
 * initialiser calls one (`const ten = await readCost(…)`) joins by the same rule.
 */
const costNames = (sourceFile: ts.SourceFile): ReadonlySet<string> => {
  const declarations: { readonly name: string; readonly text: string }[] = []
  const visit = (node: ts.Node): void => {
    const name = declaredName(node)
    if (name !== undefined) declarations.push({ name, text: node.getText(sourceFile) })
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  const names = new Set<string>()
  const reads = (text: string): boolean =>
    COST_HEADER_PATTERN.test(text) ||
    [...names].some((name) => new RegExp(`\\b${name}\\s*\\(`).test(text))
  let grew = true
  while (grew) {
    grew = false
    for (const declaration of declarations) {
      if (!names.has(declaration.name) && reads(declaration.text)) {
        names.add(declaration.name)
        grew = true
      }
    }
  }
  return names
}

/** The identifier an access chain starts from: `(await ask()).cost` → `ask`. */
const rootOf = (node: ts.Expression): ts.Expression =>
  ts.isPropertyAccessExpression(node) ||
  ts.isElementAccessExpression(node) ||
  ts.isCallExpression(node) ||
  ts.isAwaitExpression(node) ||
  ts.isParenthesizedExpression(node) ||
  ts.isNonNullExpression(node)
    ? rootOf(node.expression)
    : node

/** Whether an expression is a cost value: the header, a cost reader's result, or a property of one. */
const isCostValue = (
  node: ts.Expression,
  sourceFile: ts.SourceFile,
  names: ReadonlySet<string>
): boolean => {
  const text = node.getText(sourceFile)
  if (COST_HEADER_PATTERN.test(text)) return true
  if (ts.isPropertyAccessExpression(node) && NOT_COST_PROPERTIES.has(node.name.text)) return false
  const root = rootOf(node)
  return ts.isIdentifier(root) && names.has(root.text)
}

const throughSegment = (text: string, segment: string): boolean =>
  new RegExp(`\\.${segment}\\b`).test(text)

/** Whether a function node is a live-then-again helper, by its own or its binding's name. */
const isHelper = (node: ts.Node): boolean => {
  if (ts.isFunctionDeclaration(node))
    return node.name !== undefined && HELPER_NAME.test(node.name.text)
  if (!ts.isArrowFunction(node) && !ts.isFunctionExpression(node)) return false
  const binding = node.parent
  return (
    ts.isVariableDeclaration(binding) &&
    ts.isIdentifier(binding.name) &&
    HELPER_NAME.test(binding.name.text)
  )
}

/** Whether a node sits inside a live-then-again helper, at any depth. */
const insideHelper = (node: ts.Node): boolean =>
  node.parent !== undefined && (isHelper(node.parent) || insideHelper(node.parent))

const expectArgument = (callee: ts.Expression): ts.Expression | undefined => {
  let inner = callee
  while (ts.isPropertyAccessExpression(inner) && inner.name.text === 'not') inner = inner.expression
  return ts.isCallExpression(inner) &&
    ts.isIdentifier(inner.expression) &&
    inner.expression.text === 'expect'
    ? inner.arguments[0]
    : undefined
}

const isLiteral = (node: ts.Expression): boolean =>
  ts.isNumericLiteral(node) ||
  ts.isStringLiteral(node) ||
  ts.isNoSubstitutionTemplateLiteral(node) ||
  (ts.isPrefixUnaryExpression(node) && ts.isNumericLiteral(node.operand))

/** Every comparison of two cost values in one spec source that no live-then-again rule clears. */
export const scanSource = (file: string, source: string): FileScan => {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const names = costNames(sourceFile)
  const lines = source.split('\n')
  const marked = (line: number): boolean =>
    MARKER_RE.test(lines[line - 1] ?? '') || MARKER_RE.test(lines[line - 2] ?? '')
  const findings: Finding[] = []
  let expects = 0
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      MATCHERS.has(node.expression.name.text)
    ) {
      const actual = expectArgument(node.expression.expression)
      const expected = node.arguments[0]
      if (actual !== undefined && expected !== undefined) {
        expects += 1
        const a = actual.getText(sourceFile)
        const b = expected.getText(sourceFile)
        const compared =
          !isLiteral(expected) &&
          !isLiteral(actual) &&
          isCostValue(actual, sourceFile, names) &&
          isCostValue(expected, sourceFile, names)
        const cleared =
          (throughSegment(a, 'live') && throughSegment(b, 'live')) ||
          (throughSegment(a, 'again') && throughSegment(b, 'again')) ||
          insideHelper(node)
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
        if (compared && !cleared && !marked(line)) {
          const text = `expect(${a}).${node.expression.name.text}(${b})`.replace(/\s+/g, ' ')
          findings.push({ file, line, text })
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return { findings, expects }
}

const CANARY_FILE = 'specs/x/x.spec.ts'
const COST_OF =
  "const costOf = (r) => Number(r.headers()['x-sovrium-db-queries'])\n" +
  'const readCost = async (p) => ({ queries: costOf(await p.get()) })\n'

const CANARIES: readonly Canary<string>[] = [
  {
    name: 'two header reads compared directly',
    input:
      "expect(after.headers()['x-sovrium-db-queries']).toBe(before.headers()['x-sovrium-db-queries'])",
    expect: 'flag',
    why: 'The exact shape AGGREGATE-007 had for twelve days passes unread.',
  },
  {
    name: 'two results of a file-local cost reader compared',
    input: `${COST_OF}const two = await readCost(a)\nconst ten = await readCost(b)\nexpect(ten.queries).toBe(two.queries)`,
    expect: 'flag',
    why: 'The fixpoint over cost readers stopped following a helper, so a wrapped read is invisible.',
  },
  {
    name: 'a call of a cost reader against another',
    input: `${COST_OF}expect(costOf(large)).toEqual(costOf(small))`,
    expect: 'flag',
    why: 'A comparison of two calls, with no variable between, is no longer read.',
  },
  {
    name: 'live against live',
    input: `${COST_OF}expect(large.live.queries).toBe(small.live.queries)`,
    expect: 'silent',
    why: 'The restated criteria read as findings, so the rule asks for nothing anyone can write.',
  },
  {
    name: 'inside a live-then-again helper',
    input: `${COST_OF}const liveThenAgain = async () => { expect(costOf(again)).toBe(costOf(live)) }`,
    expect: 'silent',
    why: 'The helper that measures the difference is itself a finding.',
  },
  {
    name: 'an absolute count',
    input: `${COST_OF}expect(costOf(response)).toBe(3)`,
    expect: 'silent',
    why: 'A literal count is read as a comparison of two reads, flooding the baseline.',
  },
  {
    name: 'a marked, reviewed site',
    input: `${COST_OF}// cost-compare: uncached -- a filter on today's date is never kept\nexpect(costOf(second)).toBe(costOf(first))`,
    expect: 'silent',
    why: 'The marker no longer clears a reviewed site, so no row can ever leave the baseline.',
  },
  {
    name: 'the answer a cost reader carried',
    input: `${COST_OF}const hit = await readCost(a)\nexpect(floored.body).toEqual(hit.body)`,
    expect: 'silent',
    why: 'An answer compared with an answer reads as two costs, flooding the baseline.',
  },
  {
    name: 'two database rows compared',
    input: 'const after = await executeQuery(q)\nexpect(after.rows).toEqual(before.rows)',
    expect: 'silent',
    why: 'Any `.rows` reads as a cost, so state checks on the database fill the baseline.',
  },
]

const runCanaryProbes = (): void =>
  runCanaries(CHECK, CANARIES, (input) => scanSource(CANARY_FILE, input).findings.length > 0)

const BaselineSchema = Schema.Record(Schema.String, Schema.Int)

/** `{ file: count }` of the findings. */
export const countsByFile = (findings: readonly Finding[]): Readonly<Record<string, number>> =>
  findings.reduce<Record<string, number>>(
    (acc, finding) => ({ ...acc, [finding.file]: (acc[finding.file] ?? 0) + 1 }),
    {}
  )

/** The trigger paths that no longer exist in the tree. */
export const staleTriggers = (exists: (path: string) => boolean): readonly string[] =>
  COST_CRITERIA_TRIGGERS.filter((trigger) => !exists(trigger))

/** The spec files the walk read, and those that count statements. */
const collect = (): {
  readonly walked: number
  readonly specs: readonly { readonly file: string; readonly source: string }[]
} => {
  const files = walkSync({ root: join(REPO_ROOT, 'specs'), extensions: ['.ts'] })
  const specs = files
    .map((path) => ({ file: toRepoRelative(path), source: readFileSync(path, 'utf8') }))
    .filter(({ file, source }) => isCostCountingSpec(file, source))
    .sort((a, b) => a.file.localeCompare(b.file))
  return { walked: files.length, specs }
}

/** The cost-counting spec files, repository-relative and sorted. */
export const listCostCountingFiles = (): readonly string[] => collect().specs.map((s) => s.file)

const MIN_SPEC_FILES = 1000
/** The floor measures the matcher, not the findings. */
const MIN_COST_FILES = 15
/** The matcher read 2,000+ expect calls in those files at the freeze. */
const MIN_EXPECTS = 500

export const runCostCriteria = (): DriftOutcome => {
  runCanaryProbes()
  const { walked, specs } = collect()
  const scans = specs.map(({ file, source }) => scanSource(file, source))
  const expects = scans.reduce((sum, scan) => sum + scan.expects, 0)
  assertFloors([
    {
      check: CHECK,
      name: 'file(s) under specs/',
      actual: walked,
      min: MIN_SPEC_FILES,
      why: 'The walk lost most of specs/, so a clean result describes a tree it never read.',
    },
    {
      check: CHECK,
      name: 'cost-counting spec file(s)',
      actual: specs.length,
      min: MIN_COST_FILES,
      why: 'The header pattern stopped matching, so no criterion is read and none can fail.',
    },
    {
      check: CHECK,
      name: 'expect(…).toBe/toEqual call(s) read in them',
      actual: expects,
      min: MIN_EXPECTS,
      why: 'The matcher stopped recognising expect calls, so every comparison reads as clean.',
    },
  ])
  const findings = scans.flatMap((scan) => scan.findings)
  const counts = countsByFile(findings)
  const baseline = readBaseline(BASELINE_PATH, BaselineSchema, {
    check: CHECK,
    updateCommand: UPDATE_COMMAND,
  })
  const rose = Object.entries(counts).filter(([file, n]) => n > (baseline[file] ?? 0))
  const drained = Object.keys(baseline).filter(
    (file) => (counts[file] ?? 0) < (baseline[file] ?? 0)
  )
  const stale = staleTriggers((path) => existsSync(join(REPO_ROOT, path)))
  scopeNote(
    'cost-criteria',
    `Cost Criteria Comparisons scope — ${walked} file(s) under specs/, ${specs.length} count ` +
      `statements, ${expects} expect comparison(s) read; ${findings.length} compare two costs ` +
      `outside live-then-again in ${Object.keys(counts).length} file(s) against a baseline of ` +
      `${Object.values(baseline).reduce((sum, n) => sum + n, 0)}; ` +
      `${COST_CRITERIA_TRIGGERS.length} trigger path(s); ${CANARIES.length} canaries. ` +
      'Not covered: an absolute count that only a memory hit can meet, and a cost compared ' +
      'through a variable the fixpoint cannot follow (a destructured or reassigned one)' +
      (drained.length > 0 ? `; ${drained.length} file(s) drained — run ${UPDATE_COMMAND}` : '')
  )
  if (rose.length === 0 && stale.length === 0) {
    return {
      ok: true,
      report:
        'Cost Criteria Comparisons: no new comparison of two read costs outside live-then-again.',
    }
  }
  const risen = new Set(rose.map(([file]) => file))
  return {
    ok: false,
    report: [
      'Cost Criteria Comparisons: two read costs compared where either may be a memory hit.',
      ...rose.map(([file, n]) => `  ${file}: ${n} (baseline ${baseline[file] ?? 0})`),
      ...findings
        .filter((finding) => risen.has(finding.file))
        .map((finding) => `    ${finding.file}:${finding.line}  ${finding.text}`),
      ...stale.map(
        (trigger) =>
          `  [stale trigger] ${trigger} does not exist — fix COST_CRITERIA_TRIGGERS in scripts/lib/cost-criteria.ts`
      ),
      '',
      '  Measure each read live then again (write, read, read again) and compare live with live,',
      '  again with again; see liveThenAgain in specs/records-api/filtering-sorting/aggregate-read.spec.ts.',
    ].join('\n'),
  }
}

if (import.meta.main) {
  if (process.argv.includes('--files')) {
    console.log(listCostCountingFiles().join(' '))
  } else if (baselineUpdateRequested(process.argv)) {
    const counts = countsByFile(
      collect().specs.flatMap(({ file, source }) => scanSource(file, source).findings)
    )
    const baseline = readBaseline(BASELINE_PATH, BaselineSchema, {
      check: CHECK,
      updateCommand: UPDATE_COMMAND,
    })
    const raised = Object.entries(counts).filter(([file, n]) => n > (baseline[file] ?? 0))
    if (raised.length > 0 && Object.keys(baseline).length > 0) {
      printStderr(
        `${CHECK}: --update-baseline only lowers; these rose: ${raised.map(([f]) => f).join(', ')}`
      )
      process.exit(1)
    }
    writeBaseline(BASELINE_PATH, counts)
    console.log(`Wrote ${toRepoRelative(BASELINE_PATH)}`)
  } else {
    const outcome = runCostCriteria()
    if (outcome.ok) console.log(outcome.report)
    else printStderr(outcome.report)
    process.exit(outcome.ok ? 0 : 1)
  }
}
