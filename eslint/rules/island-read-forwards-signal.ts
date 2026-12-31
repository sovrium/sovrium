/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/island-read-forwards-signal`
 *
 * DL4.3 (`.claude/rules/data-loading.md` §4): every island read passes its
 * abort signal, so a read its reader left (a sort clicked again, a closed
 * drawer, a page left) is cancelled rather than answered to nobody. TanStack
 * Query hands every `queryFn` a context whose `signal` aborts when the query
 * loses its last observer or is superseded; a `queryFn` that never takes it
 * cannot pass it on.
 *
 * WHAT IT REPORTS: a `queryFn` property, in an object literal of an island
 * file, whose function does not take `signal` and use it. The function is
 * read where it is written:
 *
 *   - an inline arrow or function: its first parameter destructures `signal`
 *     and the body names it, or binds the context and the body reads
 *     `<context>.signal`;
 *   - a name or a call of a name defined in the same module (a factory such as
 *     `recordsQueryFn(request, read)`): the function it names, or the function
 *     the factory's body returns, is read the same way.
 *
 * Anything else (an imported function, a call of an imported wrapper such as
 * `nullable(fn)`) is reported: the rule cannot see it forward the signal, and
 * the fix is to take `{ signal }` at the `queryFn` and hand it down.
 *
 * WHAT IT DOES NOT PROVE: that the signal reaches `fetch` further down. The
 * transport (`runtime/island-read.ts`, `runtime/batched-read.ts`) passes it on;
 * a helper that drops it is a review finding.
 *
 * WHERE: every non-test file under `src/presentation/islands/`, the runtime
 * included (`runtime/read-ahead.ts` hands its `queryFn` headers, not the
 * signal). The existing sites are frozen in `eslint-suppressions.json`: the
 * count is the debt, and `bun run lint:prune-suppressions` banks each file it
 * clears.
 */

import type { Rule, Scope } from 'eslint'

/** A node read structurally (no `estree` dependency). */
type AnyNode = { readonly type: string; readonly parent?: AnyNode; readonly [key: string]: unknown }

const FUNCTIONS = new Set(['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration'])

const isFunction = (node: AnyNode | undefined): boolean =>
  node !== undefined && FUNCTIONS.has(node.type)

const keyName = (property: AnyNode): string | undefined => {
  if (property['computed'] === true) return undefined
  const key = property['key'] as AnyNode
  if (key.type === 'Identifier') return key['name'] as string
  return key.type === 'Literal' && typeof key['value'] === 'string' ? key['value'] : undefined
}

/** The parameter left of a default value (`{ signal } = {}`). */
const unwrapDefault = (param: AnyNode): AnyNode =>
  param.type === 'AssignmentPattern' ? (param['left'] as AnyNode) : param

/** The local name `signal` is bound to by an object pattern, if it is. */
const signalBinding = (pattern: AnyNode): string | undefined => {
  for (const property of (pattern['properties'] as readonly AnyNode[] | undefined) ?? []) {
    if (property.type !== 'Property' || keyName(property) !== 'signal') continue
    const value = unwrapDefault(property['value'] as AnyNode)
    if (value.type === 'Identifier') return value['name'] as string
  }
  return undefined
}

/**
 * Whether `fn` takes the query context's `signal` and uses it: its first parameter destructures
 * `signal` and the body names that binding, or binds the context and the body reads `.signal`.
 */
export const forwardsSignal = (
  fn: AnyNode,
  sourceCode: Rule.RuleContext['sourceCode']
): boolean => {
  const first = (fn['params'] as readonly AnyNode[] | undefined)?.[0]
  if (first === undefined) return false
  const param = unwrapDefault(first)
  const variables = sourceCode.getDeclaredVariables(
    fn as unknown as Parameters<typeof sourceCode.getDeclaredVariables>[0]
  )
  if (param.type === 'ObjectPattern') {
    const local = signalBinding(param)
    if (local === undefined) return false
    const variable = variables.find((candidate) => candidate.name === local)
    return variable !== undefined && variable.references.length > 0
  }
  if (param.type !== 'Identifier') return false
  const variable = variables.find((candidate) => candidate.name === param['name'])
  return (
    variable?.references.some((reference) => {
      const parent = (reference.identifier as unknown as AnyNode).parent
      if (parent?.type !== 'MemberExpression' || parent['computed'] === true) return false
      return (parent['property'] as AnyNode)['name'] === 'signal'
    }) ?? false
  )
}

/** The variable `name` resolves to from `scope`, walking out to the module. */
const resolve = (scope: Scope.Scope | null, name: string): Scope.Variable | undefined => {
  for (let current = scope; current !== null; current = current.upper) {
    const found = current.set.get(name)
    if (found !== undefined) return found
  }
  return undefined
}

/** The function a same-module name stands for, when it is one. */
const functionOf = (variable: Scope.Variable | undefined): AnyNode | undefined => {
  const definition = variable?.defs[0]
  if (definition === undefined) return undefined
  const node = definition.node as unknown as AnyNode
  if (node.type === 'FunctionDeclaration') return node
  if (node.type === 'VariableDeclarator') {
    const init = node['init'] as AnyNode | undefined
    return isFunction(init) ? init : undefined
  }
  return undefined
}

/** The function a factory returns from an expression body or its single `return`. */
const returnedFunction = (factory: AnyNode): AnyNode | undefined => {
  const body = factory['body'] as AnyNode
  if (isFunction(body)) return body
  if (body.type !== 'BlockStatement') return undefined
  const statements = body['body'] as readonly AnyNode[]
  const last = statements.at(-1)
  if (last?.type !== 'ReturnStatement') return undefined
  const argument = last['argument'] as AnyNode | undefined
  return isFunction(argument) ? argument : undefined
}

/** The function a `queryFn` value runs, as far as this module shows it. */
const queryFunction = (value: AnyNode, scope: Scope.Scope): AnyNode | undefined => {
  if (isFunction(value)) return value
  if (value.type === 'Identifier') return functionOf(resolve(scope, value['name'] as string))
  if (value.type === 'CallExpression') {
    const callee = value['callee'] as AnyNode
    if (callee.type !== 'Identifier') return undefined
    const factory = functionOf(resolve(scope, callee['name'] as string))
    return factory === undefined ? undefined : returnedFunction(factory)
  }
  return undefined
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description: 'An island `queryFn` takes its abort `signal` and passes it on (DL4.3)',
    },
    schema: [],
    messages: {
      noSignal:
        "This `queryFn` does not take and forward the query's abort `signal`: a read its reader left keeps running on the server (DL4.3, `.claude/rules/data-loading.md` §4). Take `({ signal })` and pass it to the read (`readIsland`, `fetchBatchedRead` and `fetch` all accept it).",
    },
  },
  create(context) {
    const { sourceCode } = context
    return {
      Property(node: Rule.Node) {
        const property = node as unknown as AnyNode
        if (keyName(property) !== 'queryFn' || property.parent?.type !== 'ObjectExpression') return
        const value = property['value'] as AnyNode
        const fn = queryFunction(value, sourceCode.getScope(node))
        if (fn !== undefined && forwardsSignal(fn, sourceCode)) return
        context.report({ node, messageId: 'noSignal' })
      },
    }
  },
}

export default rule
