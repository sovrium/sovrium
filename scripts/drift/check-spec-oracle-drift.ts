#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Mutation-without-oracle census — REPORT-ONLY.
 *
 * WHAT IT ASKS
 * ------------
 * For every top-level `test(...)` block in `specs/`: does this test CHANGE
 * something and then check nothing that could have changed?
 *
 * A test that issues `POST` / `PATCH` / `PUT` / `DELETE` and then asserts only
 * on the mutation's own HTTP response has verified that the API accepted the
 * request. It has NOT verified that anything happened. The row may never have
 * been written, the file may never have landed in the bucket, the webhook may
 * never have fired — and the test is green either way. That is the same
 * false-green family as `Permission Evaluator Drift` and `Component Renderer
 * Drift`, one surface over: there the subject is inert, here the OBSERVATION is
 * missing.
 *
 * WHY A DRIFT CHECK AND NOT A LINT RULE
 * -------------------------------------
 * The complement of `sovrium/no-vacuous-assertion`, and split from it on a
 * principle rather than for convenience. That rule's predicates are decidable
 * from a single assertion, so ESLint can answer them at the keystroke. This
 * question is about the SHAPE OF A WHOLE TEST — what it did versus what it
 * looked at — and its answer is only meaningful as a corpus census, because the
 * interesting output is the trend across ~960 files, not one file's verdict.
 *
 * WHY REPORT-ONLY
 * ---------------
 * The precedent is `Island Props Forwarding` and `Docs Property Demo Drift`.
 * The population is large (see the census this prints) and a real fraction of
 * it is LEGITIMATE: an automation action whose whole effect is a computed
 * result genuinely has no external oracle — the run output IS the effect. A
 * check that fails on those would be routed around with a skip flag within a
 * week, and a skipped check measures nothing.
 *
 * So a finding returns `ok: true`. What still FAILS is everything that can
 * detect this check's own breakage:
 *
 *   - four population floors, so a detector that silently stops matching (a
 *     fixture rename, a helper moved behind a wrapper) fails loudly instead of
 *     reporting a clean corpus;
 *   - two canary fixtures, one that MUST be flagged and one that MUST NOT, so
 *     an inverted or short-circuited classifier cannot pass;
 *   - any parse or read error, via the fail-closed `AstLookupError` contract of
 *     `scripts/lib/ts-ast-reader.ts`.
 *
 * A green run here means "the classifier still works and here is the number".
 * It has never meant "every mutating test has an oracle".
 */

import { readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { hasTopLevelAlternation } from '../../eslint/rules/no-vacuous-assertion'
import { type Canary, runCanaries as runKitCanaries } from '../lib/drift/canaries'
import { assertFloor, assertFloors } from '../lib/drift/floors'
import { walkSync } from '../lib/drift/walk'
import { parseModule } from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'

const REPO_ROOT = join(import.meta.dir, '..', '..')
const SPECS_DIR = 'specs'

// =============================================================================
// Floors — an empty corpus must never read as a clean one
// =============================================================================

/**
 * Below any of these the check FAILS rather than reporting zero findings.
 *
 * Set well under the real counts, so ordinary suite churn does not trip them,
 * but a detector that stops matching entirely does. Re-measure before changing
 * one; a floor invented rather than observed is a floor that cannot catch
 * anything.
 */
const MIN_SPEC_FILES = 700
const MIN_TEST_BLOCKS = 6000
const MIN_MUTATING_TESTS = 1600
const MIN_TESTS_WITH_ORACLE = 4300

/** Printed on EVERY run, pass or fail. A limit nobody reads is not a limit. */
const SCOPE_NOTES: readonly string[] = [
  "an assertion on the MUTATION's own response (`expect(res.status()).toBe(201)`) is deliberately NOT counted as an oracle — a 2xx says the API accepted the request, not that anything persisted; that gap is the whole point of this census",
  'presence of an oracle is not CORRECTNESS — a test that queries the database and then asserts something vacuous counts as having an oracle here, and is caught (if at all) by `sovrium/no-vacuous-assertion` instead',
  'detection is name-based and single-file: a mutation or an oracle reached through a locally-defined helper, a page-object method, or a re-exported fixture wrapper is invisible, so the real mutating population is a floor, not a total',
  'legitimate no-oracle tests exist and are counted as findings — a pure-computation automation action whose run output IS the effect has nothing external to observe; this is why the check is REPORT-ONLY',
]

// =============================================================================
// Vocabulary
// =============================================================================

/** HTTP verbs whose request changes server state. */
const MUTATION_METHODS = new Set(['post', 'patch', 'put', 'delete'])

/** `executeQuery(...)` — a direct read of the database after the fact. */
const DATABASE_ORACLES = new Set(['executeQuery'])

/**
 * Receivers whose `.get(...)` is a follow-up HTTP READ.
 *
 * Name-gated because `.get(` is also `Map.get`, `URLSearchParams.get`, and
 * `headers.get` — none of which observe anything about server state.
 */
const HTTP_RECEIVER = /^(?:request|api|apiContext|context|client|http)$/i

/** Non-HTTP side channels whose inspection observes a real effect. */
const SIDE_CHANNEL_ORACLE = /^(?:storage|bucket|s3|webhook|webhooks|mailpit|mailbox|inbox)$/i

/**
 * Playwright assertion matchers — an assertion against rendered DOM observes
 * an effect the mutation had on the application, not on the response object.
 *
 * `toHaveScreenshot` and `toMatchAriaSnapshot` may match nothing. They are
 * listed deliberately: a matcher name is only ever tested for membership,
 * never counted, so a class that matches zero times cannot make this census
 * fail. The four population floors above are on spec files, test blocks,
 * mutating tests and tests-with-an-oracle, none of which is snapshot-specific;
 * the two canaries assert on a POST plus an `executeQuery` read, so neither
 * goes stale either. Contract:
 * docs/architecture/testing-strategy/19-per-platform-snapshots.md.
 */
const LOCATOR_MATCHERS = new Set([
  'toBeAttached',
  'toBeChecked',
  'toBeDisabled',
  'toBeEditable',
  'toBeEnabled',
  'toBeFocused',
  'toBeHidden',
  'toBeInViewport',
  'toBeVisible',
  'toContainText',
  'toHaveAttribute',
  'toHaveClass',
  'toHaveCount',
  'toHaveCSS',
  'toHaveId',
  'toHaveScreenshot',
  'toHaveText',
  'toHaveTitle',
  'toHaveURL',
  'toHaveValue',
  'toMatchAriaSnapshot',
])

// =============================================================================
// Extraction — pure, exported, unit-tested
// =============================================================================

/** One classified top-level test block. */
export interface TestBlock {
  readonly title: string
  readonly line: number
  readonly mutates: boolean
  readonly hasOracle: boolean
  /** True for `test.fixme(...)` — unimplemented BY DESIGN, never a finding. */
  readonly isFixme: boolean
}

/** The dotted name of a call's callee, e.g. `request.post` or `test.fixme`. */
const calleeName = (node: ts.CallExpression): string | undefined => {
  const { expression } = node
  if (ts.isIdentifier(expression)) return expression.text
  if (ts.isPropertyAccessExpression(expression)) {
    const receiver = expression.expression
    const receiverName = ts.isIdentifier(receiver)
      ? receiver.text
      : ts.isPropertyAccessExpression(receiver)
        ? receiver.name.text
        : undefined
    return receiverName === undefined
      ? expression.name.text
      : `${receiverName}.${expression.name.text}`
  }
  return undefined
}

/** True when the call issues a state-changing HTTP request. */
export const isMutationCall = (node: ts.CallExpression): boolean => {
  const name = calleeName(node)
  if (name === undefined) return false
  const [receiver, method] = name.includes('.') ? name.split('.') : [undefined, name]
  return (
    method !== undefined &&
    MUTATION_METHODS.has(method.toLowerCase()) &&
    receiver !== undefined &&
    HTTP_RECEIVER.test(receiver)
  )
}

/**
 * True when the node is `method: 'POST'` (or PATCH/PUT/DELETE) inside a
 * `fetch`-style options object — the other spelling of a mutating request.
 */
export const isMutationMethodProperty = (node: ts.Node): boolean => {
  if (!ts.isPropertyAssignment(node)) return false
  const key = ts.isIdentifier(node.name)
    ? node.name.text
    : ts.isStringLiteral(node.name)
      ? node.name.text
      : undefined
  if (key !== 'method') return false
  const value = node.initializer
  return ts.isStringLiteral(value) && MUTATION_METHODS.has(value.text.toLowerCase())
}

/** True when the call observes an effect somewhere other than the response. */
export const isOracleCall = (node: ts.CallExpression): boolean => {
  const name = calleeName(node)
  if (name === undefined) return false

  if (DATABASE_ORACLES.has(name)) return true

  const [receiver, method] = name.includes('.') ? name.split('.') : [undefined, name]
  if (method === undefined) return false

  // Follow-up read: request.get(...)
  if (method.toLowerCase() === 'get' && receiver !== undefined && HTTP_RECEIVER.test(receiver)) {
    return true
  }
  // Side channel: storage.download(...), webhook.received(...), mailpit.latest()
  if (receiver !== undefined && SIDE_CHANNEL_ORACLE.test(receiver)) return true
  // Rendered DOM: expect(locator).toBeVisible()
  if (LOCATOR_MATCHERS.has(method)) return true

  return false
}

/** The static string title of a `test('…', fn)` call, if it has one. */
const testTitle = (node: ts.CallExpression): string | undefined => {
  const first = node.arguments[0]
  if (!first) return undefined
  if (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first)) return first.text
  return undefined
}

/**
 * Classify every top-level `test(...)` block in one spec file.
 *
 * `test.step(...)` bodies are INCLUDED in their parent test's evidence rather
 * than counted separately: a step that mutates and a later step that queries
 * the database together form one coherent test, and splitting them would
 * report a false finding on every well-written multi-step spec.
 */
export const classifyTestBlocks = (sourceFile: ts.SourceFile): readonly TestBlock[] => {
  const blocks: TestBlock[] = []

  const scanBody = (body: ts.Node): { mutates: boolean; hasOracle: boolean } => {
    let mutates = false
    let hasOracle = false
    const walk = (node: ts.Node): void => {
      if (ts.isCallExpression(node)) {
        if (!mutates && isMutationCall(node)) mutates = true
        if (!hasOracle && isOracleCall(node)) hasOracle = true
      } else if (!mutates && isMutationMethodProperty(node)) {
        mutates = true
      }
      node.forEachChild(walk)
    }
    walk(body)
    return { mutates, hasOracle }
  }

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const name = calleeName(node)
      const isTest = name === 'test' || name === 'test.fixme' || name === 'test.only'
      if (isTest) {
        const title = testTitle(node)
        const callback = node.arguments.find(
          (argument) => ts.isArrowFunction(argument) || ts.isFunctionExpression(argument)
        )
        if (title !== undefined && callback !== undefined) {
          const { mutates, hasOracle } = scanBody(callback)
          blocks.push({
            title,
            line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
            mutates,
            hasOracle,
            isFixme: name === 'test.fixme',
          })
          // Do not descend: nested `test(` inside a test body is not a thing,
          // and descending would double-count a block's own callback.
          return
        }
      }
    }
    node.forEachChild(visit)
  }

  visit(sourceFile)
  return blocks
}

/** Count `toMatch(/…|…/)` assertions whose alternation sits at depth zero. */
export const countTopLevelAlternations = (sourceFile: ts.SourceFile): number => {
  let count = 0
  const walk = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'toMatch'
    ) {
      const argument = node.arguments[0]
      if (argument && ts.isRegularExpressionLiteral(argument)) {
        // `/source/flags` -> source
        const { text } = argument
        const lastSlash = text.lastIndexOf('/')
        const source = lastSlash > 0 ? text.slice(1, lastSlash) : text
        if (hasTopLevelAlternation(source)) count += 1
      }
    }
    node.forEachChild(walk)
  }
  walk(sourceFile)
  return count
}

// =============================================================================
// Canaries — an inverted classifier must not pass
// =============================================================================

const CANARY_FLAGGED = `
import { test, expect } from '@playwright/test'
test('mutates and checks only the response', async ({ request }) => {
  const res = await request.post('/api/tables/x/records', { data: { a: 1 } })
  expect(res.status()).toBe(201)
})
`

const CANARY_CLEAN = `
import { test, expect } from '@playwright/test'
test('mutates and then observes the effect', async ({ request }) => {
  const res = await request.post('/api/tables/x/records', { data: { a: 1 } })
  expect(res.status()).toBe(201)
  const rows = await executeQuery('SELECT a FROM x')
  expect(rows.rowCount).toBe(1)
})
`

const CANARIES: readonly Canary<string>[] = [
  {
    name: 'mutates and checks only the response',
    input: CANARY_FLAGGED,
    expect: 'flag',
    why:
      'A POST asserting only its own response was not classified as mutation-without-oracle. ' +
      'The classifier is broken; every "clean" result below is meaningless.',
  },
  {
    name: 'mutates and then observes the effect',
    input: CANARY_CLEAN,
    expect: 'silent',
    why:
      'A POST followed by an `executeQuery` assertion was not credited with an oracle. The ' +
      'classifier over-reports; the census below is inflated.',
  },
]

/** Would this source produce a mutation-without-oracle finding? Same predicate the corpus scan uses. */
const classifiesAsFinding = (source: string): boolean =>
  classifyTestBlocks(parseModule('canary.spec.ts', source)).some(
    (block) => block.mutates && !block.hasOracle && !block.isFixme
  )

/** Verify the classifier still answers both directions. Throws on failure. */
const runCanaries = (): void =>
  runKitCanaries('check-spec-oracle-drift', CANARIES, classifiesAsFinding)

// =============================================================================
// Corpus
// =============================================================================

const collectSpecFiles = (dir: string): readonly string[] =>
  walkSync({ root: dir, extensions: ['.spec.ts'] })

interface Finding {
  readonly file: string
  readonly line: number
  readonly title: string
}

// =============================================================================
// Orchestrator entry point
// =============================================================================

/** The census, plus the finding count the CLI shim needs for its exit code. */
export async function collectSpecOracleCensus(): Promise<{
  readonly outcome: DriftOutcome
  readonly findingCount: number
}> {
  runCanaries()

  const files = collectSpecFiles(join(REPO_ROOT, SPECS_DIR))
  assertFloor({
    check: 'check-spec-oracle-drift',
    name: 'spec file(s) scanned',
    actual: files.length,
    min: MIN_SPEC_FILES,
    why: 'A zero-finding census over an empty corpus reads as success and must not.',
  })

  const parsed = await Promise.all(
    files.map(async (file): Promise<[string, ts.SourceFile]> => [
      file,
      parseModule(file, await readFile(file, 'utf-8')),
    ])
  )

  const findings: Finding[] = []
  const filesWithFindings = new Set<string>()
  let totalBlocks = 0
  let mutatingBlocks = 0
  let blocksWithOracle = 0
  let alternations = 0

  for (const [file, sourceFile] of parsed) {
    alternations += countTopLevelAlternations(sourceFile)
    for (const block of classifyTestBlocks(sourceFile)) {
      totalBlocks += 1
      if (block.hasOracle) blocksWithOracle += 1
      if (!block.mutates) continue
      mutatingBlocks += 1
      if (block.isFixme || block.hasOracle) continue
      const relativePath = relative(REPO_ROOT, file)
      findings.push({ file: relativePath, line: block.line, title: block.title })
      filesWithFindings.add(relativePath)
    }
  }

  assertFloors([
    {
      check: 'check-spec-oracle-drift',
      name: 'test block(s) classified',
      actual: totalBlocks,
      min: MIN_TEST_BLOCKS,
      why: "The `test(…)` matcher no longer recognises this suite's test declarations.",
    },
    {
      check: 'check-spec-oracle-drift',
      name: 'test(s) classified as mutating',
      actual: mutatingBlocks,
      min: MIN_MUTATING_TESTS,
      why: 'The mutation detector has stopped matching — probably a fixture rename.',
    },
    {
      check: 'check-spec-oracle-drift',
      name: 'test(s) credited with an oracle',
      actual: blocksWithOracle,
      min: MIN_TESTS_WITH_ORACLE,
      why: 'The oracle detector has stopped matching, which would INFLATE every finding below.',
    },
  ])

  // Census — printed unconditionally, pass or fail.
  const lines: string[] = []
  lines.push('Spec Oracle Drift (REPORT-ONLY) — mutation without an observable oracle')
  lines.push('')
  lines.push(`  spec files scanned          ${files.length}`)
  lines.push(`  test blocks classified      ${totalBlocks}`)
  lines.push(`  ...that mutate state        ${mutatingBlocks}`)
  lines.push(`  ...that observe an effect   ${blocksWithOracle}`)
  lines.push(
    `  MUTATION WITHOUT ORACLE     ${findings.length} tests across ${filesWithFindings.size} files`
  )
  lines.push('')
  lines.push(
    `  companion census — \`toMatch\` regexes with a top-level alternation: ${alternations}`
  )
  lines.push('  (either half satisfies the match on its own; see `sovrium/no-vacuous-assertion`,')
  lines.push('   whose `reportRegexAlternation` option turns this into a lint error once triaged)')
  lines.push('')

  const byFile = new Map<string, Finding[]>()
  for (const finding of findings) {
    const bucket = byFile.get(finding.file) ?? []
    bucket.push(finding)
    byFile.set(finding.file, bucket)
  }
  const worst = [...byFile.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 15)
  if (worst.length > 0) {
    lines.push('  Heaviest files:')
    for (const [file, entries] of worst) {
      lines.push(`    ${String(entries.length).padStart(3)}  ${file}`)
    }
    lines.push('')
  }

  lines.push(`  Not covered: ${SCOPE_NOTES.join('; ')}.`)
  lines.push('')
  lines.push(
    '  REPORT-ONLY: findings do NOT fail this check. Its floors and canaries do — see the file header.'
  )

  // Findings never fail. Only the floors and canaries above can, and they throw.
  return { outcome: { ok: true, report: lines.join('\n') }, findingCount: findings.length }
}

/**
 * Orchestrator entry point (`scripts/quality/check-drift.ts`).
 *
 * Prints the census itself. `printReport` in the orchestrator surfaces the
 * `report` field only for FAILED checks, and this one returns `ok: true` by
 * design — so a census that did not self-print would be invisible inside
 * `bun run quality`, which is the one place it most needs to be seen. Same
 * mechanism as `check-island-props-forwarding.ts`.
 */
export async function runSpecOracleDrift(): Promise<DriftOutcome> {
  const { outcome } = await collectSpecOracleCensus()
  console.log(outcome.report)
  return outcome
}

// =============================================================================
// Standalone CLI shim
// =============================================================================

async function main(): Promise<void> {
  const { outcome, findingCount } = await collectSpecOracleCensus()
  console.log(outcome.report)
  // Exit 1 when there ARE findings, so a human running this directly gets a
  // non-zero signal. The orchestrator deliberately ignores it (`ok: true`);
  // only a thrown floor or canary failure reaches it as a failed check.
  if (findingCount > 0) process.exit(1)
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-spec-oracle-drift failed: ${message}`)
    process.exit(2)
  })
}
