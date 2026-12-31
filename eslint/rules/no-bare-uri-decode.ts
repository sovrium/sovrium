/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-bare-uri-decode`
 *
 * In a route module (`src/presentation/api/**`), a request's percent-encoded
 * text is decoded through `decodeRecordId`
 * (`src/domain/kernel/url/record-id-segment.ts`), never by a bare
 * `decodeURIComponent` or `decodeURI`.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * `decodeURIComponent` THROWS on a broken percent-encoding (`%E0%A4%A`). In a
 * route, the text is the caller's, so a bare call turns one malformed path
 * segment or header into a `500` — a server error any caller can provoke, and a
 * log line per request. `decodeRecordId` answers `undefined` instead, which the
 * route reads as the record or the claim that does not exist. Two routes once
 * wrapped their own `try`; the helper is the one place that spelling lives.
 *
 * WHAT IT REPORTS (syntactic)
 * ---------------------------
 * A call to `decodeURIComponent` or `decodeURI`, bare or on `globalThis`,
 * `window` or `self`, whether or not a `try` surrounds it: the try is what the
 * helper is for.
 *
 * WHAT IT DOES NOT SEE
 * --------------------
 * An alias (`const d = decodeURIComponent`), and a decode in a module outside
 * the route tree that a route calls: that module's own reader is the caller.
 */

import type { Rule } from 'eslint'

type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/** The global decoders this rule refuses. */
export const BARE_DECODERS: ReadonlySet<string> = new Set(['decodeURIComponent', 'decodeURI'])

const GLOBAL_RECEIVERS: ReadonlySet<string> = new Set(['globalThis', 'window', 'self'])

/** The decoder a callee names, or `undefined`. Exported for direct testing. */
export const decoderOf = (callee: AnyNode): string | undefined => {
  if (callee.type === 'Identifier') {
    const name = callee['name'] as string
    return BARE_DECODERS.has(name) ? name : undefined
  }
  if (callee.type !== 'MemberExpression' || callee['computed'] === true) return undefined
  const object = callee['object'] as AnyNode
  const property = callee['property'] as AnyNode
  if (object.type !== 'Identifier' || !GLOBAL_RECEIVERS.has(object['name'] as string)) {
    return undefined
  }
  const name = property['name'] as string
  return BARE_DECODERS.has(name) ? name : undefined
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow a bare `decodeURIComponent` / `decodeURI` in a route module; decode through `decodeRecordId`.',
      recommended: true,
    },
    schema: [],
    messages: {
      bareDecode:
        '`{{decoder}}` throws on a broken percent-encoding, which in a route is a 500 any caller can provoke. Decode through `decodeRecordId` (`@/domain/kernel/url/record-id-segment`): it answers `undefined` for a broken encoding, which the route reads as the thing that does not exist (`decodeRecordId(text) ?? text` keeps a malformed text as written).',
    },
  },

  create(context) {
    return {
      CallExpression(node) {
        const decoder = decoderOf(node.callee as unknown as AnyNode)
        if (decoder === undefined) return
        context.report({ node, messageId: 'bareDecode', data: { decoder } })
      },
    }
  },
}

export default rule
