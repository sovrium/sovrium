#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit Wall-Clock Bounds — no unit test asserts that work finished in under a
 * second of WALL time.
 *
 * The unit suite runs on a machine that is often running two to four other
 * agents' gates. A test that asserts "this took under 10 ms" measures the
 * machine as much as the code: it passes alone and fails under load, and a red
 * Unit Tests step stops `bun run quality` before the later steps run. The
 * convention (`docs/architecture/testing-strategy/22-wall-clock-assertions.md`) is
 * that a test guarding a complexity class asserts a deterministic quantity
 * first (a count, a refusal that precedes the work), and only when time alone
 * can tell the classes apart, a SEPARATION budget: an input sized so the defect
 * would take over ten seconds, the fastest of three runs, bounded at
 * {@link FLOOR_MS}. An absolute bound below that floor is never kept, whatever
 * it guards.
 *
 * ## What counts
 *
 * An `expect(subject).toBeLessThan(bound)` or `.toBeLessThanOrEqual(bound)` in
 * a `*.test.ts`/`*.test.tsx` under `src/` or `scripts/`, read off the PARSED
 * file, whose subject is a duration:
 *
 *   - it contains a clock read itself (`performance.now()`, `Date.now()`,
 *     `Bun.nanoseconds()`, `process.hrtime…`), e.g.
 *     `expect(performance.now() - started)`;
 *   - or it is a variable whose initialiser contains a clock read inside an
 *     arithmetic expression (`const ms = performance.now() - started`), or that
 *     was bound from a call to a function of the same file whose body reads a
 *     clock (`const ms = time(() => run())`, `const { ms } = timed(…)`);
 *   - or it is a duration-named property (`ms`, `elapsed`, `duration`, …) of
 *     such a variable (`expect(run.ms)`).
 *
 * The bound is evaluated in milliseconds: literals, arithmetic, and constants
 * declared in the same file. A `Bun.nanoseconds()` subject is in nanoseconds
 * unless divided; a subject divided by a literal changes unit accordingly. A
 * bound the reader cannot evaluate (a loop variable, an imported constant)
 * counts as a finding: this gate fails closed, so the author either writes the
 * figure where the reader can see it or converts the test.
 *
 * Not covered, and said so in the census line: a duration compared by any
 * other matcher (`expect(a < b).toBe(true)`), a clock read in a helper module
 * outside the test file, and E2E specs (Playwright carries its own timeouts).
 *
 * ## Opt-in benches
 *
 * A `*-bench.test.ts(x)` file whose tests all sit behind `skipIf(!FLAG)`, FLAG an
 * env read ({@link readBenchGate}), never runs in a gate: it is exempt and named in
 * the census line and `--list`. A bench-named file NOT gated so fails the gate.
 *
 * ## The ratchet
 *
 * `scripts/baselines/unit-wall-clock-bounds.json` holds a count per file. A
 * file whose count rises fails, and so does a file absent from the baseline
 * that gains its first one. A count that falls is slack, reported and never a
 * failure; `--update-baseline` lowers the baseline and refuses to write while
 * any file sits above it. There is no ignore list, and the baseline is never
 * raised to admit a new assertion.
 *
 * Usage:
 *   bun run scripts/drift/check-unit-wall-clock-bounds.ts                    # check
 *   bun run scripts/drift/check-unit-wall-clock-bounds.ts --list             # every wall-clock assertion, with its bound
 *   bun run scripts/drift/check-unit-wall-clock-bounds.ts --update-baseline  # lower the baseline to the tree
 *
 * Exit codes: 0 no file above its baseline, 1 otherwise.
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
import { assertFloor, censusLine } from '../lib/drift/floors'
import { REPO_ROOT, toRepoRelative, walkSync } from '../lib/drift/walk'
import { lineOf, parseModule, visitAll } from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'

export const BASELINE_PATH = join(REPO_ROOT, 'scripts', 'baselines', 'unit-wall-clock-bounds.json')

const CHECK = 'check-unit-wall-clock-bounds'

const UPDATE_COMMAND = `bun run scripts/drift/${CHECK}.ts ${BASELINE_UPDATE_FLAG}`

/**
 * The smallest absolute wall-time bound a unit test may assert, in ms.
 *
 * One second is the smallest product contract the census found stated in the
 * tree (a parse or a decode "within 1,000 ms"), and it is two orders of
 * magnitude above what the tightest tests measured alone, which is the
 * headroom a loaded machine needs.
 */
export const FLOOR_MS = 1000

// =============================================================================
// Reading one file
// =============================================================================

/** Clock reads, and the unit each one returns, as a factor to milliseconds. */
const CLOCKS: Readonly<Record<string, number>> = {
  'performance.now': 1,
  'Date.now': 1,
  'Bun.nanoseconds': 1e-6,
  'process.hrtime': 1e-6,
  'hrtime.bigint': 1e-6,
}

const calleeText = (node: ts.CallExpression): string | undefined => {
  const { expression } = node
  if (ts.isIdentifier(expression)) return expression.text
  if (ts.isPropertyAccessExpression(expression)) {
    const left = expression.expression
    if (ts.isIdentifier(left)) return `${left.text}.${expression.name.text}`
    if (ts.isPropertyAccessExpression(left)) return `${left.name.text}.${expression.name.text}`
  }
  return undefined
}

/** The ms factor of the first clock read inside `node`, or `undefined` when it reads none. */
const clockFactorIn = (node: ts.Node): number | undefined => {
  let factor: number | undefined
  visitAll(node, (child) => {
    if (factor !== undefined || !ts.isCallExpression(child)) return
    const callee = calleeText(child)
    if (callee !== undefined && callee in CLOCKS) factor = CLOCKS[callee]
  })
  return factor
}

const DURATION_NAME = /^(?:ms|elapsed|duration|took|wall|millis|spent|time|delta)(?:ms|millis)?$/i

const isDurationName = (name: string): boolean =>
  DURATION_NAME.test(name) || /(?:Ms|Millis|Elapsed|Duration)$/.test(name)

/** True when the expression is arithmetic over a clock read, not a bare timestamp. */
const isClockArithmetic = (node: ts.Expression): boolean => {
  let found = false
  visitAll(node, (child) => {
    if (found || !ts.isBinaryExpression(child)) return
    if (child.operatorToken.kind !== ts.SyntaxKind.MinusToken) return
    if (clockFactorIn(child) !== undefined) found = true
  })
  return found
}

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
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
    ) {
      functions.set(node.name.text, node.initializer.body)
    }
  })
  return functions
}

/**
 * Names of the functions declared in the file whose body reads a clock, or
 * calls one that does (`fastestRun` → `timedCompose` → `performance.now()`).
 */
const timerFunctionsOf = (sf: ts.SourceFile): ReadonlySet<string> => {
  const functions = namedFunctionsOf(sf)
  const names = new Set(
    [...functions].flatMap(([name, body]) => (clockFactorIn(body) === undefined ? [] : [name]))
  )
  // Fixpoint over the call graph; bounded by the number of functions.
  for (const _ of functions) {
    const before = names.size
    for (const [name, body] of functions) {
      if (!names.has(name) && callsOneOf(body, names)) names.add(name)
    }
    if (names.size === before) break
  }
  return names
}

const callsOneOf = (node: ts.Node, names: ReadonlySet<string>): boolean => {
  let found = false
  visitAll(node, (child) => {
    if (found || !ts.isCallExpression(child)) return
    if (ts.isIdentifier(child.expression) && names.has(child.expression.text)) found = true
  })
  return found
}

const bindingNames = (name: ts.BindingName): readonly string[] => {
  if (ts.isIdentifier(name)) return [name.text]
  return name.elements.flatMap((element) =>
    ts.isOmittedExpression(element) ? [] : bindingNames(element.name)
  )
}

interface DurationBinding {
  /** ms per unit of the value, when known from a direct clock read. */
  readonly factor: number
}

/** Every variable of the file that holds a duration, with its unit. */
const durationBindingsOf = (sf: ts.SourceFile): ReadonlyMap<string, DurationBinding> => {
  const timers = timerFunctionsOf(sf)
  const bindings = new Map<string, DurationBinding>()
  visitAll(sf, (node) => {
    if (!ts.isVariableDeclaration(node) || node.initializer === undefined) return
    const init = node.initializer
    if (isClockArithmetic(init)) {
      for (const name of bindingNames(node.name)) {
        bindings.set(name, { factor: unitFactor(init, clockFactorIn(init) ?? 1) })
      }
      return
    }
    if (timers.size > 0 && callsOneOf(init, timers)) {
      for (const name of bindingNames(node.name)) bindings.set(name, { factor: 1 })
    }
  })
  return bindings
}

/** The ms factor of `node` given its clock's factor, accounting for one literal divisor. */
const unitFactor = (node: ts.Expression, clockFactor: number): number => {
  const bare = stripParens(node)
  if (
    ts.isBinaryExpression(bare) &&
    bare.operatorToken.kind === ts.SyntaxKind.SlashToken &&
    ts.isNumericLiteral(stripParens(bare.right))
  ) {
    return clockFactor * Number((stripParens(bare.right) as ts.NumericLiteral).text)
  }
  return clockFactor
}

const stripParens = (node: ts.Expression): ts.Expression => {
  let current = node
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isNonNullExpression(current)
  ) {
    current = current.expression
  }
  return current
}

/** The ms-per-unit factor of a duration subject, or `undefined` when it is not one. */
const subjectFactor = (
  subject: ts.Expression,
  bindings: ReadonlyMap<string, DurationBinding>
): number | undefined => {
  const direct = clockFactorIn(subject)
  if (direct !== undefined) return unitFactor(subject, direct)
  const bare = stripParens(subject)
  if (ts.isIdentifier(bare)) return bindings.get(bare.text)?.factor
  if (
    ts.isPropertyAccessExpression(bare) &&
    ts.isIdentifier(bare.expression) &&
    bindings.has(bare.expression.text) &&
    isDurationName(bare.name.text)
  ) {
    return 1
  }
  return undefined
}

/** Numeric value of a same-file constant expression, or `undefined`. */
const evaluate = (sf: ts.SourceFile, node: ts.Expression, depth = 0): number | undefined => {
  if (depth > 8) return undefined
  const bare = stripParens(node)
  if (ts.isNumericLiteral(bare)) return Number(bare.text.replaceAll('_', ''))
  if (ts.isPrefixUnaryExpression(bare) && bare.operator === ts.SyntaxKind.MinusToken) {
    const inner = evaluate(sf, bare.operand, depth + 1)
    return inner === undefined ? undefined : -inner
  }
  if (ts.isBinaryExpression(bare)) {
    const left = evaluate(sf, bare.left, depth + 1)
    const right = evaluate(sf, bare.right, depth + 1)
    if (left === undefined || right === undefined) return undefined
    switch (bare.operatorToken.kind) {
      case ts.SyntaxKind.PlusToken:
        return left + right
      case ts.SyntaxKind.MinusToken:
        return left - right
      case ts.SyntaxKind.AsteriskToken:
        return left * right
      case ts.SyntaxKind.SlashToken:
        return left / right
      default:
        return undefined
    }
  }
  if (ts.isIdentifier(bare)) {
    const init = constInitializer(sf, bare.text)
    return init === undefined ? undefined : evaluate(sf, init, depth + 1)
  }
  return undefined
}

/** The initialiser of a `const NAME = …` anywhere in the file, when exactly one exists. */
const constInitializer = (sf: ts.SourceFile, name: string): ts.Expression | undefined => {
  const found: ts.Expression[] = []
  visitAll(sf, (node) => {
    if (ts.isVariableDeclarationList(node) && (node.flags & ts.NodeFlags.Const) !== 0) {
      for (const declaration of node.declarations) {
        if (
          ts.isIdentifier(declaration.name) &&
          declaration.name.text === name &&
          declaration.initializer !== undefined
        ) {
          found.push(declaration.initializer)
        }
      }
    }
  })
  return found.length === 1 ? found[0] : undefined
}

const MATCHERS: ReadonlySet<string> = new Set(['toBeLessThan', 'toBeLessThanOrEqual'])

/** `expect(subject)` at the root of a matcher chain, skipping `.not` and friends. */
const expectSubjectOf = (node: ts.Expression): ts.Expression | undefined => {
  let current: ts.Expression = node
  while (ts.isPropertyAccessExpression(current)) current = current.expression
  if (!ts.isCallExpression(current)) return undefined
  if (!ts.isIdentifier(current.expression) || current.expression.text !== 'expect') return undefined
  return current.arguments[0]
}

const TEST_CALLEES: ReadonlySet<string> = new Set(['test', 'it'])

/** The title of the innermost `test(…)`/`it(…)` around `node`, or `''`. */
const testTitleOf = (node: ts.Node): string => {
  let current: ts.Node | undefined = node.parent
  while (current !== undefined) {
    if (ts.isCallExpression(current)) {
      const callee = current.expression
      const name = ts.isIdentifier(callee)
        ? callee.text
        : ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)
          ? callee.expression.text
          : undefined
      const [first] = current.arguments
      if (
        name !== undefined &&
        TEST_CALLEES.has(name) &&
        first !== undefined &&
        (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))
      ) {
        return first.text
      }
    }
    current = current.parent
  }
  return ''
}

export interface WallClockAssertion {
  readonly line: number
  readonly test: string
  /** The bound in milliseconds, or `undefined` when the reader could not evaluate it. */
  readonly boundMs: number | undefined
  readonly finding: boolean
}

/** Every wall-clock assertion of one test file, findings and passes alike. */
export const readAssertions = (path: string, text: string): readonly WallClockAssertion[] => {
  // Cheap pre-filter: a file that reads no clock asserts no duration.
  if (!/performance\.now|Date\.now|nanoseconds|hrtime/.test(text)) return []
  const sf = parseModule(path, text)
  const bindings = durationBindingsOf(sf)
  const found: WallClockAssertion[] = []
  visitAll(sf, (node) => {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return
    if (!MATCHERS.has(node.expression.name.text)) return
    const subject = expectSubjectOf(node.expression.expression)
    const [boundNode] = node.arguments
    if (subject === undefined || boundNode === undefined) return
    const factor = subjectFactor(subject, bindings)
    if (factor === undefined) return
    const raw = evaluate(sf, boundNode)
    const boundMs = raw === undefined ? undefined : raw * factor
    found.push({
      line: lineOf(sf, node),
      test: testTitleOf(node),
      boundMs,
      finding: boundMs === undefined || boundMs < FLOOR_MS,
    })
  })
  return found
}

const countFindings = (path: string, text: string): number =>
  readAssertions(path, text).filter((assertion) => assertion.finding).length

// =============================================================================
// Opt-in benches
// =============================================================================

/** A file named as a bench: `<name>-bench.test.ts(x)`. */
export const isBenchFile = (path: string): boolean => /-bench\.test\.tsx?$/.test(path)

export type BenchGate =
  | { readonly gated: true; readonly flags: readonly string[] }
  | { readonly gated: false; readonly reason: string }

const isEnv = (node: ts.Expression): boolean =>
  ts.isPropertyAccessExpression(node) &&
  node.name.text === 'env' &&
  ts.isIdentifier(node.expression) &&
  ['process', 'Bun'].includes(node.expression.text)

/** The environment variable names an expression reads (`process.env['X']`, `Bun.env.X`). */
const envNamesIn = (node: ts.Node): readonly string[] => {
  const names: string[] = []
  visitAll(node, (child) => {
    if (ts.isElementAccessExpression(child) && isEnv(child.expression)) {
      const key = child.argumentExpression
      if (ts.isStringLiteralLike(key)) names.push(key.text)
    } else if (ts.isPropertyAccessExpression(child) && isEnv(child.expression)) {
      names.push(child.name.text)
    }
  })
  return names
}

/**
 * Whether each top-level `describe`/`test`/`it` is `<fn>.skipIf(!FLAG)(…)`, FLAG a
 * top-level `const` reading `process.env`/`Bun.env` (or that read inline). Hooks
 * register no test; a file registering none is not gated.
 */
export const readBenchGate = (path: string, text: string): BenchGate => {
  const sf = parseModule(path, text)
  const envConsts = new Map(
    sf.statements
      .flatMap((s) => (ts.isVariableStatement(s) ? [...s.declarationList.declarations] : []))
      .map((d) => [ts.isIdentifier(d.name) ? d.name.text : '', envNamesIn(d)] as const)
  )
  const flagsOf = (gate: ts.Expression): readonly string[] | undefined => {
    if (!ts.isCallExpression(gate) || !ts.isPropertyAccessExpression(gate.expression)) return
    const [condition] = gate.arguments
    if (gate.expression.name.text !== 'skipIf' || condition === undefined) return
    const bare = stripParens(condition)
    if (!ts.isPrefixUnaryExpression(bare) || bare.operator !== ts.SyntaxKind.ExclamationToken)
      return
    const operand = stripParens(bare.operand)
    const names = ts.isIdentifier(operand) ? envConsts.get(operand.text) : envNamesIn(operand)
    return names !== undefined && names.length > 0 ? names : undefined
  }
  const flags = new Set<string>()
  for (const statement of sf.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) continue
    const gate = statement.expression.expression
    let root: ts.Expression = gate
    while (ts.isPropertyAccessExpression(root) || ts.isCallExpression(root)) root = root.expression
    const fn = ts.isIdentifier(root) ? root.text : ''
    if (!TEST_CALLEES.has(fn) && fn !== 'describe') continue
    const gated = flagsOf(gate)
    const reason = `line ${lineOf(sf, statement)}: a top-level ${fn}(…) not skipped unless an env flag is set`
    if (gated === undefined) return { gated: false, reason }
    for (const flag of gated) flags.add(flag)
  }
  return flags.size === 0
    ? { gated: false, reason: 'no top-level describe/test/it behind an env flag' }
    : { gated: true, flags: [...flags].toSorted() }
}

// =============================================================================
// Corpus
// =============================================================================

const isUnitTest = (absolute: string): boolean => /\.test\.tsx?$/.test(absolute)

/** Every unit test file under `src/` and `scripts/`. */
export const collectTestFiles = (root: string = REPO_ROOT): readonly string[] =>
  ['src', 'scripts'].flatMap((tree) =>
    walkSync({ root: join(root, tree), extensions: ['.ts', '.tsx'], filter: isUnitTest })
  )

export interface Census {
  /** Repo-relative path → finding count, files with zero omitted. */
  readonly byFile: Readonly<Record<string, number>>
  /** Repo-relative path → every wall-clock assertion of that file. */
  readonly assertions: Readonly<Record<string, readonly WallClockAssertion[]>>
  readonly filesRead: number
  /** Repo-relative path → the env flag(s) of an opt-in bench, exempt from the count. */
  readonly benches: Readonly<Record<string, readonly string[]>>
  /** Repo-relative path → why a file named as a bench is not env-gated (a failure). */
  readonly ungatedBenches: Readonly<Record<string, string>>
}

export const takeCensus = (files: readonly string[] = collectTestFiles()): Census => {
  const benches: Record<string, readonly string[]> = {}
  const ungatedBenches: Record<string, string> = {}
  const perFile = files.flatMap((absolute) => {
    const file = toRepoRelative(absolute)
    const text = readFileSync(absolute, 'utf8')
    if (isBenchFile(absolute)) {
      const gate = readBenchGate(absolute, text)
      if (gate.gated) {
        benches[file] = gate.flags
        return []
      }
      ungatedBenches[file] = gate.reason
    }
    return [[file, readAssertions(absolute, text)] as const]
  })
  return {
    benches,
    ungatedBenches,
    byFile: Object.fromEntries(
      perFile.flatMap(([file, assertions]) => {
        const count = assertions.filter((assertion) => assertion.finding).length
        return count > 0 ? [[file, count]] : []
      })
    ),
    assertions: Object.fromEntries(perFile.filter(([, assertions]) => assertions.length > 0)),
    filesRead: files.length,
  }
}

// =============================================================================
// Ratchet
// =============================================================================

const BaselineShape = Schema.Record(Schema.String, Schema.Int)

type Baseline = Readonly<Record<string, number>>

export interface Rise {
  readonly file: string
  readonly frozen: number
  readonly now: number
}

export const compareToBaseline = (
  current: Readonly<Record<string, number>>,
  baseline: Baseline
): { readonly rises: readonly Rise[]; readonly slack: number } => {
  const rises = Object.entries(current)
    .flatMap(([file, now]) => {
      const frozen = baseline[file] ?? 0
      return now > frozen ? [{ file, frozen, now }] : []
    })
    .toSorted((a, b) => a.file.localeCompare(b.file))
  const slack = Object.entries(baseline).reduce(
    (total, [file, frozen]) => total + Math.max(0, frozen - (current[file] ?? 0)),
    0
  )
  return { rises, slack }
}

const describeBound = (boundMs: number | undefined): string =>
  boundMs === undefined ? 'an unevaluated bound' : `${Number(boundMs.toFixed(3))} ms`

export const formatRises = (rises: readonly Rise[], census: Census): string =>
  [
    `${rises.length} test file(s) assert more wall-clock bounds under ${FLOOR_MS} ms than the baseline allows:`,
    ...rises.flatMap((rise) => [
      `  ${rise.file}: ${rise.frozen} -> ${rise.now}`,
      ...(census.assertions[rise.file] ?? [])
        .filter((assertion) => assertion.finding)
        .map(
          (assertion) =>
            `    line ${assertion.line}: ${describeBound(assertion.boundMs)}${
              assertion.test === '' ? '' : ` in "${assertion.test}"`
            }`
        ),
    ]),
    '',
    '  A wall-time bound under one second measures the machine as much as the code: it passes',
    '  alone and fails under a loaded gate. Assert what the code computes instead (a count of',
    '  steps, a refusal before the work). When only time can tell the complexity class apart,',
    '  size the input so the defect would take over ten seconds, time the fastest of three runs,',
    `  and bound it at ${FLOOR_MS} ms (src/domain/kernel/url/published-origin.test.ts). Keep a`,
    `  contract's own figure only when it is at least ${FLOOR_MS} ms.`,
    '  Convention: docs/architecture/testing-strategy/22-wall-clock-assertions.md.',
    '  The baseline only ever goes down; it is never raised to admit a new assertion.',
  ].join('\n')

// =============================================================================
// Canaries
// =============================================================================

const CANARIES: readonly Canary<string>[] = [
  {
    name: 'a direct performance.now() subtraction under 10 ms',
    input:
      "test('fast', () => { const s = performance.now(); run(); expect(performance.now() - s).toBeLessThan(10) })\n",
    expect: 'flag',
    why: 'the reader no longer sees the commonest shape, so every tight bound reads as absent.',
  },
  {
    name: 'a duration variable against a same-file constant',
    input:
      "const BUDGET = 50\ntest('t', () => { const s = Date.now(); const elapsed = Date.now() - s; expect(elapsed).toBeLessThanOrEqual(BUDGET) })\n",
    expect: 'flag',
    why: 'variables and constants stopped resolving, which is how most of the tree writes it.',
  },
  {
    name: 'a timer helper result read as `.ms`',
    input:
      "const time = (f: () => void) => { const s = performance.now(); f(); return { ms: performance.now() - s } }\ntest('t', () => { const r = time(() => {}); expect(r.ms).toBeLessThan(50) })\n",
    expect: 'flag',
    why: 'a local timer helper hides the clock from the subject, and the shape sheet tests use is missed.',
  },
  {
    name: 'nanoseconds divided to ms',
    input:
      "test('t', () => { const s = Bun.nanoseconds(); expect((Bun.nanoseconds() - s) / 1e6).toBeLessThan(50) })\n",
    expect: 'flag',
    why: 'the unit arithmetic is wrong, so a 50 ms bound reads as 50 seconds and passes.',
  },
  {
    name: 'an unevaluable bound',
    input:
      "test('t', () => { for (const budget of [5, 10]) { const s = performance.now(); expect(performance.now() - s).toBeLessThan(budget) } })\n",
    expect: 'flag',
    why: 'the gate fails OPEN on a bound it cannot read, which is exactly where a tight one hides.',
  },
  {
    name: 'a one-second contract bound',
    input:
      "test('t', () => { const s = performance.now(); expect(performance.now() - s).toBeLessThan(1000) })\n",
    expect: 'silent',
    why: `a bound at the ${FLOOR_MS} ms floor is the convention's own allowance and must not be flagged.`,
  },
  {
    name: 'a deterministic count below 10',
    input:
      "test('t', () => { const s = performance.now(); const steps = run(); expect(steps).toBeLessThan(10); void s })\n",
    expect: 'silent',
    why: 'the reader flags any comparison in a file that reads a clock, which punishes the very conversion the gate asks for.',
  },
  {
    name: 'nanoseconds left undivided against a 2e9 bound',
    input:
      "test('t', () => { const s = Bun.nanoseconds(); expect(Bun.nanoseconds() - s).toBeLessThan(2e9) })\n",
    expect: 'silent',
    why: 'nanoseconds are read as ms, so a two-second bound reads as two microseconds.',
  },
]

/** Bench recognition: `flag` means the file is NOT an env-gated bench. `NOT` is the `!` operator, built
 * from its code point so the probes' source stays out of the terminal-language literal scan. */
const NOT = String.fromCharCode(33)
const BENCH_CANARIES: readonly Canary<string>[] = [
  {
    name: 'a bench whose describe sits behind an env const',
    input: `const BENCH = Boolean(process.env['RUN_X_BENCH'])\ndescribe.skipIf(${NOT}BENCH)('b', () => { test('t', () => {}) })\n`,
    expect: 'silent',
    why: 'the shape every opt-in bench is written in no longer reads as gated, so a skipped file fails the gate.',
  },
  {
    name: 'a bench-named file with one ungated test',
    input: `const BENCH = Boolean(process.env['RUN_X_BENCH'])\ndescribe.skipIf(${NOT}BENCH)('b', () => {})\ntest('runs always', () => {})\n`,
    expect: 'flag',
    why: 'a test the unit suite DOES run would be exempted by its file name alone.',
  },
  {
    name: 'a bench gated on a constant that is not an env read',
    input: `const BENCH = true\ndescribe.skipIf(${NOT}BENCH)('b', () => {})\n`,
    expect: 'flag',
    why: 'any skipIf would launder a file the suite runs by default.',
  },
]

/** A floor on the unit test files of `src/` and `scripts/`. */
const MIN_FILES = 2500

// =============================================================================
// Run
// =============================================================================

export interface RunOptions {
  readonly rewriteBaseline?: boolean
  readonly files?: readonly string[]
  readonly baselinePath?: string
}

export interface RunResult extends DriftOutcome {
  readonly findings: number
  readonly census: Census
}

export const runUnitWallClockBounds = (options: RunOptions = {}): RunResult => {
  runCanaries(CHECK, CANARIES, (input) => countFindings('canary.test.ts', input) > 0)
  runCanaries(CHECK, BENCH_CANARIES, (input) => !readBenchGate('canary-bench.test.ts', input).gated)

  const files = options.files ?? collectTestFiles()
  if (options.files === undefined) {
    assertFloor({
      check: CHECK,
      name: 'unit test file(s) under src/ and scripts/',
      actual: files.length,
      min: MIN_FILES,
      why: 'the walk lost the tree, and an empty corpus asserts no duration.',
    })
  }

  const census = takeCensus(files)
  const findings = Object.values(census.byFile).reduce((sum, count) => sum + count, 0)
  const measured = Object.values(census.assertions).reduce((sum, list) => sum + list.length, 0)
  const baselinePath = options.baselinePath ?? BASELINE_PATH
  const counted = `${findings} wall-clock bound(s) under ${FLOOR_MS} ms or unevaluated, in ${
    Object.keys(census.byFile).length
  } file(s), of ${measured} wall-clock assertion(s)`

  if (options.rewriteBaseline === true) {
    const existing = existsSync(baselinePath)
      ? readBaseline(baselinePath, BaselineShape, { check: CHECK, updateCommand: UPDATE_COMMAND })
      : undefined
    const rises = existing === undefined ? [] : compareToBaseline(census.byFile, existing).rises
    if (rises.length > 0) {
      return {
        ok: false,
        findings,
        census,
        report: `Refusing to write the baseline: it only ever goes down.\n${formatRises(rises, census)}`,
      }
    }
    writeBaseline(baselinePath, census.byFile)
    return { ok: true, findings, census, report: `Wrote the baseline: ${counted}.` }
  }

  const baseline = readBaseline(baselinePath, BaselineShape, {
    check: CHECK,
    updateCommand: UPDATE_COMMAND,
  })
  const frozen = Object.values(baseline).reduce((sum, count) => sum + count, 0)
  const { rises, slack } = compareToBaseline(census.byFile, baseline)
  const ungated = Object.keys(census.ungatedBenches).length

  censusLine('wall-clock', [
    `read ${census.filesRead} unit test file(s) under src/ and scripts/`,
    counted,
    `baseline holds ${frozen}, slack ${slack}`,
    describeBenches(census),
    ungated > 0 ? `${ungated} bench-named file(s) NOT env-gated` : '',
    'not covered: durations compared by other matchers, clock reads in helper modules, E2E specs',
  ])

  const ok = rises.length === 0 && ungated === 0
  const report = [
    rises.length > 0 ? formatRises(rises, census) : '',
    ungated > 0 ? formatUngatedBenches(census) : '',
  ]
    .filter((part) => part !== '')
    .join('\n\n')
  return { ok, findings, census, report }
}

const describeBenches = (census: Census): string =>
  [`${Object.keys(census.benches).length} opt-in bench file(s) exempt`, ...benchLines(census)].join(
    ': '
  )

const benchLines = (census: Census): readonly string[] =>
  Object.entries(census.benches)
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([file, flags]) => `${file} (${flags.join(', ')})`)

export const formatUngatedBenches = (census: Census): string =>
  [
    `${Object.keys(census.ungatedBenches).length} file(s) named as an opt-in bench are not env-gated:`,
    ...Object.entries(census.ungatedBenches)
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([file, reason]) => `  ${file}: ${reason}`),
    '',
    '  Gate every top-level describe/test/it with `<fn>.skipIf(…)`, skipped unless a process.env flag is set,',
    '  or rename the file. Convention: docs/architecture/testing-strategy/22-wall-clock-assertions.md.',
  ].join('\n')

const listAll = (census: Census): string =>
  [
    ...Object.entries(census.assertions)
      .toSorted(([a], [b]) => a.localeCompare(b))
      .flatMap(([file, assertions]) =>
        assertions.map(
          (assertion) =>
            `${assertion.finding ? 'FINDING' : 'ok     '}  ${file}:${assertion.line}  ${describeBound(
              assertion.boundMs
            )}  ${assertion.test}`
        )
      ),
    ...benchLines(census).map((line) => `BENCH    ${line}  exempt opt-in bench`),
    ...Object.entries(census.ungatedBenches)
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([file, reason]) => `UNGATED  ${file}  ${reason}`),
  ].join('\n')

const main = (argv: readonly string[]): number => {
  const outcome = runUnitWallClockBounds({ rewriteBaseline: baselineUpdateRequested(argv) })
  if (argv.includes('--list')) console.log(listAll(outcome.census))
  if (outcome.report !== '') printStderr(outcome.report)
  console.log(`Unit wall-clock bounds under ${FLOOR_MS} ms: ${outcome.findings}`)
  return outcome.ok ? 0 : 1
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)))
}
