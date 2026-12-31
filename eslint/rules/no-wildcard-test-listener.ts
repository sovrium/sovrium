/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Rule } from 'eslint'

type Node = Rule.Node

/**
 * A test's server names the address it binds.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * `Bun.serve({ port: 0 })` with no `hostname`, and `server.listen(0)` with no
 * host, bind EVERY address. The port the kernel hands such a server can still
 * be one another process already holds on `127.0.0.1` alone: binding the
 * wildcard does not collide with a bind on one address. The test then calls
 * `127.0.0.1:<port>` (or `localhost`) and reaches the OTHER process, under
 * load, with many test servers and dev servers on the machine. Binding the
 * address the test calls (`127.0.0.1`, almost always) makes the kernel refuse a
 * port another process holds there.
 *
 * WHAT IT REPORTS
 * ---------------
 * - `Bun.serve({...})` / `Bun.listen({...})` whose options literal has no
 *   `hostname` (and no `unix` socket path).
 * - `x.listen(0)` / `x.listen(0, callback)` (Node's `net`/`http`), and
 *   `x.listen({ port: 0 })` with no `host`.
 *
 * WHAT IT LEAVES ALONE
 * --------------------
 * - An options object built elsewhere, or one with a spread: what it binds is
 *   not visible here.
 * - An explicit wildcard (`hostname: '::'`, `'0.0.0.0'`): a test that binds one
 *   on purpose (one reaching the server over both address families) says so in
 *   its own code, and the rule cannot tell a deliberate one from a mistake.
 *
 * STATUS
 * ------
 * `error` on unit tests under `src/`, `scripts/` and `specs/`, and on every
 * file under `specs/` (spec helpers start servers too), in
 * `eslint/testing.config.ts`. No baseline.
 */

const isNamed = (node: unknown, name: string): boolean =>
  typeof node === 'object' &&
  node !== null &&
  (node as { type?: string }).type === 'Identifier' &&
  (node as { name?: string }).name === name

/** The property key's name, for `{ hostname: … }` and `{ 'hostname': … }`. */
const keyName = (property: { key: unknown; computed: boolean }): string | undefined => {
  if (property.computed) return undefined
  const key = property.key as { type?: string; name?: string; value?: unknown }
  if (key.type === 'Identifier') return key.name
  if (key.type === 'Literal' && typeof key.value === 'string') return key.value
  return undefined
}

/**
 * Whether an options literal leaves the address unnamed: no spread (which could
 * name it) and none of `addressKeys`.
 */
const leavesAddressUnnamed = (
  options: { properties: readonly { type: string }[] },
  addressKeys: readonly string[]
): boolean =>
  options.properties.every(
    (property) =>
      property.type === 'Property' &&
      !addressKeys.includes(
        keyName(property as unknown as { key: unknown; computed: boolean }) ?? ''
      )
  )

const isZero = (node: unknown): boolean =>
  typeof node === 'object' &&
  node !== null &&
  (node as { type?: string }).type === 'Literal' &&
  (node as { value?: unknown }).value === 0

const isFunction = (node: unknown): boolean => {
  const type = (node as { type?: string } | undefined)?.type
  return type === 'ArrowFunctionExpression' || type === 'FunctionExpression'
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        "A test's server binds the address the test calls, never every address on an ephemeral port",
    },
    schema: [],
    messages: {
      wildcardServe:
        "This server binds every address: the port it gets can be one another process holds on 127.0.0.1, and the test's request then reaches that process. Name the address the test calls: `hostname: '127.0.0.1'`.",
      wildcardListen:
        "This server binds every address: the port it gets can be one another process holds on 127.0.0.1, and the test's request then reaches that process. Pass the address the test calls: `.listen(0, '127.0.0.1', …)`.",
    },
  },
  create(context) {
    return {
      CallExpression(node: Node) {
        if (node.type !== 'CallExpression') return
        const { callee } = node
        if (callee.type !== 'MemberExpression' || callee.computed) return
        const [first, second] = node.arguments
        const method = callee.property.type === 'Identifier' ? callee.property.name : ''

        if (isNamed(callee.object, 'Bun') && (method === 'serve' || method === 'listen')) {
          if (
            first?.type === 'ObjectExpression' &&
            leavesAddressUnnamed(first, ['hostname', 'unix'])
          )
            context.report({ node, messageId: 'wildcardServe' })
          return
        }

        if (method !== 'listen') return
        if (isZero(first) && (second === undefined || isFunction(second))) {
          context.report({ node, messageId: 'wildcardListen' })
          return
        }
        if (
          first?.type === 'ObjectExpression' &&
          first.properties.some(
            (property) =>
              property.type === 'Property' &&
              keyName(property as unknown as { key: unknown; computed: boolean }) === 'port' &&
              isZero(property.value)
          ) &&
          leavesAddressUnnamed(first, ['host', 'path'])
        )
          context.report({ node, messageId: 'wildcardListen' })
      },
    }
  },
}

export default rule
