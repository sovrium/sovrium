/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-domain-clock`
 *
 * The domain never reads the clock: "now" is a parameter
 * (`docs/architecture/patterns/domain-clock.md`). A
 * pure function that reads `new Date()` answers differently on every call, so
 * its test cannot pin it, the dev clock (`SOVRIUM_DEV_CLOCK`, read by
 * `serverNow(env)` in `domain/models/process-env/dev-clock.ts`) cannot move it,
 * and a fallback such as `createdAt ?? new Date()` reports a missing value as
 * "now", which is a wrong answer that looks like a right one.
 *
 * WHAT IT REPORTS
 * ---------------
 * `new Date()` with no argument, `Date()` called bare, and `Date.now()`.
 * `new Date(value)` parses or copies a value and is not a clock read. A
 * mention inside a string (a browser script the domain generates, which reads
 * the visitor's own clock at run time) is not a call and is never reported.
 *
 * WHERE: every non-test file under `src/domain/`, except
 * `src/domain/models/process-env/dev-clock.ts`, the one module whose job is
 * to read the clock (`eslint/architecture-shapes.config.ts`).
 *
 * WHAT IT DOES NOT SEE: `performance.now()`, a clock reached through an alias
 * (`const D = Date; D.now()`), and an application or infrastructure module
 * that reads the clock and passes it in, which is the intended shape.
 */

import type { Rule } from 'eslint'

/** A node read structurally (no `estree` dependency). */
type AnyNode = { readonly type: string; readonly [key: string]: unknown }

const isDateIdentifier = (node: unknown): boolean => {
  const n = node as AnyNode
  return n.type === 'Identifier' && n['name'] === 'Date'
}

const DOC = 'docs/architecture/patterns/domain-clock.md'

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: { description: 'The domain never reads the clock: "now" is a parameter' },
    schema: [],
    messages: {
      clockRead:
        '`{{call}}` reads the clock inside the domain. Take "now" as a parameter (`now: Date`), ' +
        'supplied by the caller from `serverNow(env)` (`domain/models/process-env/dev-clock.ts`) ' +
        'or `DateTime.now`; a missing timestamp is reported as missing, never as now ' +
        `(${DOC}).`,
    },
  },
  create(context) {
    return {
      NewExpression(node) {
        if (isDateIdentifier(node.callee) && node.arguments.length === 0) {
          context.report({ node, messageId: 'clockRead', data: { call: 'new Date()' } })
        }
      },
      CallExpression(node) {
        const callee = node.callee as unknown as AnyNode
        if (isDateIdentifier(callee) && node.arguments.length === 0) {
          context.report({ node, messageId: 'clockRead', data: { call: 'Date()' } })
          return
        }
        const property = callee['property'] as AnyNode | undefined
        if (
          callee.type === 'MemberExpression' &&
          callee['computed'] !== true &&
          isDateIdentifier(callee['object']) &&
          property?.type === 'Identifier' &&
          property['name'] === 'now'
        ) {
          context.report({ node, messageId: 'clockRead', data: { call: 'Date.now()' } })
        }
      },
    }
  },
}

export default rule
