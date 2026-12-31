/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-unbounded-promise-fanout`
 *
 * Bans a raw `Promise.all` / `Promise.allSettled` that runs inside — or is fed
 * into — an Effect boundary, steering to `Effect.all(..., { concurrency: n })`.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * `Promise.all` has no width parameter. Its concurrency is whatever the array
 * length happens to be, so the fan-out width of a database call site becomes an
 * emergent property of the data rather than a reviewable argument. When that
 * emergent width reaches `DEFAULT_DATABASE_POOL_MAX` (10), one request holds
 * every pooled connection and unrelated endpoints, down to a session lookup,
 * time out with it.
 *
 * `Effect.all` makes the ceiling a required, reviewable argument. That is the
 * whole point: not "fewer queries" but "a stated width".
 *
 * NOT A LATENCY PROBLEM. An `Effect.timeout` around the fan-out does NOT help:
 * interrupting the fiber does not cancel the underlying driver promise, so the
 * abandoned query keeps its pooled connection until it completes. An
 * Effect-level timeout bounds the RESPONSE, never the RESOURCE. Bounded fan-out
 * is the only back-pressure. See
 * `docs/architecture/patterns/bounded-database-fan-out.md`.
 *
 * WHAT IT MATCHES (purely syntactic — no type information)
 * -------------------------------------------------------
 * A `Promise.all` / `Promise.allSettled` call is reported when either holds:
 *
 *   1. LEXICALLY INSIDE a boundary — it is nested (at any depth) within the function
 *      passed as `try:` to `Effect.tryPromise({ ... })`, or within a function passed
 *      directly to `Effect.promise(...)` / `Effect.tryPromise(...)`. This is the
 *      exact shape: `Effect.tryPromise({ try: async () => Promise.all(xs.map(query))
 *      })`.
 *
 *   2. ONE HOP FROM a boundary — it sits in a named function of the SAME module
 *      that is itself called from inside such a boundary callback. This is the
 *      "feeding an Effect" case: the fan-out is extracted into a helper, but the
 *      pool pressure is identical.
 *
 * Resolution FOR THIS MATCHER is deliberately same-module and one-hop. It is a
 * proxy, not a call graph: a cross-module helper is not followed. False
 * negatives are accepted; false positives are handled by
 * `eslint-disable-next-line` WITH A WRITTEN REASON, which is the repo's existing
 * idiom for justified exceptions and forces the safety argument to be stated
 * rather than assumed.
 *
 * Note the scope of that sentence. It describes the Promise -> Effect matcher
 * above and nothing else. The runner mode below resolves TRANSITIVELY within a
 * module and ACROSS a module boundary when the binding is imported from a
 * declared runner area — a deliberate divergence, documented in its own
 * section. Do not "restore consistency" by narrowing the runner mode to one
 * hop: it would miss real fan-outs.
 *
 * THE `boundaries` OPTION (repository `wrap` sites)
 * -------------------------------------------------
 * `src/infrastructure/database/repositories/**` reaches Effect through the
 * repository-scoped `wrap` helper (`sql/db-effect.ts`: `makeDbWrap` → `dbEffect`
 * → `Effect.tryPromise`), not through a literal `Effect.tryPromise` call. Those
 * sites are structurally identical to case 1 but invisible to a syntactic match
 * on `Effect.*`.
 *
 * `{ boundaries: ['wrap', 'dbEffect'] }` names those extra callees, so a
 * `Promise.all` inside (or one hop from) a `wrap` callback reports like any
 * other. `eslint/concurrency.config.ts` passes it; the option stays configurable
 * rather than hard-coded so the rule keeps working for callers that spell their
 * boundary differently.
 *
 * THE `runners` OPTION - THE OTHER ARROW (Effect -> Promise)
 * ----------------------------------------------------------
 * Everything above matches the Promise -> Effect direction: a `Promise.all`
 * that sits INSIDE a callback handed to a boundary. Presentation points the
 * arrow the other way:
 *
 *     Promise.all(xs.map((x) => runTableProgram(Effect.gen(...))))
 *
 * `runTableProgram` (`infrastructure/layers/table-layer.ts`) receives an
 * ALREADY-BUILT Effect and calls `Effect.runPromise` on it. It is a RUNNER, not
 * a boundary: no callback of its is ever on the ancestor chain, so
 * `isInsideBoundary` is false at every step, and `boundaries` cannot express it
 * either - that option expects a call whose ARGUMENT is a function, and a
 * runner receives an Effect.
 *
 * `{ runners: [...] }` turns the mode on and names the wrappers. `Effect.run*`
 * (`runPromise`, `runPromiseExit`, `runPromiseWith`, `runFork`) always counts
 * once the mode is on; the option adds the project's own wrappers. The mode is
 * OFF unless `runners` is present, so a config that omits it runs the Promise
 * -> Effect matcher alone.
 *
 * A `Promise.all` reports under this mode when its ARGUMENT subtree reaches a
 * runner, either directly or through same-module named functions whose bodies
 * run one. The hop matters: an outer `Promise.all` that calls a helper such as
 * `isFileKeyReferencedElsewhere` names no runner itself, only the helper does.
 *
 * THE HOP IS TRANSITIVE, TO A FIXED POINT
 * ----------------------------------------
 * In the chain `Promise.all` -> `executeToolCall` -> `executeQuery` ->
 * `Effect.runPromise`, a depth-1 hop sees nothing. The closure iterates over
 * same-module identifier calls until it stops growing. That is cheap (names in
 * one file).
 *
 * THE `runnerModules` OPTION - A RUNNER TWO MODULES AWAY
 * ------------------------------------------------------
 * The last shape reaches its runner like this:
 *
 *     const resolveUserRole = async (userId) => {
 *       const { getUserRole } = await import('@/application/use-cases/tables/user-role')
 *       return getUserRole(userId)   // <- getUserRole calls Effect.runPromise
 *     }
 *     Promise.all(entries.map((entry) => resolveUserRole(entry.userId)))
 *
 * Nothing in that module names a runner. `getUserRole` is a binding from
 * ANOTHER module, arriving through a dynamic import, so no same-module analysis
 * at any depth can see it.
 *
 * `{ runnerModules: ['@/application/use-cases/'] }` resolves it by the MODULE a
 * binding comes from - a rule about provenance, deliberately NOT a list of
 * function names, because a name list is the artifact that rots. Both spellings
 * feed it (static `import` and dynamic `await import`) and both call shapes are
 * matched: a named binding against an `Identifier` callee, a namespace binding
 * (`import * as m`, or `const m = await import(...)`) against a
 * `MemberExpression` object. Presence of the key arms the shape; absence keeps
 * the prior behaviour exactly, same discipline as `runners`.
 *
 * WHAT IT DOES NOT FOLLOW
 * -------------------------------
 * A runner reached through a helper imported from a module OUTSIDE
 * `runnerModules` (a relative presentation sibling, say) is not followed, and
 * deliberately so: listing relative siblings would make every same-directory
 * helper a presumed runner, which is a precision collapse.
 *
 * FIXED-WIDTH LITERALS ARE EXEMPT, AS A RULE AND NOT AS A LIST
 * ------------------------------------------------------------
 * `Promise.all([a, b])` is not this hazard. The whole complaint is that
 * `Promise.all`'s width is EMERGENT - whatever the array length happens to be
 * at runtime, so no reviewer can bound it. A spread-free array literal has a
 * width you count by reading it: that is already a stated ceiling, just spelled
 * positionally rather than as a `concurrency` argument. So the exemption is a
 * property of the SHAPE - "the COLLECTION argument is an `ArrayExpression`
 * containing no `SpreadElement`" - and never a per-site allowance.
 * `Promise.all([...xs.map(f)])` is NOT exempt: the spread puts the emergent
 * width straight back. Note the exemption is deliberately about reviewability,
 * not size: a 40-element literal would still pass, and would still be visible
 * to any reader, which is the property the rule actually defends.
 *
 * WHERE THE EXEMPTION APPLIES, EXACTLY - it is NOT all three matchers
 * -------------------------------------------------------------------
 * Two of the three matchers exempt the shape; the boundary matcher does not,
 * and that asymmetry is deliberate:
 *
 *   - `unboundedRunnerFanout` (Promise over runners): EXEMPT. The width is the
 *     literal's length.
 *   - `unboundedConcurrency` (`Effect.*(..., { concurrency: 'unbounded' })`):
 *     EXEMPT. `'unbounded'` means "as wide as the collection", and when the
 *     collection is a spread-free literal that is a number the reader counts -
 *     identical reasoning, so the same shape rule. The collection sits at
 *     argument 0 here (`Effect.all(xs, opts)`, `Effect.forEach(xs, f, opts)`),
 *     not as a sole argument, which is why {@link isFixedWidthEffectFanout}
 *     exists beside {@link isFixedWidthLiteralFanout} instead of one predicate
 *     serving both. `Effect.allWith` is data-last - its argument 0 IS the
 *     options object - so it is never exempt, correctly: the collection is not
 *     at the call site to be counted.
 *   - `unboundedFanout` (Promise inside/feeding an Effect boundary): NOT
 *     exempt: `Effect.promise(() => Promise.all([queryA(), queryB()]))`
 *     reports.
 *
 * Exempting the boundary matcher would REMOVE coverage on an armed glob
 * (`src/infrastructure/database/**`, `src/application/**`). Only an
 * ObjectExpression record (`Effect.all({ a, b }, ...)`) is likewise left
 * unexempt.
 */

import type { Rule } from 'eslint'

/** Promise combinators that fan out with no expressible width. */
const FANOUT_COMBINATORS = new Set(['all', 'allSettled'])

/**
 * `Effect.*` combinators that accept a `concurrency` option. Passing them
 * `{ concurrency: 'unbounded' }` recreates exactly the hazard this rule exists
 * to prevent — an unreviewable fan-out width — through the rule's own
 * recommended API.
 */
const EFFECT_FANOUT_MEMBERS = new Set(['all', 'allSuccesses', 'allWith', 'forEach'])

/** `Effect.*` members whose callback argument is an Effect boundary. */
const EFFECT_BOUNDARY_MEMBERS = new Set(['tryPromise', 'promise'])

/**
 * `Effect.*` members that RUN an already-built Effect, converting it to a
 * Promise. These point the opposite way from {@link EFFECT_BOUNDARY_MEMBERS}:
 * a boundary takes a callback and yields an Effect, a runner takes an Effect
 * and yields a Promise. `Promise.all` over N runner calls is therefore N
 * concurrent Effects against the shared pool, with no width anywhere.
 */
const EFFECT_RUNNER_MEMBERS = new Set(['runPromise', 'runPromiseExit', 'runPromiseWith', 'runFork'])

/** Node shapes that introduce a new function scope. */
const FUNCTION_TYPES = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
])

/**
 * Any ESTree node, typed structurally.
 *
 * Deliberately NOT `estree.Node`: `@types/estree` is only a transitive
 * dependency of `eslint`, so importing it directly trips the Knip
 * unlisted-dependency check. The rule only ever needs `type` plus untyped
 * child access, which this covers.
 */
type AnyNode = { readonly type: string; readonly [key: string]: unknown }

const isFunctionNode = (node: AnyNode | undefined): boolean =>
  node !== undefined && FUNCTION_TYPES.has(node.type)

/** True for `Promise.all(...)` / `Promise.allSettled(...)`. */
const isPromiseFanout = (node: AnyNode): boolean => {
  if (node.type !== 'CallExpression') return false
  const callee = node['callee'] as AnyNode | undefined
  if (!callee || callee.type !== 'MemberExpression' || callee['computed'] === true) return false
  const object = callee['object'] as AnyNode | undefined
  const property = callee['property'] as AnyNode | undefined
  if (!object || object.type !== 'Identifier' || object['name'] !== 'Promise') return false
  if (!property || property.type !== 'Identifier') return false
  return FANOUT_COMBINATORS.has(property['name'] as string)
}

/** True when an argument is `{ ..., concurrency: 'unbounded', ... }`. */
const hasUnboundedConcurrencyOption = (arg: AnyNode): boolean => {
  if (arg.type !== 'ObjectExpression') return false
  const properties = (arg['properties'] as readonly AnyNode[] | undefined) ?? []
  return properties.some((property) => {
    if (property.type !== 'Property') return false
    const key = property['key'] as AnyNode | undefined
    const keyName =
      key?.type === 'Identifier'
        ? (key['name'] as string)
        : key?.type === 'Literal'
          ? String(key['value'])
          : undefined
    if (keyName !== 'concurrency') return false
    const value = property['value'] as AnyNode | undefined
    return value?.type === 'Literal' && value['value'] === 'unbounded'
  })
}

/**
 * True for `Effect.all(..., { concurrency: 'unbounded' })` and the other
 * {@link EFFECT_FANOUT_MEMBERS}. Reported unconditionally (no boundary walk):
 * the `Effect.*` call IS the Effect, so the pool exposure needs no wrapping
 * `tryPromise` to exist.
 */
const isUnboundedEffectFanout = (node: AnyNode): boolean => {
  if (node.type !== 'CallExpression') return false
  const callee = node['callee'] as AnyNode | undefined
  if (!callee || callee.type !== 'MemberExpression' || callee['computed'] === true) return false
  const object = callee['object'] as AnyNode | undefined
  const property = callee['property'] as AnyNode | undefined
  if (!object || object.type !== 'Identifier' || object['name'] !== 'Effect') return false
  if (!property || property.type !== 'Identifier') return false
  if (!EFFECT_FANOUT_MEMBERS.has(property['name'] as string)) return false
  const args = (node['arguments'] as readonly AnyNode[] | undefined) ?? []
  return args.some(hasUnboundedConcurrencyOption)
}

/**
 * True for `Effect.runPromise(...)` and friends.
 *
 * Recurses through a curried callee so `Effect.runPromiseWith(runtime)(program)`
 * - the shape used by the schema initializer - is matched at the OUTER call,
 * which is the node that actually produces the promise.
 */
const isEffectRunnerCall = (node: AnyNode): boolean => {
  if (node.type !== 'CallExpression') return false
  const callee = node['callee'] as AnyNode | undefined
  if (!callee) return false
  if (callee.type === 'CallExpression') return isEffectRunnerCall(callee)
  if (callee.type !== 'MemberExpression' || callee['computed'] === true) return false
  const object = callee['object'] as AnyNode | undefined
  const property = callee['property'] as AnyNode | undefined
  if (!object || object.type !== 'Identifier' || object['name'] !== 'Effect') return false
  if (!property || property.type !== 'Identifier') return false
  return EFFECT_RUNNER_MEMBERS.has(property['name'] as string)
}

/** True for a built-in `Effect.run*` call or a call to a named project runner. */
const isRunnerCall = (node: AnyNode, runnerNames: ReadonlySet<string>): boolean => {
  if (isEffectRunnerCall(node)) return true
  if (node.type !== 'CallExpression') return false
  const callee = node['callee'] as AnyNode | undefined
  return callee?.type === 'Identifier' && runnerNames.has(callee['name'] as string)
}

/** The string literal a static or dynamic import reads from, if it has one. */
const importSourceValue = (node: AnyNode): string | undefined => {
  const source = node['source'] as AnyNode | undefined
  if (source?.type === 'Literal' && typeof source['value'] === 'string') {
    return source['value']
  }
  // Some parsers emit `import(x)` as a CallExpression with an `Import` callee
  // rather than as an `ImportExpression`; the argument holds the specifier.
  const callee = node['callee'] as AnyNode | undefined
  if (node.type === 'CallExpression' && callee?.type === 'Import') {
    const [first] = (node['arguments'] as readonly AnyNode[] | undefined) ?? []
    if (first?.type === 'Literal' && typeof first['value'] === 'string') {
      return first['value'] as string
    }
  }
  return undefined
}

const isDynamicImport = (node: AnyNode): boolean =>
  node.type === 'ImportExpression' ||
  (node.type === 'CallExpression' && (node['callee'] as AnyNode | undefined)?.type === 'Import')

/** Local binding names introduced by an `ObjectPattern` destructuring. */
const objectPatternNames = (pattern: AnyNode): readonly string[] =>
  ((pattern['properties'] as readonly AnyNode[] | undefined) ?? []).flatMap((property) => {
    if (property.type !== 'Property') return []
    const value = property['value'] as AnyNode | undefined
    return value?.type === 'Identifier' ? [value['name'] as string] : []
  })

/**
 * Bindings a module pulls in from any of `prefixes`, split by CALL SHAPE.
 *
 * The split is not cosmetic: a named binding is invoked as `getUserRole(id)`
 * and a namespace binding as `mod.getUserRole(id)`, so one set is matched
 * against an `Identifier` callee and the other against a `MemberExpression`
 * object. Both the static and the dynamic (`await import(...)`) spellings feed
 * both sets — the dynamic form is the one that failure's sibling
 * used, and it carries its binding names on the DECLARATOR rather than on the
 * import node, which is why it needs its own branch.
 */
const importedBindingsFrom = (
  nodes: readonly AnyNode[],
  prefixes: readonly string[]
): { readonly named: ReadonlySet<string>; readonly namespaces: ReadonlySet<string> } => {
  const matches = (specifier: string | undefined): boolean =>
    specifier !== undefined && prefixes.some((prefix) => specifier.startsWith(prefix))

  const fromStatic = nodes.filter(
    (node) => node.type === 'ImportDeclaration' && matches(importSourceValue(node))
  )
  const staticSpecifiers = fromStatic.flatMap(
    (node) => (node['specifiers'] as readonly AnyNode[] | undefined) ?? []
  )
  const localName = (spec: AnyNode): readonly string[] => {
    const local = spec['local'] as AnyNode | undefined
    return local?.type === 'Identifier' ? [local['name'] as string] : []
  }

  // `const x = await import('...')` / `const { x } = await import('...')`.
  const dynamicDeclarators = nodes.filter((node) => {
    if (node.type !== 'VariableDeclarator') return false
    // `init` is NULL, not undefined, for an uninitialised `let x` — so this
    // must be a truthiness check. An `=== undefined` guard here crashed the
    // rule on the first real file it met.
    const init = (node['init'] ?? undefined) as AnyNode | undefined
    const importNode = init?.type === 'AwaitExpression' ? (init['argument'] as AnyNode) : init
    if (importNode === undefined || importNode === null) return false
    return isDynamicImport(importNode) && matches(importSourceValue(importNode))
  })
  const declaratorId = (node: AnyNode): AnyNode | undefined => node['id'] as AnyNode | undefined

  return {
    named: new Set([
      ...staticSpecifiers
        .filter((spec) => spec.type === 'ImportSpecifier' || spec.type === 'ImportDefaultSpecifier')
        .flatMap(localName),
      ...dynamicDeclarators.flatMap((node) => {
        const id = declaratorId(node)
        return id?.type === 'ObjectPattern' ? objectPatternNames(id) : []
      }),
    ]),
    namespaces: new Set([
      ...staticSpecifiers
        .filter((spec) => spec.type === 'ImportNamespaceSpecifier')
        .flatMap(localName),
      ...dynamicDeclarators.flatMap((node) => {
        const id = declaratorId(node)
        return id?.type === 'Identifier' ? [id['name'] as string] : []
      }),
    ]),
  }
}

/** True for `mod.anything(...)` where `mod` is a runner-module namespace binding. */
const isNamespaceRunnerCall = (node: AnyNode, namespaces: ReadonlySet<string>): boolean => {
  if (node.type !== 'CallExpression') return false
  const callee = node['callee'] as AnyNode | undefined
  if (!callee || callee.type !== 'MemberExpression' || callee['computed'] === true) return false
  const object = callee['object'] as AnyNode | undefined
  return object?.type === 'Identifier' && namespaces.has(object['name'] as string)
}

/**
 * True when `node` is an array literal whose length is readable at the call
 * site - i.e. it holds no `SpreadElement`.
 *
 * This is the single shape the fixed-width exemption is built on. A hole
 * (`[a, , b]`) is a `null` element, not a spread, and keeps the length fixed.
 */
const isSpreadFreeArrayLiteral = (node: AnyNode | undefined): boolean => {
  if (!node || node.type !== 'ArrayExpression') return false
  const elements = (node['elements'] as readonly (AnyNode | null)[] | undefined) ?? []
  return elements.every((element) => element === null || element.type !== 'SpreadElement')
}

/**
 * True when a `Promise.all` / `Promise.allSettled` fan-out width is lexically
 * fixed: the sole argument is an array literal with no spread element.
 *
 * `Promise.all([a, b])` states its ceiling positionally - a reader counts it -
 * so it is not the emergent-width hazard the rule exists to prevent. A spread
 * (`Promise.all([...xs.map(f)])`) restores the emergent width and is not exempt.
 * This is a shape rule, deliberately not a size threshold and never a per-site
 * list: see the header.
 */
const isFixedWidthLiteralFanout = (node: AnyNode): boolean => {
  const args = (node['arguments'] as readonly AnyNode[] | undefined) ?? []
  return args.length === 1 && isSpreadFreeArrayLiteral(args[0])
}

/**
 * The same exemption for `Effect.*(..., { concurrency: 'unbounded' })`.
 *
 * `'unbounded'` means "as wide as the collection", so it is only unreviewable
 * when the collection itself is. `Effect.all([a, b], { concurrency:
 * 'unbounded' })` runs exactly two Effects and a reader counts them - the same
 * property that exempts `Promise.all([a, b])`.
 *
 * The arity differs, which is why this is not {@link isFixedWidthLiteralFanout}:
 * an `Effect.*` fan-out carries its options ALONGSIDE the collection
 * (`Effect.all(xs, opts)`, `Effect.forEach(xs, f, opts)`), so the sole-argument
 * test would never match. The collection is argument 0. `Effect.allWith` is
 * data-last and its argument 0 is the options object, so it never satisfies
 * this - correctly, since its collection is not present to be counted.
 */
const isFixedWidthEffectFanout = (node: AnyNode): boolean => {
  const args = (node['arguments'] as readonly AnyNode[] | undefined) ?? []
  return isSpreadFreeArrayLiteral(args[0])
}

/** True when `node` is a call to `Effect.tryPromise` / `Effect.promise`, or to an extra boundary. */
const isBoundaryCall = (node: AnyNode, extraBoundaries: ReadonlySet<string>): boolean => {
  if (node.type !== 'CallExpression') return false
  const callee = node['callee'] as AnyNode | undefined
  if (!callee) return false
  if (callee.type === 'Identifier') {
    return extraBoundaries.has(callee['name'] as string)
  }
  if (callee.type !== 'MemberExpression' || callee['computed'] === true) return false
  const object = callee['object'] as AnyNode | undefined
  const property = callee['property'] as AnyNode | undefined
  if (!object || object.type !== 'Identifier' || object['name'] !== 'Effect') return false
  if (!property || property.type !== 'Identifier') return false
  return EFFECT_BOUNDARY_MEMBERS.has(property['name'] as string)
}

/**
 * Walk from `node` outwards through `ancestors` and report whether it sits
 * inside a boundary callback.
 *
 * Two accepted shapes, both requiring the callback to be an ARGUMENT of the
 * boundary call (so `Effect.tryPromise(...).pipe(...)` chains do not leak):
 *   - `Effect.promise(fn)` / `boundary(fn)` — `fn` is a direct argument.
 *   - `Effect.tryPromise({ try: fn, catch: ... })` — `fn` is the `try` property
 *     of an object literal that is a direct argument.
 */
const isInsideBoundary = (
  node: AnyNode,
  ancestors: readonly AnyNode[],
  extraBoundaries: ReadonlySet<string>
): boolean => {
  const chain = [...ancestors, node]
  // Index 0 is `Program`; every step compares a child against its parent.
  return chain.some((child, index) => {
    if (index === 0 || !isFunctionNode(child)) return false
    const parent = chain[index - 1]
    if (!parent) return false

    // Shape A: the function is a direct argument of the boundary call.
    if (parent.type === 'CallExpression' && isBoundaryCall(parent, extraBoundaries)) {
      const args = (parent['arguments'] as readonly AnyNode[] | undefined) ?? []
      if (args.includes(child)) return true
    }

    // Shape B: the function is the `try:` property of the boundary's options object.
    if (parent.type !== 'Property' || parent['value'] !== child) return false
    const key = parent['key'] as AnyNode | undefined
    const keyName =
      key?.type === 'Identifier'
        ? (key['name'] as string)
        : key?.type === 'Literal'
          ? String(key['value'])
          : undefined
    if (keyName !== 'try') return false
    const objectExpression = chain[index - 2]
    const boundaryCall = chain[index - 3]
    if (!objectExpression || objectExpression.type !== 'ObjectExpression') return false
    if (!boundaryCall || !isBoundaryCall(boundaryCall, extraBoundaries)) return false
    const args = (boundaryCall['arguments'] as readonly AnyNode[] | undefined) ?? []
    return args.includes(objectExpression)
  })
}

/** Resolve the declared name of a function node from its immediate parent. */
const functionName = (fn: AnyNode, parent: AnyNode | undefined): string | undefined => {
  if (fn.type === 'FunctionDeclaration') {
    const id = fn['id'] as AnyNode | undefined
    return id?.type === 'Identifier' ? (id['name'] as string) : undefined
  }
  if (!parent) return undefined
  if (parent.type === 'VariableDeclarator') {
    const id = parent['id'] as AnyNode | undefined
    return id?.type === 'Identifier' ? (id['name'] as string) : undefined
  }
  if (parent.type === 'Property' || parent.type === 'MethodDefinition') {
    const key = parent['key'] as AnyNode | undefined
    return key?.type === 'Identifier' ? (key['name'] as string) : undefined
  }
  return undefined
}

/** Every resolvable name of a function enclosing `node`, innermost first. */
const enclosingFunctionNames = (ancestors: readonly AnyNode[]): readonly string[] => {
  const names = ancestors.map((candidate, index) =>
    isFunctionNode(candidate) ? functionName(candidate, ancestors[index - 1]) : undefined
  )
  return names.filter((name): name is string => name !== undefined).reverse()
}

const MESSAGE =
  'Raw `Promise.{{combinator}}` inside (or feeding) an Effect boundary: its fan-out width is ' +
  'whatever the array length happens to be, so it cannot be reviewed or capped. Use ' +
  '`Effect.all(..., { concurrency: n })` so the ceiling is a stated argument. Width against the ' +
  'shared connection pool is the hazard — DEFAULT_DATABASE_POOL_MAX is 10, so a fan-out of 10 ' +
  'starves every co-firing request (three unrelated endpoints answered 504). An Effect timeout ' +
  'does NOT substitute: it bounds the response, not the pooled connection. See ' +
  'docs/architecture/patterns/bounded-database-fan-out.md. If this site is genuinely safe, ' +
  'silence it with `eslint-disable-next-line` and WRITE THE REASON.'

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow raw Promise.all/allSettled inside or feeding an Effect boundary; require an explicit Effect.all concurrency width.',
      recommended: true,
      url: 'https://github.com/sovrium/sovrium/blob/main/docs/architecture/patterns/bounded-database-fan-out.md',
    },
    schema: [
      {
        type: 'object',
        properties: {
          boundaries: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Extra call-expression identifier names treated as Effect boundaries (e.g. the repository `wrap` helper).',
          },
          runners: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Effect RUNNER identifier names (e.g. `runTableProgram`). Presence of this key enables runner-aware detection: a Promise.all whose argument reaches a runner. Omit it to keep the boundary-only behaviour.',
          },
          runnerModules: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Module-specifier PREFIXES whose exports are treated as runners (e.g. `@/application/use-cases/`). Resolves a runner by the module a binding is imported from, static or dynamic, rather than by its name. Requires `runners` to be present.',
          },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      unboundedFanout: MESSAGE,
      unboundedRunnerFanout:
        'Raw `Promise.{{combinator}}` over Effect RUNNER calls: each element runs its own Effect ' +
        'against the shared connection pool, and the fan-out width is whatever the array length ' +
        'happens to be - so it cannot be reviewed or capped. Build one Effect and bound it: ' +
        '`Effect.all(xs.map(toEffect), { concurrency: n })`, run once. Width is the hazard - ' +
        'DEFAULT_DATABASE_POOL_MAX is 10, so a fan-out of 10 starves every co-firing request (a ' +
        '504 whose 419-query shape was exactly this). An Effect ' +
        'timeout does NOT substitute: it bounds the response, not the pooled connection. See ' +
        'docs/architecture/patterns/bounded-database-fan-out.md. If this site is genuinely safe, ' +
        'silence it with `eslint-disable-next-line` and WRITE THE REASON.',
      unboundedConcurrency:
        "`Effect.{{combinator}}(..., { concurrency: 'unbounded' })` reopens the exact hazard " +
        'this rule bans: the fan-out width is whatever the array length happens to be, so it ' +
        'cannot be reviewed or capped — through the very API the rule recommends. State a ' +
        'numeric ceiling (e.g. `SHARED_POOL_FANOUT_CONCURRENCY` for shared-pool database work). ' +
        'See docs/architecture/patterns/bounded-database-fan-out.md. If this site is genuinely ' +
        'safe (boot-time dedicated connection, pure filesystem work), silence it with ' +
        '`eslint-disable-next-line` and WRITE THE REASON.',
    },
  },

  create(context) {
    const options = (context.options[0] ?? {}) as {
      readonly boundaries?: readonly string[]
      readonly runners?: readonly string[]
      readonly runnerModules?: readonly string[]
    }
    const extraBoundaries = new Set(options.boundaries ?? [])
    const runnerModulePrefixes = options.runnerModules ?? []
    // Presence of the key - not its contents - arms the runner mode, so
    // `{ runners: [] }` means "built-in `Effect.run*` only" and an absent key
    // means "off", leaving the boundary-only behaviour provably unchanged.
    const runnerModeEnabled = options.runners !== undefined
    const runnerNames = new Set(options.runners ?? [])
    const sourceCode = context.sourceCode

    /** Every node in the subtree rooted at `node`, in no particular order. */
    const collectNodes = (node: AnyNode): readonly AnyNode[] => {
      const keys = sourceCode.visitorKeys[node.type] ?? []
      return [
        node,
        ...keys.flatMap((key) => {
          const value = node[key]
          const children = Array.isArray(value) ? value : [value]
          return children
            .filter((child): child is AnyNode => Boolean(child) && typeof child?.type === 'string')
            .flatMap(collectNodes)
        }),
      ]
    }

    /** Every `CallExpression` in the file, paired with its ancestor chain. */
    const collectCalls = (
      node: AnyNode,
      ancestors: readonly AnyNode[]
    ): readonly { readonly node: AnyNode; readonly ancestors: readonly AnyNode[] }[] => {
      const keys = sourceCode.visitorKeys[node.type] ?? []
      const nested = keys.flatMap((key) => {
        const value = node[key]
        const children = Array.isArray(value) ? value : [value]
        return children
          .filter((child): child is AnyNode => Boolean(child) && typeof child?.type === 'string')
          .flatMap((child) => collectCalls(child, [...ancestors, node]))
      })
      return node.type === 'CallExpression' ? [{ node, ancestors }, ...nested] : nested
    }

    return {
      // Single deferred pass: a helper may be DECLARED above the boundary call
      // that feeds it, so the decision cannot be made during descent.
      'Program:exit'(program) {
        const calls = collectCalls(program as unknown as AnyNode, [])

        const annotated = calls.map((call) => ({
          ...call,
          insideBoundary: isInsideBoundary(call.node, call.ancestors, extraBoundaries),
        }))

        // Names invoked from inside a boundary callback become one-hop
        // extensions of that boundary.
        const namesCalledFromBoundary = new Set(
          annotated
            .filter((call) => call.insideBoundary)
            .map((call) => call.node['callee'] as AnyNode | undefined)
            .filter((callee): callee is AnyNode => callee?.type === 'Identifier')
            .map((callee) => callee['name'] as string)
        )

        const offenders = annotated
          .filter((call) => isPromiseFanout(call.node))
          .filter(
            (call) =>
              call.insideBoundary ||
              enclosingFunctionNames(call.ancestors).some((name) =>
                namesCalledFromBoundary.has(name)
              )
          )

        offenders.forEach((call) => {
          const callee = call.node['callee'] as AnyNode
          const property = callee['property'] as AnyNode
          context.report({
            node: call.node as unknown as Rule.Node,
            messageId: 'unboundedFanout',
            data: { combinator: property['name'] as string },
          })
        })

        // Runner mode: the Effect -> Promise arrow. A `Promise.all` whose
        // ARGUMENT subtree reaches a runner fans out N independent Effects
        // against the shared pool, with no width expressible anywhere.
        if (runnerModeEnabled) {
          // Shape 3: a binding IMPORTED from a runner-holding area. Resolved by
          // the MODULE a binding comes from, never by a list of function names —
          // a name list is the thing that rots.
          const imported = importedBindingsFrom(
            runnerModulePrefixes.length === 0 ? [] : collectNodes(program as unknown as AnyNode),
            runnerModulePrefixes
          )
          const effectiveRunnerNames = new Set([...runnerNames, ...imported.named])
          const isRunner = (node: AnyNode): boolean =>
            isRunnerCall(node, effectiveRunnerNames) ||
            isNamespaceRunnerCall(node, imported.namespaces)

          // A same-module function that lexically contains a runner call becomes a
          // one-hop extension of that runner. This mirrors - in the opposite direction -
          // the `namesCalledFromBoundary` hop above, and it is load-bearing: an outer
          // fan-out may name no runner at all, only the helper that holds one.
          //
          // The hop is TRANSITIVE within the module, computed to a fixed point rather
          // than at depth one. Iterating is free (same-module names only, so the fixed
          // point converges in as many passes as the module is deep).
          const seeds = annotated
            .filter((call) => isRunner(call.node))
            .flatMap((call) => enclosingFunctionNames(call.ancestors))
          // name -> the identifier callees appearing lexically inside it.
          const callsWithin = annotated.flatMap((call) => {
            const callee = call.node['callee'] as AnyNode | undefined
            if (callee?.type !== 'Identifier') return []
            const calleeName = callee['name'] as string
            return enclosingFunctionNames(call.ancestors).map(
              (enclosing) => [enclosing, calleeName] as const
            )
          })
          const closeOver = (known: ReadonlySet<string>): ReadonlySet<string> => {
            const grown = new Set([
              ...known,
              ...callsWithin
                .filter(([, calleeName]) => known.has(calleeName))
                .map(([enclosing]) => enclosing),
            ])
            return grown.size === known.size ? known : closeOver(grown)
          }
          const namesRunningEffects = closeOver(new Set(seeds))

          const reachesRunner = (node: AnyNode): boolean =>
            collectCalls(node, []).some(
              (call) =>
                isRunner(call.node) ||
                ((call.node['callee'] as AnyNode | undefined)?.type === 'Identifier' &&
                  namesRunningEffects.has((call.node['callee'] as AnyNode)['name'] as string))
            )

          annotated
            .filter((call) => isPromiseFanout(call.node))
            // Already reported by the boundary matcher above; one site, one report.
            .filter(
              (call) =>
                !call.insideBoundary &&
                !enclosingFunctionNames(call.ancestors).some((name) =>
                  namesCalledFromBoundary.has(name)
                )
            )
            .filter((call) => !isFixedWidthLiteralFanout(call.node))
            .filter((call) =>
              ((call.node['arguments'] as readonly AnyNode[] | undefined) ?? []).some(reachesRunner)
            )
            .forEach((call) => {
              const callee = call.node['callee'] as AnyNode
              const property = callee['property'] as AnyNode
              context.report({
                node: call.node as unknown as Rule.Node,
                messageId: 'unboundedRunnerFanout',
                data: { combinator: property['name'] as string },
              })
            })
        }

        // `Effect.all(..., { concurrency: 'unbounded' })` — reported without
        // any boundary requirement: the call itself is the Effect.
        calls
          .filter((call) => isUnboundedEffectFanout(call.node))
          // Same shape exemption the runner matcher carries: `'unbounded'` over
          // a spread-free array literal has a width the reader counts. See the
          // header — this deliberately does NOT extend to the boundary matcher.
          .filter((call) => !isFixedWidthEffectFanout(call.node))
          .forEach((call) => {
            const callee = call.node['callee'] as AnyNode
            const property = callee['property'] as AnyNode
            context.report({
              node: call.node as unknown as Rule.Node,
              messageId: 'unboundedConcurrency',
              data: { combinator: property['name'] as string },
            })
          })
      },
    }
  },
}

export default rule
