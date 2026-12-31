/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/prefer-kernel-parse`
 *
 * JSON and URLs from text the code does not trust are parsed by the kernel,
 * never by a private `try { JSON.parse(…) } catch` or
 * `try { new URL(…) } catch` (`docs/architecture/patterns/kernel-parsers.md`,
 * ADR-072). Every private copy chooses its own fallback, its own logging and
 * its own idea of "malformed", and is a place a fix does not reach.
 *
 * WHAT IT REPORTS
 * ---------------
 * - a `JSON.parse(…)` call (also `globalThis.JSON.parse`) lexically inside
 *   the BLOCK of a `try` statement;
 * - a `new URL(…)` (also `new globalThis.URL(…)`) lexically inside the block
 *   of a `try` statement.
 *
 * "Lexically" means every enclosing `try` block counts, through nested
 * functions too: a callback written inside a `try` is the same hand-rolled
 * guard. The `catch` and `finally` clauses are not the guarded block.
 *
 * WHAT IT DOES NOT REPORT:
 * - a `JSON.parse` or `new URL` NOT inside a `try`. It throws to its caller,
 *   which is a choice (a decoder that wants the exception, a trusted
 *   engine-written string);
 * - `URL.parse(…)` and `URL.canParse(…)`, which never throw;
 * - an alias (`const parse = JSON.parse; try { parse(x) }`).
 *
 * WHERE (`eslint/architecture-shapes.config.ts`): every non-test file under
 * `src/`, except the kernel modules that implement the parsers (a short named
 * list in that config). Existing sites are FROZEN in
 * `eslint-suppressions.json`: a new site fails, a migrated one is banked by
 * `bun run lint:prune-suppressions`.
 */

import type { Rule } from 'eslint'

type AnyNode = {
  readonly type: string
  readonly parent?: AnyNode | null
  readonly [key: string]: unknown
}

const DOC = 'docs/architecture/patterns/kernel-parsers.md'

/** `Name` or `globalThis.Name`. */
const isGlobal = (node: AnyNode | undefined, name: string): boolean => {
  if (node === undefined) return false
  if (node.type === 'Identifier') return node['name'] === name
  if (node.type !== 'MemberExpression' || node['computed'] === true) return false
  const object = node['object'] as AnyNode | undefined
  const property = node['property'] as AnyNode | undefined
  return (
    object?.type === 'Identifier' && object['name'] === 'globalThis' && property?.['name'] === name
  )
}

/** `JSON.parse` / `globalThis.JSON.parse` / `JSON['parse']`. */
const isJsonParse = (callee: AnyNode | undefined): boolean => {
  if (callee?.type !== 'MemberExpression') return false
  const property = callee['property'] as AnyNode | undefined
  const name =
    callee['computed'] === true
      ? property?.type === 'Literal'
        ? property['value']
        : undefined
      : property?.['name']
  return name === 'parse' && isGlobal(callee['object'] as AnyNode | undefined, 'JSON')
}

/** Whether the node sits inside the guarded block of some enclosing `try`. */
export const isInsideTryBlock = (node: AnyNode): boolean => {
  let child: AnyNode = node
  let current = node.parent ?? undefined
  while (current !== undefined && current !== null) {
    if (current.type === 'TryStatement' && current['block'] === child) return true
    child = current
    current = current.parent ?? undefined
  }
  return false
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Parse untrusted JSON and URLs through the kernel parsers, never a hand-rolled try { JSON.parse } or try { new URL }',
    },
    schema: [],
    messages: {
      json:
        '`JSON.parse` inside a `try` is a private parser. Use the kernel: ' +
        '`@/domain/kernel/format/json-text` (or `Schema.decodeUnknown(Schema.parseJson(S))` when the shape matters). ' +
        `See ${DOC}.`,
      url:
        '`new URL` inside a `try` is a private parser. Use the kernel URL parser: ' +
        '`parseUrl` from `@/domain/kernel/url/parse-url` (`decodeSegment` there for `decodeURIComponent`), ' +
        'or `URL.parse` / `URL.canParse`, which never throw. ' +
        `See ${DOC}.`,
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const call = node as unknown as AnyNode
        if (isJsonParse(call['callee'] as AnyNode | undefined) && isInsideTryBlock(call)) {
          context.report({ node, messageId: 'json' })
        }
      },
      NewExpression(node) {
        const call = node as unknown as AnyNode
        if (isGlobal(call['callee'] as AnyNode | undefined, 'URL') && isInsideTryBlock(call)) {
          context.report({ node, messageId: 'url' })
        }
      },
    }
  },
}

export default rule
