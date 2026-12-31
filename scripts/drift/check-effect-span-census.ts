#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Effect Span Census.
 *
 * Every entry-point use-case carries an `Effect.withSpan`. A trace that starts at
 * the route and ends at the use-case boundary shows the shape of a request and
 * nothing about where its time went.
 *
 * WHAT FAILS
 * ----------
 *   1. **An unspanned export.** The gate proper: any Effect-returning
 *      export under the use-case tree that opens no span fails the build, and
 *      the report names the file. There is deliberately NO exemption list — one
 *      would fill up with exactly the use-cases worth tracing. An export that is
 *      genuinely an internal helper stops being exported instead.
 *   2. **The walk floor.** Fewer than {@link MIN_USE_CASE_FILES} files under
 *      `src/application/use-cases/` means the walk lost its root, and "0 of 0
 *      spanned" would read as a clean census for ever.
 *   3. **The corpus floor.** Fewer than {@link MIN_EFFECT_EXPORTS} detected
 *      Effect exports means the DETECTOR broke — an Effect version rename, a
 *      new declaration idiom — not that the tree emptied. A walk against the
 *      wrong AST tags does not throw, it descends nowhere and publishes a
 *      plausible smaller number.
 *   4. **The coverage ratchet.** `spanned` may never fall below the frozen
 *      baseline. Redundant with (1) while every export is spanned, and the thing
 *      that still catches a DELETED use-case whose baseline was not refreshed.
 *
 * Plus a CANARY on every run: {@link CANARIES} are classified by the same
 * function the real corpus goes through, so a detector that has stopped
 * recognising `Effect.gen` fails here rather than reporting a smaller census.
 *
 * THE HEURISTIC, AND ITS LIMITS
 * -----------------------------
 * "Returns an Effect" is decided syntactically: a return-type annotation naming
 * `Effect.Effect<…>` / `Effect<…>`, or a body whose outermost expression roots
 * in `Effect.<combinator>(…)` — including through a `.pipe(…)` chain. No type
 * checker, so a use-case returning an aliased type, or one whose body delegates
 * to a helper, is NOT counted. That under-counts, which is the safe direction
 * for a floor.
 *
 * OVER-counting is the unsafe direction: an over-counted export can never be
 * spanned, so it would block the gate for ever. `retrySchedule`
 * (`automations/run/types.ts`), for one, returns a `Schedule` although a stage
 * of its pipe mentions `Effect.succeed` inside a callback. A namespaced pipe
 * ROOT, and a bare-identifier root whose direct STAGES belong to another
 * namespace, are decided by the namespace and pinned by canaries `h` and `i`.
 *
 * TWO SANCTIONED SPAN SHAPES
 * --------------------------
 * `Effect.withSpan('<name>')` on the returned Effect, and the factory form
 * `export const x = Effect.fn('<name>')(function* (…) { … })`. The Effect
 * Diagnostics gate (`@effect/tsgo`) asks for the second over
 * `Effect.gen(…).pipe(Effect.withSpan(…))`, so a census that counted only the
 * first would disagree with it about the very shape it recommends. A NAMED
 * `Effect.fn` — any first argument that is not itself the body — opens a span
 * when the function runs; an unnamed `Effect.fn(function* …)` and
 * `Effect.fnUntraced` are Effect exports that open NONE, and are counted that
 * way.
 *
 * Baseline: {@link BASELINE_PATH}. Refresh with `--update-baseline`.
 * Skip flag: `--skip-effect-span-census` (forwarded from `bun run quality`).
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { assertFloor } from '../lib/drift/floors'
import { toRepoRelative, walkSync } from '../lib/drift/walk'
import { fail, memberCalleeOf, parseModule, visitAll } from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'

/** Repository root — this file lives at `scripts/`. */
const REPO_ROOT = join(import.meta.dir, '..', '..')

/** The use-case tree I12 is about. */
const USE_CASE_DIR = join(REPO_ROOT, 'src', 'application', 'use-cases')

export const BASELINE_PATH = join(import.meta.dir, '..', 'baselines', 'effect-span-baseline.json')

const UPDATE_COMMAND = 'bun run scripts/drift/check-effect-span-census.ts --update-baseline'

/** The walk must see a real tree. */
export const MIN_USE_CASE_FILES = 100

/**
 * The detector must still detect. NOT the same floor as the walk, and not the
 * same failure. A reading below this is a detector that stopped recognising a
 * declaration idiom.
 */
export const MIN_EFFECT_EXPORTS = 180

/**
 * Fixtures the detector is proved against on EVERY run. Each is a shape the real
 * corpus contains; if any classification flips, the census that follows is not
 * evidence of anything.
 */
export const CANARIES: readonly {
  readonly source: string
  readonly isEffect: boolean
  /** When set, the span attribution is proved too — not only the classification. */
  readonly spanned?: boolean
}[] = [
  {
    source: 'export const a = (x: number) => Effect.gen(function* () { return x })',
    isEffect: true,
  },
  { source: 'export const b = (): Effect.Effect<number> => Effect.succeed(1)', isEffect: true },
  { source: 'export const c = (p: P) => program.pipe(Effect.map(f))', isEffect: true },
  {
    source: 'export function d(): Effect.Effect<void, E, R> { return Effect.void }',
    isEffect: true,
  },
  { source: 'export const e = (x: number) => x + 1', isEffect: false },
  { source: 'export const f = async (x: number) => await load(x)', isEffect: false },
  { source: 'export const g = { a: 1 }', isEffect: false },
  // A pipe over ANOTHER namespace, whose stages happen to mention `Effect`. The
  // real shape is `retrySchedule` in `automations/run/types.ts`, which returns a
  // `Schedule` and was counted as an Effect export until the namespaced root
  // started deciding. An over-count is unspannable, so it BLOCKS an enforcing
  // gate rather than merely flattering the number.
  {
    source: 'export const h = (r: R) => Schedule.exponential(d).pipe(Schedule.upTo(Effect.n))',
    isEffect: false,
  },
  // The same over-count through a BARE-IDENTIFIER root, where the namespace of
  // the root says nothing and only the direct pipe stages do. `retrySchedule`
  // (`automations/run/types.ts`) is exactly this: a `Schedule` pipeline whose
  // `Schedule.modifyDelay` callback happens to name `Effect.succeed`.
  {
    source: 'export const i = (r: R) => growth.pipe(Schedule.modifyDelay(() => Effect.succeed(d)))',
    isEffect: false,
  },
  // The factory form the Effect Diagnostics gate recommends. The real shape is
  // `purgeExpiredFormDrafts` (`forms/purge-expired-form-drafts.ts`).
  {
    source: "export const j = Effect.fn('forms.j')(function* (x: number) { return x })",
    isEffect: true,
    spanned: true,
  },
  // A name held in a constant still names the span.
  { source: 'export const k = Effect.fn(SPAN)(function* () {})', isEffect: true, spanned: true },
  // Unnamed: an Effect export that opens NO span. Counting it as spanned would
  // let the factory launder an untraced use-case past an enforcing gate.
  { source: 'export const l = Effect.fn(function* () {})', isEffect: true, spanned: false },
  { source: 'export const m = Effect.fnUntraced(function* () {})', isEffect: true, spanned: false },
  {
    source: "export const n = () => program.pipe(Effect.withSpan('n'))",
    isEffect: true,
    spanned: true,
  },
]

export interface FileCensus {
  readonly effectExports: number
  readonly spanned: number
  readonly names: readonly string[]
}

export interface Census {
  readonly fileCount: number
  readonly totalExports: number
  readonly totalSpanned: number
  readonly byFile: ReadonlyMap<string, FileCensus>
}

// =============================================================================
// Detection
// =============================================================================

// `memberCalleeOf` moved to `lib/ts-ast-reader.ts`: this file and
// `check-effect-runtime-drift.ts` carried byte-identical copies, and two gates
// that both count Effect call sites must agree on what one IS.

/** True when a type node names an Effect. Text-level on purpose: no checker. */
const annotationNamesEffect = (type: ts.TypeNode | undefined, sf: ts.SourceFile): boolean => {
  if (type === undefined) return false
  const text = type.getText(sf)
  return /\bEffect\s*\./.test(text) || /^\s*Effect\s*</.test(text)
}

/** Strip `.pipe(…)` chains down to the receiver that starts them. */
const rootOfPipeChain = (node: ts.Expression): ts.Expression => {
  let current = node
  for (;;) {
    if (
      ts.isCallExpression(current) &&
      ts.isPropertyAccessExpression(current.expression) &&
      current.expression.name.text === 'pipe'
    ) {
      current = current.expression.expression
      continue
    }
    return current
  }
}

/** The Effect function factories: each returns a function whose result is an Effect. */
const EFFECT_FN_FACTORIES = new Set(['Effect.fn', 'Effect.fnUntraced'])

/**
 * The factory call behind an `Effect.fn` declaration, or `undefined`.
 *
 * Two spellings: `Effect.fn('name')(body, …stages)` — the factory is the INNER
 * call — and `Effect.fn(body)` / `Effect.fnUntraced(body)`, where it is the
 * call itself.
 */
const effectFnFactoryOf = (node: ts.Expression): ts.CallExpression | undefined => {
  if (!ts.isCallExpression(node)) return undefined
  if (ts.isCallExpression(node.expression)) {
    const inner = node.expression
    return EFFECT_FN_FACTORIES.has(memberCalleeOf(inner) ?? '') ? inner : undefined
  }
  return EFFECT_FN_FACTORIES.has(memberCalleeOf(node) ?? '') ? node : undefined
}

/**
 * True for a NAMED `Effect.fn(…)` factory call, which opens a span when the
 * function it builds runs. Named means the first argument is not the body:
 * a string, a template, or a constant holding the name.
 */
const isNamedEffectFn = (node: ts.Node): boolean => {
  if (memberCalleeOf(node) !== 'Effect.fn') return false
  const first = (node as ts.CallExpression).arguments[0]
  return first !== undefined && !ts.isFunctionExpression(first) && !ts.isArrowFunction(first)
}

/** True when an expression is, at its root, an `Effect.*` construction. */
const expressionIsEffect = (node: ts.Expression | undefined): boolean => {
  if (node === undefined) return false
  const root = rootOfPipeChain(node)
  // `Effect.fn(…)(body)` / `Effect.fnUntraced(body)` — a function that returns
  // an Effect, declared through the factory rather than an arrow.
  if (effectFnFactoryOf(root) !== undefined) return true
  if (ts.isCallExpression(root)) {
    // A NAMESPACED root decides the question outright, in both directions.
    // `Schedule.exponential(…).pipe(…)` is a `Schedule`, not an `Effect`, although
    // a later stage in the same pipe may mention `Effect.`, which the text
    // fallback below would accept. Returning early here keeps the heuristic from
    // over-counting, and an over-counted export can never be satisfied.
    const callee = memberCalleeOf(root)
    if (callee !== undefined) return callee.startsWith('Effect.')
  }
  // `program.pipe(Effect.map(f))` — the root is a bare identifier, so there is
  // no namespace to read and the pipe STAGES are the only evidence available.
  //
  // Only the DIRECT arguments of the pipe count, never the text of the whole
  // expression. `growth.pipe(Schedule.modifyDelay(({ duration }) =>
  // Effect.succeed(…)), Schedule.upTo(…))` mentions `Effect.` inside a
  // callback while being a `Schedule` throughout — which is the second half of
  // the `retrySchedule` over-count, and the half a namespaced ROOT cannot see.
  if (node !== root && ts.isCallExpression(node)) {
    const namespaced = node.arguments.map(memberCalleeOf).filter((c) => c !== undefined)
    if (namespaced.length > 0) return namespaced.some((c) => c.startsWith('Effect.'))
  }
  if (node !== root && /\bEffect\s*\./.test(node.getText(node.getSourceFile()))) return true
  return false
}

/**
 * Classify one exported declaration. Exported so {@link CANARIES} can drive the
 * exact function the corpus goes through, rather than a re-implementation of it.
 */
export const classifySource = (source: string): boolean => {
  const sf = parseModule('probe.ts', source)
  let isEffect = false
  visitAll(sf, (node) => {
    if (ts.isVariableStatement(node) && hasExportModifier(node)) {
      for (const declaration of node.declarationList.declarations) {
        if (declarationIsEffect(declaration, sf)) isEffect = true
      }
    }
    if (ts.isFunctionDeclaration(node) && hasExportModifier(node)) {
      if (functionIsEffect(node, sf)) isEffect = true
    }
  })
  return isEffect
}

const hasExportModifier = (node: ts.Node): boolean =>
  ts.canHaveModifiers(node) &&
  (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)

/**
 * The `?? []` idiom collapses `NodeArray<Statement>` into a union, and a union's
 * `filter` overload loses the `ts.isReturnStatement` type predicate — so the
 * spread and the explicit predicate below are deliberate, not incidental.
 */
const returnStatementsOf = (block: ts.Block | undefined): readonly ts.ReturnStatement[] =>
  block === undefined
    ? []
    : [...block.statements].filter((s): s is ts.ReturnStatement => ts.isReturnStatement(s))

const functionIsEffect = (node: ts.FunctionDeclaration, sf: ts.SourceFile): boolean => {
  if (annotationNamesEffect(node.type, sf)) return true
  return returnStatementsOf(node.body).some((r) => expressionIsEffect(r.expression))
}

const declarationIsEffect = (node: ts.VariableDeclaration, sf: ts.SourceFile): boolean => {
  if (annotationNamesEffect(node.type, sf)) return true
  const init = node.initializer
  if (init === undefined) return false
  if (ts.isArrowFunction(init)) {
    if (annotationNamesEffect(init.type, sf)) return true
    if (ts.isBlock(init.body)) {
      return returnStatementsOf(init.body).some((r) => expressionIsEffect(r.expression))
    }
    return expressionIsEffect(init.body)
  }
  if (ts.isFunctionExpression(init)) {
    if (annotationNamesEffect(init.type, sf)) return true
    return returnStatementsOf(init.body).some((r) => expressionIsEffect(r.expression))
  }
  return expressionIsEffect(init)
}

/** True when a subtree opens a span: `Effect.withSpan`, or a named `Effect.fn`. */
const containsWithSpan = (node: ts.Node): boolean => {
  let found = false
  const visit = (n: ts.Node): void => {
    if (found) return
    if (memberCalleeOf(n) === 'Effect.withSpan' || isNamedEffectFn(n)) {
      found = true
      return
    }
    ts.forEachChild(n, visit)
  }
  visit(node)
  return found
}

/**
 * The per-module census: every exported Effect-returning declaration, and how
 * many of them open a span.
 *
 * Module scope rather than a closure inside the file loop, because
 * `unicorn/consistent-function-scoping` is right about it — the accumulation
 * belongs to one module, so it reads better as a function of one, and it becomes
 * directly testable.
 */
const censusOfModule = (sf: ts.SourceFile): FileCensus => {
  const names: string[] = []
  let spanned = 0

  const consider = (node: ts.Node, name: string, isEffect: boolean): void => {
    if (!isEffect) return
    names.push(name)
    if (containsWithSpan(node)) spanned += 1
  }

  const visit = (node: ts.Node): void => {
    if (ts.isVariableStatement(node) && hasExportModifier(node)) {
      for (const declaration of node.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) continue
        consider(declaration, declaration.name.text, declarationIsEffect(declaration, sf))
      }
    }
    if (ts.isFunctionDeclaration(node) && hasExportModifier(node) && node.name) {
      consider(node, node.name.text, functionIsEffect(node, sf))
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)

  return { effectExports: names.length, spanned, names }
}

// =============================================================================
// Walking
// =============================================================================

/** Every non-test `.ts` file under the use-case tree, repo-relative (SC6). */
export const useCaseFiles = (root: string = USE_CASE_DIR): readonly string[] =>
  walkSync({ root, extensions: ['.ts'], excludeTests: true }).map(toRepoRelative)

export const collectCensus = (files: readonly string[] = useCaseFiles()): Census => {
  assertFloor({
    check: 'check-effect-span-census',
    name: 'use-case file(s)',
    actual: files.length,
    min: MIN_USE_CASE_FILES,
    why: 'A census over an empty walk reads "0 of 0 spanned", which is indistinguishable from full coverage.',
  })

  const byFile = new Map<string, FileCensus>()
  let totalExports = 0
  let totalSpanned = 0

  for (const file of files) {
    const text = readFileSync(join(REPO_ROOT, file), 'utf8')
    const census = censusOfModule(parseModule(join(REPO_ROOT, file), text))

    if (census.names.length > 0) {
      byFile.set(file, census)
      totalExports += census.effectExports
      totalSpanned += census.spanned
    }
  }

  assertFloor({
    check: 'check-effect-span-census',
    name: `Effect-returning export(s) across ${files.length} file(s)`,
    actual: totalExports,
    min: MIN_EFFECT_EXPORTS,
    why:
      'That is a broken DETECTOR, not an emptied tree. A walk ' +
      'against the wrong shapes does not throw; it descends nowhere and publishes a plausible ' +
      'smaller number.',
  })

  return { fileCount: files.length, totalExports, totalSpanned, byFile }
}

// =============================================================================
// Baseline
// =============================================================================

interface Baseline {
  readonly totalExports: number
  readonly totalSpanned: number
}

const readBaseline = (): Baseline => {
  if (!existsSync(BASELINE_PATH)) {
    fail(
      `check-effect-span-census: ${relative(REPO_ROOT, BASELINE_PATH)} is missing. Recreate it ` +
        `with \`${UPDATE_COMMAND}\`.`
    )
  }
  const parsed = JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as Partial<Baseline>
  return {
    totalExports: typeof parsed.totalExports === 'number' ? parsed.totalExports : 0,
    totalSpanned: typeof parsed.totalSpanned === 'number' ? parsed.totalSpanned : 0,
  }
}

const writeBaseline = (census: Census): void => {
  const body = {
    $comment:
      'Baseline for scripts/drift/check-effect-span-census.ts (I12). ENFORCING: every ' +
      'Effect-returning export under src/application/use-cases/ must open a span. ' +
      '`totalSpanned` is additionally a RATCHET and may never go down — which is what still ' +
      `catches a DELETED use-case. Refresh with \`${UPDATE_COMMAND}\`.`,
    totalExports: census.totalExports,
    totalSpanned: census.totalSpanned,
    byFile: Object.fromEntries(
      [...census.byFile.entries()]
        .filter(([, c]) => c.spanned > 0)
        .map(([file, c]) => [file, { effectExports: c.effectExports, spanned: c.spanned }])
    ),
  }
  writeFileSync(BASELINE_PATH, `${JSON.stringify(body, null, 2)}\n`)
}

// =============================================================================
// The check
// =============================================================================

/**
 * Whether a source's exported Effect opens a span — the attribution half of the
 * detector, driven through the same {@link censusOfModule} the corpus goes
 * through. Exported so {@link CANARIES} with a `spanned` verdict can prove it.
 */
export const spannedSource = (source: string): boolean =>
  censusOfModule(parseModule('probe.ts', source)).spanned > 0

const proveDetector = (): void => {
  const wrong = CANARIES.filter(
    (c) =>
      classifySource(c.source) !== c.isEffect ||
      (c.spanned !== undefined && spannedSource(c.source) !== c.spanned)
  )
  if (wrong.length > 0) {
    fail(
      `check-effect-span-census: the Effect-export detector misclassified ` +
        `${wrong.length} of ${CANARIES.length} canary fixture(s):\n` +
        wrong
          .map(
            (c) => `      expected effect=${c.isEffect} spanned=${c.spanned ?? '-'}: ${c.source}`
          )
          .join('\n') +
        `\n    Until this is fixed, the census below is not evidence of anything.`
    )
  }
}

export const runEffectSpanCensus = (
  options: { readonly updateBaseline?: boolean } = {}
): DriftOutcome => {
  proveDetector()
  const census = collectCensus()

  if (options.updateBaseline === true) {
    writeBaseline(census)
    return {
      ok: true,
      report:
        `Effect Span Census — baseline refrozen at ${census.totalSpanned}/` +
        `${census.totalExports} spanned: ${relative(REPO_ROOT, BASELINE_PATH)}`,
    }
  }

  const baseline = readBaseline()
  const regressed = census.totalSpanned < baseline.totalSpanned

  const unspannedFiles = [...census.byFile.entries()].filter(([, c]) => c.spanned < c.effectExports)

  console.log(
    `  Effect Span Census scope — ${census.totalSpanned} of ${census.totalExports} ` +
      `Effect-returning export(s) open a span (\`Effect.withSpan\` or a named \`Effect.fn\`), ` +
      `across ${census.fileCount} ` +
      `use-case file(s) (${unspannedFiles.length} file(s) with at least one unspanned export). ` +
      `ENFORCING: an unspanned export FAILS, and coverage is additionally a ratchet ` +
      `below the frozen ${baseline.totalSpanned}. Also failing: the walk floor ` +
      `(${MIN_USE_CASE_FILES} files) and the corpus floor (${MIN_EFFECT_EXPORTS} detected ` +
      `exports, which catches a broken detector rather than an emptied tree). The detector is ` +
      `proved on ${CANARIES.length} canary fixtures every run. Not covered: a use-case returning ` +
      `an ALIASED Effect type or delegating its body to a helper — the heuristic under-counts by ` +
      `design, never over-counts.`
  )

  if (unspannedFiles.length > 0) {
    return {
      ok: false,
      report: [
        'Effect Span Census — an entry-point use-case opens no span (I12).',
        '',
        `  ${census.totalSpanned} of ${census.totalExports} Effect-returning export(s) spanned;`,
        `  ${unspannedFiles.length} file(s) still hold an unspanned one:`,
        '',
        ...unspannedFiles.map(([file, c]) => `      ${c.spanned}/${c.effectExports}  ${file}`),
        '',
        "  Declare it as `Effect.fn('<domain>.<use-case>')(function* (…) { … })` — the shape the",
        '  Effect Diagnostics gate asks for — or wrap the returned Effect in `Effect.withSpan`. A trace that',
        '  stops at the route shows the shape of a request and nothing about where its time went.',
        '',
        '  An export that is NOT an entry point, but a pure helper that happens to return an',
        '  Effect, is fixed by no longer exporting it rather than by spanning it. There is',
        '  deliberately no exemption list: one would fill up with the use-cases worth tracing.',
      ].join('\n'),
    }
  }

  if (!regressed) return { ok: true, report: '' }

  return {
    ok: false,
    report: [
      'Effect Span Census — span coverage went DOWN.',
      '',
      `  frozen baseline: ${baseline.totalSpanned} spanned of ${baseline.totalExports}`,
      `  measured now:    ${census.totalSpanned} spanned of ${census.totalExports}`,
      '',
      '  Coverage is a ratchet as well as a floor: a span that was there and is not any more is',
      '  a regression, not a backlog. Restore the `Effect.withSpan`, or — if the use-case was',
      '  deliberately deleted — refresh the baseline in the SAME commit:',
      `      ${UPDATE_COMMAND}`,
    ].join('\n'),
  }
}

// =============================================================================
// Standalone CLI shim
// =============================================================================

if (import.meta.main) {
  try {
    const outcome = runEffectSpanCensus({
      updateBaseline: process.argv.includes('--update-baseline'),
    })
    if (!outcome.ok) {
      printStderr(outcome.report)
      process.exit(1)
    }
    console.log(
      outcome.report === '' ? '✓ Effect Span Census — no coverage regression' : outcome.report
    )
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-effect-span-census failed: ${message}`)
    process.exit(2)
  }
}
