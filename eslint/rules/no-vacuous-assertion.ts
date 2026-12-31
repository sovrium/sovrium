/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Rule, Scope } from 'eslint'

/**
 * AST node view.
 *
 * Aliased off `Rule.Node` rather than importing `Node` from `estree` directly:
 * `estree` is only present transitively (it is not in `package.json`), and Knip
 * fails the quality gate on the unlisted dependency. `eslint` is a declared
 * devDependency and re-exports the same node union.
 */
type Node = Rule.Node

/**
 * Ban assertions that cannot fail.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * When an `expect(true).toBe(true)` placeholder sits inside a `test.step()`
 * title that names a real acceptance-criterion ID, the coverage validator
 * counts that ID as covered, so the criterion reads ✅ in `SPEC-PROGRESS.md` and
 * in the user story while nothing about the behaviour has been checked. That is
 * worse than an absent test: an absent test is visibly absent.
 *
 * It is a LINT RULE and not a code-review convention because a comment does
 * not fail a build.
 *
 * WHY ESLINT AND NOT A DRIFT CHECK
 * --------------------------------
 * Every predicate here is decidable from a SINGLE test body — no corpus, no
 * cross-file join, no second source of truth to keep in sync. `bun run lint`
 * already covers `specs/**` with content-based caching, so the incremental cost
 * across the spec files is near zero, and the author gets `file:line:col` plus
 * an editor squiggle at the moment of writing rather than a batch report later.
 * The corpus-wide question — "does this test mutate state and then check
 * nothing?" — genuinely needs a whole-suite view and lives in
 * `scripts/drift/check-spec-oracle-drift.ts` instead.
 *
 * WHY NOT `no-restricted-syntax`
 * ------------------------------
 * Two reasons, the second decisive.
 *
 * First, the mechanical one shared with `no-inline-permission-ladder` and
 * `no-error-classification-by-prose`: `no-restricted-syntax` is a single rule
 * KEY and flat config is last-write-wins per key, so a sixth block would
 * silently drop the blocks other configs already set.
 *
 * Second, and specific to this scope: `eslint/testing.config.ts` loads LAST
 * (see the `// Moved to end to ensure it has final override` comment in
 * `eslint.config.ts`) and sets `'no-restricted-syntax': 'off'` for `specs/**`.
 * A `no-restricted-syntax` selector added for specs would therefore never fire
 * AT ALL. A named `sovrium/*` rule is not reachable by that blanket `off`.
 *
 * WHAT IT CANNOT SEE
 * ------------------
 * Syntactic and name-based, with single-hop local resolution. It resolves an
 * identifier to its declaration inside the same file and stops there. It does
 * NOT follow a value through a helper function, an object property, an array
 * element, or a second assignment:
 *
 *   const r = await executeQuery(sql)
 *   const wrapped = { r }
 *   expect(wrapped.r).toBeDefined()      // invisible to this rule
 *
 * Nor does it judge whether a NON-vacuous assertion is the RIGHT one. Green
 * here means "no assertion in this file is provably incapable of failing" — it
 * never means "this file verifies its behaviour".
 *
 * THE ALTERNATION CHECK IS OPT-IN, AND OFF
 * ----------------------------------------
 * A `toMatch` regex with a TOP-LEVEL `|` accepts either half on its own, so
 * `/respectDoNotTrack["']?\s*[:=]\s*true|doNotTrack/` passes against the
 * literal `respectDoNotTrack: false` — the bare `doNotTrack` branch matches
 * INSIDE the longer branch's own name. That is a genuine false green.
 *
 * But it is not separable from the benign case syntactically, and the benign
 * case dominates: `expect(stderr).toMatch(/circular| cycle|recursive/)`
 * deliberately accepts any of several wordings an error message might use.
 * Shipping that at `error` would be mostly noise, and the predictable outcome
 * is a blanket disable that also switches off checks 1-3.
 *
 * So it lives behind the `reportRegexAlternation` option, default `false`, and
 * is NOT enabled in `eslint/playwright.config.ts`. Its census is published
 * report-only by `scripts/drift/check-spec-oracle-drift.ts`, which imports
 * {@link hasTopLevelAlternation} from this module rather than re-deriving it.
 * Flip the option on once that census has been triaged.
 *
 * THE UNIT-TEST SHAPES ARE OPT-IN, AND ON FOR `src/`
 * --------------------------------------------------
 * The `unitTestShapes` option adds four checks aimed at the Bun unit tests in
 * `src/`, where the vacuous shape is different from the E2E one. Test File
 * Presence (ADR-010) requires a co-located `*.test.ts` beside every
 * `src/domain` source file, and the cheapest way to satisfy a presence gate is
 * a file that asserts the module EXISTS:
 *
 *   expect(UserSchema).toBeDefined()               // importExistence
 *   expect(typeof parseConfig).toBe('function')    // typeofImport
 *   expect(EmailActionSchema).toBe(EmailSendActionSchema) // importIdentity
 *   test('works', () => { parse(input) })          // testWithoutAssertion
 *
 * Every one of those holds for as long as the file links — the module graph
 * and the type checker already prove it before the test body runs — so none
 * can fail on a behavioural regression. (`expect(x).toBe(x)` on the SAME
 * operand, the fifth shape, is reported in every scope as part of check 2.)
 *
 * `testWithoutAssertion` resolves one hop: a test whose body calls a helper
 * declared in the same file is credited with that helper's `expect` calls, and
 * any call whose name starts with `expect`/`assert`/`verify` counts as an
 * assertion. A `throw` statement counts too. Anything further away is invisible
 * and must be silenced with a line comment saying where the assertion lives.
 *
 * NOT CHECKED, ON PURPOSE: `expect(await effect).not.toThrow()`. Under Bun
 * `not.toThrow()` on a non-function fails with "Expected value must be a
 * function", including through `.resolves`. The shape is a broken test, not a
 * vacuous one, and the runner already reports it.
 *
 * The option is OFF for `specs/`: Playwright tests legitimately assert through
 * page helpers, and `playwright/expect-expect` is already off there by choice.
 */

// =============================================================================
// Vocabulary
// =============================================================================

/**
 * Query helpers whose return value is constructed on EVERY path, so asserting
 * its mere existence is a tautology.
 *
 * `executeQuery` returns `{ rows: [], rowCount: 0 }` on the SQLite branch
 * (`specs/fixtures/database.ts`) and `{ rows, rowCount }` on the Postgres
 * branch (`specs/fixtures.ts`). Neither branch can produce `undefined`; a
 * missing table throws instead. So `expect(result).toBeDefined()` states only
 * that the helper returned, which the preceding `await` already established.
 */
const ALWAYS_DEFINED_HELPERS = new Set(['executeQuery'])

/** Matchers that only assert "this value exists". */
const EXISTENCE_MATCHERS = new Set(['toBeDefined', 'toBeTruthy'])

/** Matchers that assert existence when NEGATED. */
const NEGATED_EXISTENCE_MATCHERS = new Set(['toBeUndefined', 'toBeNull'])

/** Matchers that compare a subject against an expected value. */
const EQUALITY_MATCHERS = new Set(['toBe', 'toEqual', 'toStrictEqual'])

/** Chain segments that may sit between `expect(x)` and the matcher. */
const CHAIN_SEGMENTS = new Set(['not', 'resolves', 'rejects'])

/**
 * Names whose value is a non-negative-by-construction quantity.
 *
 * `expect(n).toBeGreaterThanOrEqual(0)` is only vacuous when `n` CANNOT be
 * negative. A balance, a delta, or a temperature can be, so the check is
 * name-gated the same way `no-inline-permission-ladder` gates on operand names
 * rather than on the literal alone.
 */
const NON_NEGATIVE_NAMES = /(?:count|length|size|total|rows?|records?|entries|items|results?)$/i

// =============================================================================
// AST helpers
// =============================================================================

interface AnyNode {
  readonly type: string
  readonly [key: string]: unknown
}

const asAny = (node: Node): AnyNode => node as unknown as AnyNode

/** The static property name of a member expression, or `undefined`. */
const propertyName = (node: AnyNode): string | undefined => {
  const property = node['property'] as AnyNode | undefined
  if (!property) return undefined
  if (node['computed'] === true) {
    return property.type === 'Literal' && typeof property['value'] === 'string'
      ? (property['value'] as string)
      : undefined
  }
  return property.type === 'Identifier' ? (property['name'] as string) : undefined
}

/** Strip wrappers that carry no value information. */
const unwrap = (node: AnyNode | undefined): AnyNode | undefined => {
  let current = node
  while (
    current &&
    (current.type === 'TSAsExpression' ||
      current.type === 'TSNonNullExpression' ||
      current.type === 'TSSatisfiesExpression' ||
      current.type === 'ChainExpression' ||
      current.type === 'ParenthesizedExpression')
  ) {
    current = current['expression'] as AnyNode | undefined
  }
  return current
}

/** A parsed `expect(subject)[.not][.resolves].matcher(...)` call. */
interface ExpectCall {
  readonly subject: AnyNode | undefined
  readonly matcher: string
  readonly negated: boolean
  readonly args: readonly AnyNode[]
}

/**
 * Read a matcher call back to its `expect(...)` root.
 *
 * Returns `undefined` for anything that is not an `expect` chain, including a
 * chain interrupted by a segment this rule does not model — deliberately, since
 * mis-modelling the chain would mis-attribute negation and invert a verdict.
 */
const readExpectCall = (node: AnyNode): ExpectCall | undefined => {
  const callee = unwrap(node['callee'] as AnyNode)
  if (!callee || callee.type !== 'MemberExpression') return undefined

  const matcher = propertyName(callee)
  if (matcher === undefined) return undefined

  let negated = false
  let current = unwrap(callee['object'] as AnyNode)
  while (current && current.type === 'MemberExpression') {
    const segment = propertyName(current)
    if (segment === undefined || !CHAIN_SEGMENTS.has(segment)) return undefined
    if (segment === 'not') negated = !negated
    current = unwrap(current['object'] as AnyNode)
  }

  if (!current || current.type !== 'CallExpression') return undefined
  const root = unwrap(current['callee'] as AnyNode)
  if (!root || root.type !== 'Identifier' || root['name'] !== 'expect') return undefined

  const expectArgs = (current['arguments'] as AnyNode[] | undefined) ?? []
  return {
    subject: unwrap(expectArgs[0]),
    matcher,
    negated,
    args: ((node['arguments'] as AnyNode[] | undefined) ?? []).map((a) => unwrap(a) as AnyNode),
  }
}

// =============================================================================
// Local single-hop resolution
// =============================================================================

/** Find the variable an identifier refers to, walking the scope chain outward. */
const resolveVariable = (context: Rule.RuleContext, node: AnyNode): Scope.Variable | undefined => {
  if (node.type !== 'Identifier') return undefined
  const name = node['name'] as string
  let scope: Scope.Scope | null = context.sourceCode.getScope(node as unknown as Node)
  while (scope) {
    const found = scope.variables.find((variable) => variable.name === name)
    if (found) return found
    scope = scope.upper
  }
  return undefined
}

/**
 * The initializer of a variable that is assigned EXACTLY ONCE.
 *
 * A variable written more than once has no single initializer to reason about,
 * so it is treated as unresolvable rather than as its first value — reading the
 * first write would let a reassignment turn a real assertion into a reported
 * tautology.
 */
const singleAssignmentInit = (variable: Scope.Variable | undefined): AnyNode | undefined => {
  if (!variable) return undefined
  const writes = variable.references.filter((reference) => reference.isWrite())
  if (writes.length > 1) return undefined
  const definition = variable.defs[0]
  if (!definition || definition.type !== 'Variable') return undefined
  const init = (definition.node as unknown as AnyNode)['init'] as AnyNode | undefined
  return unwrap(init)
}

/** True when the expression is `await <helper>(…)` for an always-defined helper. */
const isAlwaysDefinedCall = (node: AnyNode | undefined): boolean => {
  const awaited = node?.type === 'AwaitExpression' ? unwrap(node['argument'] as AnyNode) : node
  if (!awaited || awaited.type !== 'CallExpression') return false
  const callee = unwrap(awaited['callee'] as AnyNode)
  if (!callee) return false
  const name = callee.type === 'Identifier' ? (callee['name'] as string) : propertyName(callee)
  return name !== undefined && ALWAYS_DEFINED_HELPERS.has(name)
}

/** Sentinel for "this node is not a primitive literal". Distinct from `undefined`,
 *  which is itself a value a literal comparison could legitimately carry. */
const NOT_A_LITERAL = Symbol('not-a-literal')

/**
 * The literal value of a node, if it is a primitive literal.
 *
 * `-1` parses as a `UnaryExpression` wrapping the literal `1`, not as a literal
 * — so a negative numeric bound is unwrapped explicitly. Without this,
 * `toBeGreaterThan(-1)` reads as "no literal bound" and the check goes silent
 * on the exact spelling it exists to catch.
 */
const literalValue = (node: AnyNode | undefined): unknown => {
  if (!node) return NOT_A_LITERAL
  if (node.type === 'UnaryExpression' && (node['operator'] === '-' || node['operator'] === '+')) {
    const inner = literalValue(unwrap(node['argument'] as AnyNode))
    if (typeof inner !== 'number') return NOT_A_LITERAL
    return node['operator'] === '-' ? -inner : inner
  }
  if (node.type !== 'Literal') return NOT_A_LITERAL
  return node['value']
}

/** The name an operand READS as, peeling member access to its last segment. */
const tailName = (node: AnyNode | undefined): string | undefined => {
  if (!node) return undefined
  if (node.type === 'Identifier') return node['name'] as string
  if (node.type === 'MemberExpression') return propertyName(node)
  if (node.type === 'AwaitExpression') return tailName(unwrap(node['argument'] as AnyNode))
  return undefined
}

/**
 * True for an identifier or a non-computed member chain over one — the only
 * operands whose source text is a faithful identity. A call, an index by a
 * variable, or an `await` can produce a different value on each evaluation.
 */
const isPureReference = (node: AnyNode | undefined): boolean => {
  if (!node) return false
  if (node.type === 'Identifier' || node.type === 'ThisExpression') return true
  if (node.type !== 'MemberExpression') return false
  if (node['computed'] === true && literalValue(node['property'] as AnyNode) === NOT_A_LITERAL) {
    return false
  }
  return isPureReference(unwrap(node['object'] as AnyNode))
}

// =============================================================================
// Unit-test shapes: module bindings
// =============================================================================

/** The root identifier of a member chain (`a` in `a.b.c`), or the node itself. */
const rootIdentifier = (node: AnyNode | undefined): AnyNode | undefined => {
  let current = node
  while (current && current.type === 'MemberExpression') {
    current = unwrap(current['object'] as AnyNode)
  }
  return current?.type === 'Identifier' ? current : undefined
}

/**
 * True when the operand IS a module export, as opposed to a value computed from
 * one: a bare import binding (`UserSchema`), or a member of a NAMESPACE import
 * (`Mod.parse`). A member of a NAMED import (`config.port`) is data read off an
 * exported object and is deliberately not treated as a module binding — it can
 * legitimately be absent.
 */
const isModuleBinding = (context: Rule.RuleContext, node: AnyNode | undefined): boolean => {
  if (!node) return false
  const root = rootIdentifier(node)
  if (!root) return false
  const definition = resolveVariable(context, root)?.defs[0]
  if (!definition || definition.type !== 'ImportBinding') return false
  if (node.type === 'Identifier') return true
  return (definition.node as unknown as AnyNode).type === 'ImportNamespaceSpecifier'
}

// =============================================================================
// Unit-test shapes: tests without an assertion
// =============================================================================

/** Test-registering callees: `test`, `it`, and their modifiers that still RUN. */
const TEST_FUNCTIONS = new Set(['test', 'it'])
const RUNNING_MODIFIERS = new Set(['only', 'serial', 'concurrent'])

/** A call whose name starts with one of these is an assertion in its own right. */
const ASSERTION_CALL = /^(?:expect|assert|verify)/

/** True when `callee` registers a test that runs (not `.todo`, `.skip`, `.failing`). */
const isRunningTestCallee = (callee: AnyNode | undefined): boolean => {
  if (!callee) return false
  if (callee.type === 'Identifier') return TEST_FUNCTIONS.has(callee['name'] as string)
  if (callee.type === 'CallExpression') {
    // test.each(table)('name', fn) — the inner callee is `test.each`.
    const inner = unwrap(callee['callee'] as AnyNode)
    return (
      inner?.type === 'MemberExpression' &&
      propertyName(inner) === 'each' &&
      isRunningTestCallee(unwrap(inner['object'] as AnyNode))
    )
  }
  if (callee.type !== 'MemberExpression') return false
  const modifier = propertyName(callee)
  return (
    modifier !== undefined &&
    RUNNING_MODIFIERS.has(modifier) &&
    isRunningTestCallee(unwrap(callee['object'] as AnyNode))
  )
}

const isFunctionNode = (node: AnyNode | undefined): boolean =>
  node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression'

/** The function node a callee identifier names in this file, one hop. */
const localFunctionOf = (context: Rule.RuleContext, callee: AnyNode): AnyNode | undefined => {
  if (callee.type !== 'Identifier') return undefined
  const definition = resolveVariable(context, callee)?.defs[0]
  if (!definition) return undefined
  const declared = definition.node as unknown as AnyNode
  if (definition.type === 'FunctionName') return declared
  if (definition.type !== 'Variable') return undefined
  const init = unwrap(declared['init'] as AnyNode | undefined)
  return isFunctionNode(init) ? init : undefined
}

/**
 * True when a function body asserts anything: references `expect`, calls an
 * `expect*`/`assert*`/`verify*` helper, throws, or calls a same-file helper
 * that does (followed `depth` hops).
 */
const containsAssertion = (
  context: Rule.RuleContext,
  root: AnyNode,
  depth: number,
  seen: Set<AnyNode>
): boolean => {
  if (seen.has(root)) return false
  seen.add(root)
  const keys = context.sourceCode.visitorKeys
  const stack: AnyNode[] = [root]
  while (stack.length > 0) {
    const node = stack.pop() as AnyNode
    if (node.type === 'Identifier' && node['name'] === 'expect') return true
    if (node.type === 'ThrowStatement') return true
    if (node.type === 'CallExpression') {
      const callee = unwrap(node['callee'] as AnyNode)
      const name = callee?.type === 'Identifier' ? (callee['name'] as string) : undefined
      if (name !== undefined && ASSERTION_CALL.test(name)) return true
      const helper = callee && depth > 0 ? localFunctionOf(context, callee) : undefined
      if (helper && containsAssertion(context, helper, depth - 1, seen)) return true
    }
    for (const key of keys[node.type] ?? []) {
      const child = node[key] as AnyNode | AnyNode[] | null | undefined
      if (Array.isArray(child)) {
        for (const item of child) if (item && typeof item.type === 'string') stack.push(item)
      } else if (child && typeof child.type === 'string') {
        stack.push(child)
      }
    }
  }
  return false
}

// =============================================================================
// Top-level regex alternation
// =============================================================================

/**
 * True when a regex source contains a `|` at nesting depth zero.
 *
 * Depth-zero is the load-bearing part: `/(a|b)c/` constrains the match, while
 * `/a|b/` accepts either half independently — so a short, unanchored branch can
 * satisfy the whole assertion no matter what the long branch demanded.
 *
 * Character classes are skipped wholesale: `|` inside `[...]` is a literal.
 */
export const hasTopLevelAlternation = (source: string): boolean => {
  let depth = 0
  let inClass = false
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    if (char === '\\') {
      index += 1
      continue
    }
    if (inClass) {
      if (char === ']') inClass = false
      continue
    }
    if (char === '[') inClass = true
    else if (char === '(') depth += 1
    else if (char === ')') depth -= 1
    else if (char === '|' && depth === 0) return true
  }
  return false
}

// =============================================================================
// Messages
// =============================================================================

const VACUOUS_QUERY_MESSAGE =
  "`expect(…).{{matcher}}()` on an `executeQuery` result cannot fail. The helper builds `{ rows, rowCount }` on every path — SQLite returns `{ rows: [], rowCount: 0 }` and Postgres returns the driver's object — so this only restates that the `await` resolved. Assert the DATA instead: `expect(result.rowCount).toBe(n)`, `expect(result.rows).toHaveLength(n)`, or `expect(result.rows[0].some_column).toBe(value)`. If the query genuinely has no observable effect to check, the test needs a different oracle, not a weaker assertion."

const TAUTOLOGY_MESSAGE =
  'This assertion compares a value against itself and can never fail. It is a placeholder, not a check — and because it sits under a `test.step()` naming a real acceptance-criterion ID, the coverage validator counts that criterion as covered while nothing is verified. Assert the actual post-condition, or delete the step and mark the criterion `.fixme()` so it reports as unimplemented instead of as green.'

const NON_NEGATIVE_MESSAGE =
  '`{{name}}` cannot be negative, so `toBeGreaterThanOrEqual(0)` holds for every possible run — including the run where the feature produced nothing at all. Assert the count the behaviour actually implies (`toBe(n)`), or a floor that a broken implementation would miss (`toBeGreaterThan(0)`).'

const ALTERNATION_MESSAGE =
  "This `toMatch` regex has a top-level `|`, so either half satisfies it on its own. That is how `/respectDoNotTrack…true|doNotTrack/` passes against `respectDoNotTrack: false` — the short branch matches inside the long branch's own name. Anchor the alternation inside a group (`/(?:a|b)/` with surrounding context), or split it into two assertions. If both branches are genuinely acceptable, disable this line with a comment saying why."

const SAME_OPERAND_MESSAGE =
  'Both sides of this comparison are `{{operand}}`, so it holds on every run whatever the code under test does. Compare the value against what the behaviour should produce — a literal, a fixture, or the result of a second, independent computation.'

const IMPORT_EXISTENCE_MESSAGE =
  '`expect({{operand}}).{{matcher}}()` asserts that a module export exists. It cannot fail while the file links — the import and the type checker already proved it before the test ran — so it satisfies Test File Presence without testing anything. Exercise the export instead: decode a valid and an invalid input through the schema, call the function and assert its result.'

const TYPEOF_IMPORT_MESSAGE =
  "`typeof {{operand}}` is fixed by the module's own declaration and checked by the compiler, so this assertion cannot fail. Call `{{operand}}` and assert what it returns for an input whose expected output you know."

const IMPORT_IDENTITY_MESSAGE =
  'This compares two module exports for identity. It restates how the modules are wired, which the import graph already fixes, and no behavioural regression can make it fail. Assert what the export DOES — decode an input through it and check the result — so a change of behaviour, not a change of wiring, is what turns it red.'

const NO_ASSERTION_MESSAGE =
  'This test asserts nothing: its body has no `expect`, no `assert*`/`expect*`/`verify*` call, no `throw`, and calls no same-file helper that has one. It passes as long as the code does not crash, which is a much weaker claim than its title. Add the assertion the title promises. If the assertion genuinely lives in a helper this rule cannot follow, disable this line with a comment naming that helper.'

// =============================================================================
// Rule
// =============================================================================

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow assertions that cannot fail: existence checks on always-constructed query results, self-comparisons, non-negative floors on counts, top-level regex alternations, and (opt-in, for unit tests) presence checks on module exports and tests with no assertion.',
    },
    schema: [
      {
        type: 'object',
        properties: {
          reportRegexAlternation: { type: 'boolean' },
          unitTestShapes: { type: 'boolean' },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      vacuousQueryExistence: VACUOUS_QUERY_MESSAGE,
      tautologicalComparison: TAUTOLOGY_MESSAGE,
      vacuousNonNegative: NON_NEGATIVE_MESSAGE,
      ambiguousAlternation: ALTERNATION_MESSAGE,
      sameOperandComparison: SAME_OPERAND_MESSAGE,
      importExistence: IMPORT_EXISTENCE_MESSAGE,
      typeofImport: TYPEOF_IMPORT_MESSAGE,
      importIdentity: IMPORT_IDENTITY_MESSAGE,
      testWithoutAssertion: NO_ASSERTION_MESSAGE,
    },
  },
  create(context) {
    /** Check 1 — existence assertion on an always-constructed query result. */
    const checkQueryExistence = (node: AnyNode, call: ExpectCall): boolean => {
      const asserted = call.negated
        ? NEGATED_EXISTENCE_MATCHERS.has(call.matcher)
        : EXISTENCE_MATCHERS.has(call.matcher)
      if (!asserted) return false

      const direct = isAlwaysDefinedCall(call.subject)
      const viaLocal =
        !direct &&
        call.subject !== undefined &&
        isAlwaysDefinedCall(singleAssignmentInit(resolveVariable(context, call.subject)))
      if (!direct && !viaLocal) return false

      context.report({
        node: node as unknown as Node,
        messageId: 'vacuousQueryExistence',
        data: { matcher: call.matcher },
      })
      return true
    }

    /** Check 2 — a comparison whose two sides are the same literal, or the same operand. */
    const checkTautology = (node: AnyNode, call: ExpectCall): boolean => {
      if (call.negated || !EQUALITY_MATCHERS.has(call.matcher)) return false
      // Same operand: expect(x).toBe(x), expect(a.b).toEqual(a.b)
      const text = (operand: AnyNode): string =>
        context.sourceCode.getText(operand as unknown as Node)
      if (
        isPureReference(call.subject) &&
        isPureReference(call.args[0]) &&
        text(call.subject as AnyNode) === text(call.args[0] as AnyNode)
      ) {
        context.report({
          node: node as unknown as Node,
          messageId: 'sameOperandComparison',
          data: { operand: text(call.subject as AnyNode) },
        })
        return true
      }
      const expected = literalValue(call.args[0])
      if (expected === NOT_A_LITERAL) return false

      // Direct: expect(true).toBe(true)
      const direct = literalValue(call.subject)
      // Laundered: const settled = true; expect(settled).toBe(true)
      const viaLocal =
        direct === NOT_A_LITERAL && call.subject !== undefined
          ? literalValue(singleAssignmentInit(resolveVariable(context, call.subject)))
          : NOT_A_LITERAL

      const actual = direct === NOT_A_LITERAL ? viaLocal : direct
      if (actual === NOT_A_LITERAL || !Object.is(actual, expected)) return false

      context.report({ node: node as unknown as Node, messageId: 'tautologicalComparison' })
      return true
    }

    /** Check 3 — a non-negative floor on a quantity that cannot be negative. */
    const checkNonNegativeFloor = (node: AnyNode, call: ExpectCall): boolean => {
      if (call.negated) return false
      const bound = literalValue(call.args[0])
      const isZeroFloor = call.matcher === 'toBeGreaterThanOrEqual' && bound === 0
      const isMinusOneFloor = call.matcher === 'toBeGreaterThan' && bound === -1
      if (!isZeroFloor && !isMinusOneFloor) return false

      const name = tailName(call.subject)
      if (name === undefined || !NON_NEGATIVE_NAMES.test(name)) return false

      context.report({
        node: node as unknown as Node,
        messageId: 'vacuousNonNegative',
        data: { name },
      })
      return true
    }

    /**
     * Check 4 — a `toMatch` regex whose top-level `|` makes either half
     * sufficient. OPT-IN: see the module header for why the benign case
     * dominates and this is off by default.
     */
    const reportRegexAlternation =
      (context.options[0] as { reportRegexAlternation?: boolean } | undefined)
        ?.reportRegexAlternation === true

    const checkAlternation = (node: AnyNode, call: ExpectCall): boolean => {
      if (!reportRegexAlternation || call.negated || call.matcher !== 'toMatch') return false
      const pattern = call.args[0]
      const regex = pattern?.['regex'] as { pattern?: string } | undefined
      if (!regex?.pattern || !hasTopLevelAlternation(regex.pattern)) return false

      context.report({ node: node as unknown as Node, messageId: 'ambiguousAlternation' })
      return true
    }

    // =========================================================================
    // Unit-test shapes (opt-in) — see the module header
    // =========================================================================

    const unitTestShapes =
      (context.options[0] as { unitTestShapes?: boolean } | undefined)?.unitTestShapes === true

    /** Check 5 — an existence matcher on a module export. */
    const checkImportExistence = (node: AnyNode, call: ExpectCall): boolean => {
      const asserted = call.negated
        ? NEGATED_EXISTENCE_MATCHERS.has(call.matcher)
        : EXISTENCE_MATCHERS.has(call.matcher)
      if (!asserted || !isModuleBinding(context, call.subject)) return false
      context.report({
        node: node as unknown as Node,
        messageId: 'importExistence',
        data: {
          operand: context.sourceCode.getText(call.subject as unknown as Node),
          matcher: call.negated ? `not.${call.matcher}` : call.matcher,
        },
      })
      return true
    }

    /** Check 6 — `expect(typeof <module export>).toBe('<type>')`. */
    const checkTypeofImport = (node: AnyNode, call: ExpectCall): boolean => {
      if (call.negated || !EQUALITY_MATCHERS.has(call.matcher)) return false
      if (typeof literalValue(call.args[0]) !== 'string') return false
      const subject = call.subject
      if (subject?.type !== 'UnaryExpression' || subject['operator'] !== 'typeof') return false
      const operand = unwrap(subject['argument'] as AnyNode)
      if (!isModuleBinding(context, operand)) return false
      context.report({
        node: node as unknown as Node,
        messageId: 'typeofImport',
        data: { operand: context.sourceCode.getText(operand as unknown as Node) },
      })
      return true
    }

    /**
     * Check 7 — two module exports compared for identity.
     *
     * `toBe` only, and never between two SCREAMING_CASE constants: those are
     * usually primitives DUPLICATED on purpose across a bundle boundary (an
     * island cannot import the server module that owns the literal), and an
     * equality between two independently written literals is a real sync
     * check. Two PascalCase exports compared by identity are one object under
     * two names — an alias — and the comparison restates the import graph.
     */
    const checkImportIdentity = (node: AnyNode, call: ExpectCall): boolean => {
      if (call.negated || call.matcher !== 'toBe') return false
      if (!isModuleBinding(context, call.subject) || !isModuleBinding(context, call.args[0])) {
        return false
      }
      const constant = /^[A-Z][A-Z0-9_]*$/
      if (
        constant.test(tailName(call.subject) ?? '') ||
        constant.test(tailName(call.args[0]) ?? '')
      ) {
        return false
      }
      context.report({ node: node as unknown as Node, messageId: 'importIdentity' })
      return true
    }

    /** Check 8 — a running test whose body asserts nothing. */
    const checkTestWithoutAssertion = (node: AnyNode): void => {
      if (!isRunningTestCallee(unwrap(node['callee'] as AnyNode))) return
      const args = (node['arguments'] as AnyNode[] | undefined) ?? []
      const body = args.map((a) => unwrap(a)).find((a) => isFunctionNode(a))
      if (!body || containsAssertion(context, body, 2, new Set())) return
      context.report({ node: node as unknown as Node, messageId: 'testWithoutAssertion' })
    }

    return {
      CallExpression(node): void {
        if (unitTestShapes) checkTestWithoutAssertion(asAny(node))
        const call = readExpectCall(asAny(node))
        if (!call) return
        // At most one finding per assertion: the checks are mutually exclusive
        // by matcher, and reporting twice on one node reads as two defects.
        void (
          checkQueryExistence(asAny(node), call) ||
          checkTautology(asAny(node), call) ||
          checkNonNegativeFloor(asAny(node), call) ||
          checkAlternation(asAny(node), call) ||
          (unitTestShapes &&
            (checkImportExistence(asAny(node), call) ||
              checkTypeofImport(asAny(node), call) ||
              checkImportIdentity(asAny(node), call)))
        )
      },
    }
  },
}

export default rule
