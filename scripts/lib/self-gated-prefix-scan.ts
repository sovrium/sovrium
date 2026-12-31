/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The third permission surface the key census structurally cannot see: the
 * prefixes registered with the session READER and no session GATE.
 *
 * `authMiddleware` attaches a session when a request carries one and continues
 * either way; `requireAuth` and its siblings refuse. A prefix registered with
 * the first alone leaves the decision to its handlers, which is legitimate (a
 * public form, a link-holder's route, a handler that answers its own 401 or
 * 404) as long as somebody wrote down WHICH line decides. This scan finds every
 * such prefix; `self-gated-prefixes.ts` holds the reviewed reason of each.
 *
 * FOUND BY SHAPE, NOT BY FILE NAME
 * --------------------------------
 * The scan reads every module of `src/` and follows every REFERENCE to
 * `authMiddleware` up to the route registration it is an argument of. A
 * reference that reaches none (stored in an exported value, re-exported, handed
 * to a helper) is reported as UNPLACED: the check fails on it rather than
 * leaving a registration unread. Two floors hold the walk itself, and
 * {@link findSessionWrites} holds the other way round the reader: a second
 * function that attaches a session under another name.
 *
 * WHEN A GATE COUNTS
 * ------------------
 * An enforcing middleware covers a prefix when it is registered on the same
 * path, in the same function, and under no condition the session reader is not
 * under too. The last rule matters because several chains are written twice,
 * `auth ? … : …`: a gate standing only in the arm with no sign-in says nothing
 * about the arm that has one.
 *
 * WHAT IT CANNOT SEE
 * ------------------
 * Whether a handler decides correctly, or at all. That is
 * `src/presentation/api/route-gate-census.test.ts`, which sends each registered
 * route an anonymous request; this scan asks that the reason be written.
 */

import ts from 'typescript'
import { lineOf } from './ts-ast-reader'

/** The middleware that ATTACHES a session. Its presence proves nothing about gating. */
const SESSION_READER = 'authMiddleware'

/** Middlewares that REFUSE an anonymous caller, a documented exemption aside. */
const ENFORCING_MIDDLEWARES: ReadonlySet<string> = new Set([
  'requireAuth',
  'requireAuthOrGuestComment',
  'requireAdmin',
  'requireAdminTier',
  'requireAdminEditor',
  // `requireAdminTier` answering the unknown-route 404 (`mcp-client-guards.ts`).
  'requireAdminAsUnknownRoute',
])

/** The Hono methods that register a middleware or a handler on a path. */
const REGISTRARS: ReadonlySet<string> = new Set([
  'use',
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'all',
])

/** The path of a registration that names none: Hono runs it on every path. */
const EVERY_PATH = '*'

/** One prefix registered with the session reader and no gate. */
export interface SelfGatedPrefix {
  /** The path literal, or the source text of the expression that computes it. */
  readonly path: string
  readonly file: string
  readonly line: number
}

/** A reference to the session reader that reaches no route registration. */
export interface UnplacedReader {
  readonly file: string
  readonly line: number
  readonly why: string
}

/** What one module holds. */
export interface PrefixScan {
  /** Route registrations taking the session reader, gated ones included. */
  readonly registrations: number
  readonly selfGated: readonly SelfGatedPrefix[]
  readonly unplaced: readonly UnplacedReader[]
}

/** A condition a node stands under: its source text, and the arm. */
type Condition = `${'if' | 'unless'} ${string}`

const oneLine = (node: ts.Node, sf: ts.SourceFile): string =>
  node.getText(sf).replace(/\s+/g, ' ').trim()

/** The way up from `node`: each step's child, and the parent holding it. */
function* climb(node: ts.Node): Generator<readonly [child: ts.Node, parent: ts.Node]> {
  for (let child = node; child.parent !== undefined; child = child.parent) {
    yield [child, child.parent]
  }
}

/** Every `if` / `?:` arm `node` stands in. */
const conditionsOf = (node: ts.Node, sf: ts.SourceFile): readonly Condition[] => {
  const conditions: Condition[] = []
  for (const [child, parent] of climb(node)) {
    const [test, whenTrue, whenFalse] = ts.isConditionalExpression(parent)
      ? [parent.condition, parent.whenTrue, parent.whenFalse]
      : ts.isIfStatement(parent)
        ? [parent.expression, parent.thenStatement, parent.elseStatement]
        : []
    if (test === undefined) continue
    if (child === whenTrue) conditions.push(`if ${oneLine(test, sf)}`)
    if (child === whenFalse) conditions.push(`unless ${oneLine(test, sf)}`)
  }
  return conditions
}

const enclosingFunction = (node: ts.Node): ts.Node =>
  ts.findAncestor(node.parent, ts.isFunctionLike) ?? node.getSourceFile()

/** The registration `call` makes, when it is one: its method is a registrar. */
const isRegistration = (node: ts.Node): node is ts.CallExpression =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  REGISTRARS.has(node.expression.name.text)

/** The path a registration names; `handler` is the argument holding the middleware. */
const pathOf = (call: ts.CallExpression, handler: ts.Node, sf: ts.SourceFile): string => {
  const [first] = call.arguments
  if (first === undefined || first === handler) return EVERY_PATH
  return ts.isStringLiteralLike(first) ? first.text : oneLine(first, sf)
}

const isExported = (node: ts.Node): boolean =>
  ts.canHaveModifiers(node) &&
  (ts.getModifiers(node) ?? []).some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword)

type Placement =
  | { readonly kind: 'registered'; readonly call: ts.CallExpression; readonly path: string }
  /** Bound to a module-private name, whose own references are followed next. */
  | { readonly kind: 'bound'; readonly name: string }
  | { readonly kind: 'unplaced'; readonly why: string }

/** Climb from a reference to the registration it is an argument of. */
const placeReference = (reference: ts.Node, sf: ts.SourceFile): Placement => {
  for (const [child, parent] of climb(reference)) {
    if (isRegistration(parent) && child !== parent.expression) {
      return { kind: 'registered', call: parent, path: pathOf(parent, child, sf) }
    }
    if (ts.isExportSpecifier(parent) || ts.isExportAssignment(parent)) {
      return { kind: 'unplaced', why: 'it is re-exported' }
    }
    const declared =
      ts.isVariableDeclaration(parent) || ts.isFunctionDeclaration(parent) ? parent : undefined
    if (declared !== undefined) {
      const statement = ts.isVariableDeclaration(declared) ? declared.parent.parent : declared
      if (declared.name === undefined || !ts.isIdentifier(declared.name)) {
        return { kind: 'unplaced', why: 'it is bound by a pattern' }
      }
      return isExported(statement)
        ? { kind: 'unplaced', why: `it leaves the module in \`${declared.name.text}\`` }
        : { kind: 'bound', name: declared.name.text }
    }
  }
  return { kind: 'unplaced', why: 'no route registration takes it' }
}

/** Whether `node` names a thing rather than reading it: a declaration, an import, a key. */
const isNaming = (node: ts.Identifier): boolean => {
  const { parent } = node
  if (ts.isImportSpecifier(parent) || ts.isImportClause(parent)) return true
  if (ts.isPropertyAssignment(parent)) return parent.name === node
  return (
    (ts.isVariableDeclaration(parent) || ts.isFunctionDeclaration(parent)) && parent.name === node
  )
}

/** Every identifier of the module, and the local names the session reader was imported under. */
const readIdentifiers = (sf: ts.SourceFile) => {
  const identifiers: ts.Identifier[] = []
  const readers = new Set([SESSION_READER])
  const calls: ts.CallExpression[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) identifiers.push(node)
    if (isRegistration(node)) calls.push(node)
    if (ts.isImportSpecifier(node) && node.propertyName?.text === SESSION_READER) {
      readers.add(node.name.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return { identifiers, readers, calls }
}

/**
 * Read every registration of one module that takes the session reader.
 *
 * Exported for the unit test and the canaries: a detector nobody can drive
 * against a constructed input is a detector nobody has seen fire.
 */
export const scanSessionReaders = (sf: ts.SourceFile, file: string): PrefixScan => {
  const { identifiers, readers, calls } = readIdentifiers(sf)
  const registered: Extract<Placement, { kind: 'registered' }>[] = []
  const unplaced: UnplacedReader[] = []

  // A Set iterates over the names added while it is walked: a bound name's own
  // references are followed in turn, and one bound twice is followed once.
  for (const name of readers) {
    const references = identifiers.filter((node) => node.text === name && !isNaming(node))
    for (const reference of references) {
      const placement = placeReference(reference, sf)
      if (placement.kind === 'registered') registered.push(placement)
      else if (placement.kind === 'bound') readers.add(placement.name)
      else unplaced.push({ file, line: lineOf(sf, reference), why: placement.why })
    }
  }

  const enforcing = calls.flatMap((call) => {
    const gate = call.arguments.find(
      (argument) =>
        ts.isCallExpression(argument) &&
        ts.isIdentifier(argument.expression) &&
        ENFORCING_MIDDLEWARES.has(argument.expression.text)
    )
    return gate === undefined ? [] : [{ call, path: pathOf(call, gate, sf) }]
  })
  const isGated = ({ call, path }: { readonly call: ts.Node; readonly path: string }): boolean => {
    const conditions = new Set(conditionsOf(call, sf))
    return enforcing.some(
      (gate) =>
        gate.path === path &&
        enclosingFunction(gate.call) === enclosingFunction(call) &&
        conditionsOf(gate.call, sf).every((condition) => conditions.has(condition))
    )
  }

  return {
    registrations: registered.length,
    selfGated: registered
      .filter((registration) => !isGated(registration))
      .map(({ call, path }) => ({ path, file, line: lineOf(sf, call.arguments[0] ?? call) })),
    unplaced,
  }
}

/** Every place of one module that puts a session on the request context. */
export const findSessionWrites = (sf: ts.SourceFile, file: string): readonly SelfGatedPrefix[] => {
  const writes: SelfGatedPrefix[] = []
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'set'
    ) {
      const [key, value] = node.arguments
      const attaches = value !== undefined && oneLine(value, sf) !== 'undefined'
      if (key !== undefined && ts.isStringLiteralLike(key) && key.text === 'session' && attaches) {
        writes.push({ path: oneLine(node, sf), file, line: lineOf(sf, node) })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return writes
}
