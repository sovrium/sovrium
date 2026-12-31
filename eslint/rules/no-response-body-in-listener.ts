/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-response-body-in-listener`
 *
 * A Playwright spec never reads a response BODY (`json()`, `text()`, `body()`)
 * inside a `page.on('response', …)` / `once('response', …)` listener or a
 * `waitForResponse(…)` predicate. It captures the `Response` there and reads
 * the body after the action it awaited.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * A listener is a floating callback: nothing awaits it. The body read it starts
 * races the page — a navigation, a reload or the test's own teardown can drop
 * the request's resources first, and the read then rejects with "No resource
 * with given identifier found" (Chromium's protocol error), which is an
 * unhandled rejection the test never asked for. It flaked once in a sweep of
 * `conditional-action-visibility.spec.ts` and passed 3 of 3 on re-run, which
 * is exactly the shape of a race. The sanctioned pattern:
 *
 *     const responses: Response[] = []
 *     page.on('response', (r) => { if (matches(r)) responses.push(r) })
 *     await doTheAction()                       // awaited
 *     const bodies = await Promise.all(responses.map((r) => r.json()))
 *
 * or, for one response, `const p = page.waitForResponse(match)` with a
 * SYNCHRONOUS predicate, then `await (await p).json()`.
 *
 * WHAT IT REPORTS (syntactic)
 * ---------------------------
 * A zero-argument call to `json`, `text` or `body` anywhere inside a function
 * passed as the listener of `<x>.on('response', fn)` / `<x>.once('response',
 * fn)`, or as the predicate of `<x>.waitForResponse(fn)`. A listener given by
 * NAME (`page.on('response', record)`) is resolved when it is a function
 * declaration or a `const` bound to a function in scope. A `.then` chain
 * (`r.json().then(…)`) is caught at its `json()` call. It does not follow a
 * helper the listener calls.
 */

import type { Rule, Scope } from 'eslint'

type AnyNode = {
  readonly type: string
  readonly parent?: AnyNode | null
  readonly [key: string]: unknown
}

/** The body readers of a Playwright `Response`. */
const BODY_READERS: ReadonlySet<string> = new Set(['json', 'text', 'body'])

/** The event methods that attach a floating listener. */
const LISTENER_METHODS: ReadonlySet<string> = new Set(['on', 'once', 'addListener'])

const FUNCTION_TYPES: ReadonlySet<string> = new Set([
  'ArrowFunctionExpression',
  'FunctionExpression',
  'FunctionDeclaration',
])

const isFunction = (node: AnyNode | undefined): boolean =>
  node !== undefined && FUNCTION_TYPES.has(node.type)

const memberName = (callee: AnyNode | undefined): string | undefined => {
  if (callee?.type !== 'MemberExpression' || callee['computed'] === true) return undefined
  const property = callee['property'] as AnyNode | undefined
  return property?.type === 'Identifier' ? (property['name'] as string) : undefined
}

const isResponseLiteral = (node: AnyNode | undefined): boolean =>
  node?.type === 'Literal' && node['value'] === 'response'

/** The callback argument a listener-attaching call carries, or `undefined`. */
export const listenerArgument = (call: AnyNode): AnyNode | undefined => {
  const method = memberName(call['callee'] as AnyNode | undefined)
  const args = (call['arguments'] as readonly AnyNode[] | undefined) ?? []
  if (method === 'waitForResponse') return args[0]
  if (method !== undefined && LISTENER_METHODS.has(method) && isResponseLiteral(args[0])) {
    return args[1]
  }
  return undefined
}

/** Resolve a listener given by name to the function node it names, when it is local. */
const resolveNamedFunction = (identifier: AnyNode, scope: Scope.Scope): AnyNode | undefined => {
  const name = identifier['name'] as string
  for (let current: Scope.Scope | null = scope; current !== null; current = current.upper) {
    const variable = current.set.get(name)
    if (variable === undefined) continue
    for (const def of variable.defs) {
      const node = def.node as unknown as AnyNode
      if (node.type === 'FunctionDeclaration') return node
      if (node.type === 'VariableDeclarator' && isFunction(node['init'] as AnyNode | undefined)) {
        return node['init'] as AnyNode
      }
    }
    return undefined
  }
  return undefined
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Read a Playwright response body after the awaited action, never inside a response listener',
    },
    schema: [],
    messages: {
      bodyInListener:
        '`{{reader}}()` reads a response body inside a floating response listener, which races the page ("No resource with given identifier"). Capture the Response in the listener and read its body after the action you await (or use a synchronous `waitForResponse` predicate and read the awaited Response).',
    },
  },
  create(context) {
    const listeners = new Set<AnyNode>()
    const reads: { readonly node: AnyNode; readonly reader: string }[] = []
    return {
      CallExpression(node) {
        const call = node as unknown as AnyNode
        const callback = listenerArgument(call)
        if (isFunction(callback)) listeners.add(callback as AnyNode)
        else if (callback?.type === 'Identifier') {
          const resolved = resolveNamedFunction(callback, context.sourceCode.getScope(node))
          if (resolved !== undefined) listeners.add(resolved)
        }
        const reader = memberName(call['callee'] as AnyNode | undefined)
        const args = (call['arguments'] as readonly AnyNode[] | undefined) ?? []
        if (reader !== undefined && BODY_READERS.has(reader) && args.length === 0) {
          reads.push({ node: call, reader })
        }
      },
      'Program:exit'() {
        for (const { node, reader } of reads) {
          for (let current = node.parent; current != null; current = current.parent) {
            if (listeners.has(current)) {
              context.report({
                node: node as unknown as Rule.Node,
                messageId: 'bodyInListener',
                data: { reader },
              })
              break
            }
          }
        }
      },
    }
  },
}

export default rule
