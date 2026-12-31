/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Change Feed Write Coverage — the PATHS of a write, not only its file.
 *
 * The census (`check-change-feed-write-coverage.ts`) places a FILE: one that
 * calls `reportCommittedRows` reads as announcing. A write road can still leave
 * that file without announcing: the function commits through an outbox helper
 * ({@link OUTBOX_HELPERS}), then returns before the line that reports, or hands
 * the helper a `changesOf` that answers no row for a write that changed one.
 * This module reads each function that runs an outbox helper and reports four
 * shapes:
 *
 * - **return-before-report**: a `return` of the function itself, after the
 *   helper's call and before the first report;
 * - **conditional-report**: the first report after the helper's call sits under
 *   a condition (`if`, `?:`, `&&`, `||`, `??`, a loop, a `case`, a `catch`);
 * - **no-report**: nothing after the helper's call reports, in that function;
 * - **empty-changes**: the helper's `changesOf` answers `[]` on some path. The
 *   function is read where it is written, through the functions of the same
 *   file it calls, and through one named import.
 *
 * A report is a call of `reportCommittedRows`, or of a function of the same
 * file whose body calls it.
 *
 * WHAT IT CANNOT SEE, and does not pretend to: whether a condition MEANS
 * "nothing was written". So a conditional report and an empty `changesOf` are
 * never passed by the check on its own; each is a row of {@link PATH_REVIEWED}
 * naming the file, the rule and the exact condition, with the reason a reader
 * accepted it. A condition that changes by one character is a new finding and
 * leaves its old row stale, which fails too. Also unseen: a `return` or a
 * report inside a function another module holds; a path that leaves by `throw`
 * or by a failed Effect (`yield* Effect.fail(…)` returns nothing here); a
 * `changesOf` built from a property of the transaction's result
 * (`outcome.committed`) or from a method call (`rows.map(…)`), which is counted
 * as untraced and not followed into the transaction body.
 */

import ts from 'typescript'
import { lineOf, parseModule, resolveImportSpecifier, visitAll } from '../lib/ts-ast-reader'
import { namedImports } from './check-change-feed-write-coverage-movers'

/** The helpers that commit a record write with the deliveries it owes. */
const OUTBOX_HELPERS: readonly string[] = ['tryTransactionWithOutbox', 'withOutboxTransaction']

/** The call that reports committed rows to the change stream. */
const REPORT = 'reportCommittedRows'

type PathRule = 'return-before-report' | 'conditional-report' | 'no-report' | 'empty-changes'

/** One shape found on a write road. */
export interface PathFinding {
  readonly rule: PathRule
  /** The file holding the line, as the caller named it. */
  readonly file: string
  readonly line: number
  /** The condition the shape sits under, outermost first; `''` when unconditional. */
  readonly guard: string
}

/** A shape a reader accepted, and why. */
interface PathReview {
  readonly file: string
  readonly rule: PathRule
  /** The exact condition, as {@link PathFinding.guard} prints it. */
  readonly guard: string
  /** Dated: when it was read, and why the condition means nothing is left unannounced. */
  readonly reason: string
}

/**
 * The conditional reports and empty `changesOf` answers of the tree, read one
 * by one. A row whose shape is gone, or whose condition changed, is stale and
 * fails the check in every mode.
 */
export const PATH_REVIEWED: readonly PathReview[] = [
  {
    file: 'src/infrastructure/database/table-queries/crud/crud-write.ts',
    rule: 'empty-changes',
    guard:
      "!(outcome.rowWritten || outcome.linksWritten) || outcome.updatedRecord['id'] === undefined",
    reason:
      '2026-11-27: an update answers no change only when it wrote neither the row nor a link, or targeted a record that does not exist; the report after the commit is built by the same function',
  },
  {
    file: 'src/infrastructure/database/table-queries/crud/crud-write.ts',
    rule: 'empty-changes',
    guard: 'previous === undefined',
    reason:
      '2026-11-27: a permanent delete returns the row as it stood only when it removed one, so no row before means nothing was deleted',
  },
  {
    file: 'src/infrastructure/database/table-queries/crud/crud-write.ts',
    rule: 'conditional-report',
    guard: 'result.success && result.recordBeforeData',
    reason:
      '2026-11-27: the same two facts the permanent delete hands its changesOf: without a removed row there is nothing to report',
  },
  {
    file: 'src/infrastructure/database/table-queries/crud/crud-restore.ts',
    rule: 'empty-changes',
    guard: "row?.['id'] === undefined",
    reason:
      '2026-11-27: a restore answers a row without an id only when it restored nothing (no such record, or one that was not in the trash)',
  },
  {
    file: 'src/infrastructure/database/table-queries/crud/crud-restore.ts',
    rule: 'conditional-report',
    guard: "restoredRecord && !('_error' in restoredRecord) && restoredRecord['id'] !== undefined",
    reason:
      '2026-11-27: the report is skipped on the same answers its changesOf leaves empty: nothing restored',
  },
]

/**
 * The rules a review row may accept. A return between the commit and the
 * report, and a commit never reported, are fixed in the code, never reviewed.
 */
const REVIEWABLE: ReadonlySet<PathRule> = new Set(['conditional-report', 'empty-changes'])

type FunctionLike =
  ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | ts.MethodDeclaration

const isFunctionLike = (node: ts.Node): node is FunctionLike =>
  ts.isFunctionDeclaration(node) ||
  ts.isFunctionExpression(node) ||
  ts.isArrowFunction(node) ||
  ts.isMethodDeclaration(node)

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** The innermost function holding `node`, if any. */
const enclosingFunction = (node: ts.Node): FunctionLike | undefined => {
  for (let current = node.parent; current !== undefined; current = current.parent) {
    if (isFunctionLike(current)) return current
  }
  return undefined
}

/** Whether `inner` is `outer` or sits inside it. */
const within = (inner: ts.Node, outer: ts.Node | undefined): boolean =>
  outer !== undefined && inner.getStart() >= outer.getStart() && inner.getEnd() <= outer.getEnd()

/** The condition one ancestor puts on `node`, if it puts one. */
const guardFrom = (parent: ts.Node, node: ts.Node, sf: ts.SourceFile): string | undefined => {
  const text = (expression: ts.Node): string => oneLine(expression.getText(sf))
  if (ts.isIfStatement(parent)) {
    if (within(node, parent.thenStatement)) return text(parent.expression)
    if (within(node, parent.elseStatement)) return `!(${text(parent.expression)})`
    return undefined
  }
  if (ts.isConditionalExpression(parent)) {
    if (within(node, parent.whenTrue)) return text(parent.condition)
    if (within(node, parent.whenFalse)) return `!(${text(parent.condition)})`
    return undefined
  }
  if (ts.isBinaryExpression(parent) && within(node, parent.right)) {
    const operator = parent.operatorToken.kind
    if (operator === ts.SyntaxKind.AmpersandAmpersandToken) return text(parent.left)
    if (operator === ts.SyntaxKind.BarBarToken) return `!(${text(parent.left)})`
    if (operator === ts.SyntaxKind.QuestionQuestionToken) return `(${text(parent.left)}) == null`
    return undefined
  }
  if (ts.isCaseClause(parent) || ts.isDefaultClause(parent)) return 'a switch case'
  if (ts.isCatchClause(parent)) return 'a catch'
  if (ts.isIterationStatement(parent, false) && within(node, parent.statement)) return 'a loop'
  return undefined
}

/** Every condition between `node` and `stopAt`, outermost first, joined by `&&`. */
const guardOf = (node: ts.Node, stopAt: ts.Node, sf: ts.SourceFile): string => {
  const guards: string[] = []
  for (let current = node; current !== stopAt && current.parent !== undefined;) {
    const guard = guardFrom(current.parent, current, sf)
    if (guard !== undefined) guards.unshift(guard)
    current = current.parent
  }
  return guards.join(' && ')
}

/** The name a call's callee starts from: `f` for `f(a)` and for `f(a)(b)`; none for `x.f(a)`. */
const rootCallee = (call: ts.CallExpression): string | undefined => {
  let callee: ts.Expression = call.expression
  while (ts.isCallExpression(callee)) callee = callee.expression
  return ts.isIdentifier(callee) ? callee.text : undefined
}

/** The top-level functions and consts of a module, by name. */
const topLevelDeclarations = (sf: ts.SourceFile): ReadonlyMap<string, ts.Node> => {
  const found = new Map<string, ts.Node>()
  for (const statement of sf.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      found.set(statement.name.text, statement)
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer !== undefined) {
          found.set(declaration.name.text, declaration.initializer)
        }
      }
    }
  }
  return found
}

/** Whether a subtree calls `reportCommittedRows`. */
const callsReport = (node: ts.Node): boolean => {
  let found = false
  visitAll(node, (child) => {
    if (ts.isCallExpression(child) && rootCallee(child) === REPORT) found = true
  })
  return found
}

/** The `return` statements of a function itself, not of the functions written inside it. */
const ownReturns = (fn: FunctionLike): readonly ts.ReturnStatement[] => {
  const found: ts.ReturnStatement[] = []
  const visit = (node: ts.Node): void => {
    if (node !== fn && isFunctionLike(node)) return
    if (ts.isReturnStatement(node)) found.push(node)
    ts.forEachChild(node, visit)
  }
  visit(fn)
  return found
}

const unwrap = (expression: ts.Expression): ts.Expression => {
  let current = expression
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current)
  ) {
    current = current.expression
  }
  return current
}

/** Where a name imported by a module is declared: the file, its text, and its name there. */
type ImportLookup = (
  fromFile: string,
  name: string
) => { readonly file: string; readonly text: string; readonly name: string } | undefined

/** What reading one module found. */
interface PathScan {
  /** Calls of an outbox helper inside a function. */
  readonly sites: number
  /** `changesOf` answers that could not be read: a property, a method call, a name not found. */
  readonly untraced: number
  readonly findings: readonly PathFinding[]
}

interface ModuleView {
  readonly file: string
  readonly sf: ts.SourceFile
  readonly declarations: ReadonlyMap<string, ts.Node>
}

const viewOf = (file: string, text: string): ModuleView => {
  const sf = parseModule(file, text)
  return { file, sf, declarations: topLevelDeclarations(sf) }
}

/** How far a `changesOf` is followed through the functions it calls. */
const MAX_CALL_DEPTH = 4

/**
 * The empty answers of a `changesOf`: every `[]` it may answer, with the
 * condition it sits under. Follows the functions of the same file, and one
 * named import through `lookup`.
 */
const emptyAnswers = (
  start: ts.Expression,
  view: ModuleView,
  lookup: ImportLookup | undefined
): { readonly findings: readonly PathFinding[]; readonly untraced: number } => {
  const findings: PathFinding[] = []
  const counts = { untraced: 0 }
  const seen = new Set<ts.Node>()

  const follow = (name: string, at: ModuleView, depth: number, imported: boolean): void => {
    const declared = at.declarations.get(name)
    if (declared !== undefined) {
      readDeclared(declared, at, depth + 1)
      return
    }
    const source = imported ? undefined : lookup?.(at.file, name)
    if (source === undefined) {
      counts.untraced += 1
      return
    }
    follow(source.name, viewOf(source.file, source.text), depth, true)
  }

  const readDeclared = (node: ts.Node, at: ModuleView, depth: number): void => {
    if (seen.has(node) || depth > MAX_CALL_DEPTH) return
    seen.add(node)
    if (isFunctionLike(node)) readFunction(node, at, depth)
    else if (ts.isExpression(node)) readAnswer(node, node, at, depth)
  }

  const readFunction = (fn: FunctionLike, at: ModuleView, depth: number): void => {
    if (fn.body === undefined) return
    if (!ts.isBlock(fn.body)) {
      readAnswer(fn.body, fn, at, depth)
      return
    }
    for (const statement of ownReturns(fn)) {
      if (statement.expression !== undefined) readAnswer(statement.expression, fn, at, depth)
    }
  }

  const readAnswer = (raw: ts.Expression, scope: ts.Node, at: ModuleView, depth: number): void => {
    const expression = unwrap(raw)
    if (ts.isArrayLiteralExpression(expression)) {
      if (expression.elements.length === 0) {
        findings.push({
          rule: 'empty-changes',
          file: at.file,
          line: lineOf(at.sf, expression),
          guard: guardOf(expression, scope, at.sf),
        })
      }
      return
    }
    if (ts.isConditionalExpression(expression)) {
      readAnswer(expression.whenTrue, scope, at, depth)
      readAnswer(expression.whenFalse, scope, at, depth)
      return
    }
    if (ts.isBinaryExpression(expression)) {
      readAnswer(expression.right, scope, at, depth)
      return
    }
    if (isFunctionLike(expression)) {
      readFunction(expression, at, depth)
      return
    }
    if (ts.isCallExpression(expression)) {
      const name = rootCallee(expression)
      if (name === undefined) counts.untraced += 1
      else follow(name, at, depth, false)
      return
    }
    // A parameter handed back as it came (`(changes) => changes`) answers what the transaction did.
    if (ts.isIdentifier(expression) && !at.declarations.has(expression.text)) return
    if (ts.isIdentifier(expression)) {
      follow(expression.text, at, depth, false)
      return
    }
    counts.untraced += 1
  }

  readAnswer(start, start, view, 0)
  return { findings, untraced: counts.untraced }
}

/** The `changesOf` an outbox helper's call was handed, if it is written at the call. */
const changesOfArgument = (call: ts.CallExpression): ts.Expression | undefined => {
  const name = rootCallee(call)
  if (name === 'withOutboxTransaction') return call.arguments[1]
  const [input] = call.arguments
  if (input === undefined || !ts.isObjectLiteralExpression(input)) return undefined
  for (const property of input.properties) {
    if (
      ts.isPropertyAssignment(property) &&
      ts.isIdentifier(property.name) &&
      property.name.text === 'changesOf'
    ) {
      return property.initializer
    }
  }
  return undefined
}

/** The outbox helper calls of a module: the innermost call, never the curried call around it. */
const outboxCalls = (sf: ts.SourceFile): readonly ts.CallExpression[] => {
  const found: ts.CallExpression[] = []
  visitAll(sf, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      OUTBOX_HELPERS.includes(node.expression.text)
    ) {
      found.push(node)
    }
  })
  return found
}

/** The whole call an outbox helper's result is run by: `helper(a)(body, onFailure)`. */
const wholeCall = (call: ts.CallExpression): ts.CallExpression => {
  let current = call
  while (ts.isCallExpression(current.parent) && current.parent.expression === current) {
    current = current.parent
  }
  return current
}

/** The shapes of one function after its outbox call: where it reports, and what leaves before. */
const reportFindings = (
  call: ts.CallExpression,
  fn: FunctionLike,
  view: ModuleView
): readonly PathFinding[] => {
  const { sf, file, declarations } = view
  const committedAt = wholeCall(call).getEnd()
  const reports: ts.CallExpression[] = []
  visitAll(fn, (node) => {
    if (!ts.isCallExpression(node) || node.getStart(sf) < committedAt) return
    const name = rootCallee(node)
    if (name === undefined) return
    const declared = declarations.get(name)
    if (name === REPORT || (declared !== undefined && callsReport(declared))) reports.push(node)
  })
  const [first] = reports.toSorted((a, b) => a.getStart(sf) - b.getStart(sf))
  if (first === undefined) {
    return [{ rule: 'no-report', file, line: lineOf(sf, call), guard: '' }]
  }
  const early = ownReturns(fn)
    .filter(
      (statement) =>
        statement.getStart(sf) >= committedAt &&
        statement.getStart(sf) < first.getStart(sf) &&
        !within(first, statement)
    )
    .map((statement): PathFinding => ({
      rule: 'return-before-report',
      file,
      line: lineOf(sf, statement),
      guard: guardOf(statement, fn, sf),
    }))
  const guard = guardOf(first, fn, sf)
  return [
    ...early,
    ...(guard === ''
      ? []
      : [{ rule: 'conditional-report' as const, file, line: lineOf(sf, first), guard }]),
  ]
}

/** Read one module: every function that runs an outbox helper, and its `changesOf`. */
export const scanPaths = (file: string, text: string, lookup?: ImportLookup): PathScan => {
  if (!OUTBOX_HELPERS.some((helper) => text.includes(helper))) {
    return { sites: 0, untraced: 0, findings: [] }
  }
  const view = viewOf(file, text)
  const findings: PathFinding[] = []
  const counts = { sites: 0, untraced: 0 }
  for (const call of outboxCalls(view.sf)) {
    const fn = enclosingFunction(call)
    // The helpers' own definitions and a module-level call hold no write road to read.
    if (fn === undefined) continue
    counts.sites += 1
    findings.push(...reportFindings(call, fn, view))
    const changesOf = changesOfArgument(call)
    if (changesOf === undefined) {
      counts.untraced += 1
      continue
    }
    const answers = emptyAnswers(changesOf, view, lookup)
    counts.untraced += answers.untraced
    findings.push(...answers.findings)
  }
  const unique = new Map(
    findings.map((finding) => [`${finding.file}:${finding.line}:${finding.rule}`, finding])
  )
  return { ...counts, findings: [...unique.values()] }
}

/** The path findings of a corpus, each marked reviewed or not, and the review rows gone stale. */
export interface PathCensus {
  readonly sites: number
  readonly untraced: number
  readonly findings: readonly (PathFinding & { readonly reviewed: boolean })[]
  readonly staleRows: readonly string[]
}

const reviewKey = (row: Pick<PathFinding, 'file' | 'rule' | 'guard'>): string =>
  `${row.file}\u0000${row.rule}\u0000${row.guard}`

/**
 * Read every module of a corpus (absolute path -> text WITH its comments, so
 * lines are the file's own). `relativeOf` names a module as the review rows do.
 */
export const pathCensusOf = (
  modules: ReadonlyMap<string, string>,
  relativeOf: (path: string) => string,
  reviewed: readonly PathReview[] = PATH_REVIEWED
): PathCensus => {
  const has = (path: string): boolean => modules.has(path)
  const byRelative = new Map([...modules.keys()].map((path) => [relativeOf(path), path]))
  const lookup: ImportLookup = (fromFile, name) => {
    const from = byRelative.get(fromFile)
    const binding =
      from === undefined
        ? undefined
        : namedImports(modules.get(from) ?? '').find((candidate) => candidate.local === name)
    if (from === undefined || binding === undefined) return undefined
    const target = resolveImportSpecifier(from, binding.specifier, has)
    const text = target === undefined ? undefined : modules.get(target)
    return target === undefined || text === undefined
      ? undefined
      : { file: relativeOf(target), text, name: binding.imported }
  }
  const scans = [...modules].map(([path, text]) => scanPaths(relativeOf(path), text, lookup))
  const accepted = new Set(reviewed.map(reviewKey))
  const unique = new Map(
    scans
      .flatMap((scan) => scan.findings)
      .map((finding) => [`${finding.file}:${finding.line}:${finding.rule}`, finding])
  )
  const findings = [...unique.values()].map((finding) => ({
    ...finding,
    reviewed: REVIEWABLE.has(finding.rule) && accepted.has(reviewKey(finding)),
  }))
  const found = new Set(findings.map(reviewKey))
  return {
    sites: scans.reduce((sum, scan) => sum + scan.sites, 0),
    untraced: scans.reduce((sum, scan) => sum + scan.untraced, 0),
    findings,
    staleRows: reviewed
      .filter((row) => !found.has(reviewKey(row)))
      .map((row) => `${row.file}: no ${row.rule} under \`${row.guard}\` any more (PATH_REVIEWED)`),
  }
}

/** One finding as a line of the report. */
export const describePathFinding = (finding: PathFinding): string =>
  `${finding.rule} ${finding.file}:${String(finding.line)}` +
  (finding.guard === '' ? '' : ` under \`${finding.guard}\``)
