/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/egress-through-guarded-fetch`
 *
 * In the code that sends requests to an address a CONFIG AUTHOR or a USER
 * chose — automation actions, outbound webhooks, connections and their OAuth
 * flow — every request goes through `guardedFetch`
 * (`src/infrastructure/egress/guarded-fetch.ts`).
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * `guardedFetch` is the one place that validates the destination BEFORE the
 * socket opens (no loopback, no private ranges, no link-local metadata
 * endpoint, no IPv4-mapped IPv6 spelling of any of those) and that RE-validates
 * every redirect hop instead of letting the runtime follow it. A bare `fetch`
 * does neither, and `withFetchTimeout` / `withFetchStallTimeout` add a deadline
 * but no destination check — they follow the caller's `redirect` choice, and a
 * public host answering `302 → http://127.0.0.1/` is the whole attack.
 *
 * There is NO baseline: a bare call in these trees is a server-side request
 * forgery path, and it fails on the commit that adds it.
 *
 * WHAT IT REPORTS (purely syntactic)
 * ----------------------------------
 * A call to `fetch`, `globalThis.fetch`, `Bun.fetch`, `withFetchTimeout`,
 * `withFetchStallTimeout` or `fetchFollowingRedirects` whose FIRST argument is
 * not a literal URL — a string literal, or a template literal with no
 * interpolation. A literal is the author's own fixed destination (an
 * operator-pinned API), which is not the class this rule closes.
 *
 * WHAT IT DOES NOT SEE
 * --------------------
 * - A call through an alias (`const f = fetch; f(url)`) or a re-export under
 *   another name.
 * - Egress from files outside the `files` globs in `eslint/security.config.ts`
 *   — that list IS the claim about where user-chosen destinations live.
 * - Destinations that are operator-chosen by environment (AI provider, SMTP,
 *   object store). Those are a trust boundary of their own; see the security
 *   checklist.
 *
 * THE RESOLUTION OPT-OUT (`resolveHost: null`)
 * --------------------------------------------
 * `guardedFetch` resolves a host name and judges the address it resolves to,
 * so a public name pointing at `127.0.0.1` is refused. A caller turns that off
 * only with `resolveHost: null`, and then the name is judged by its spelling
 * alone. Every such property must say why on a
 * `// resolve-host: off -- <reason>` comment, on the same line or the line
 * above (`missingResolveHostReason`). This half of the rule is enabled with
 * `{ bareEgress: false }` across the whole of `src/`, tests included, so an
 * opt-out cannot hide in a file outside the egress globs.
 *
 * It sees an object property spelled `resolveHost` (identifier or string key)
 * whose value is the `null` literal. It does not see an assignment
 * (`options.resolveHost = null`), a spread of an object built elsewhere, or a
 * variable holding `null`.
 */

import type { Rule } from 'eslint'

type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/** Unqualified callee names that open a request. */
export const BARE_EGRESS_CALLEES: ReadonlySet<string> = new Set([
  'fetch',
  'withFetchTimeout',
  'withFetchStallTimeout',
  'fetchFollowingRedirects',
])

/** `<object>.fetch(...)` receivers that are the global fetch under another name. */
const GLOBAL_FETCH_RECEIVERS: ReadonlySet<string> = new Set(['globalThis', 'Bun', 'window', 'self'])

/** The callee's name when it is one of the egress primitives this rule governs. */
export const egressCalleeName = (callee: AnyNode | undefined): string | undefined => {
  if (callee === undefined) return undefined
  if (callee.type === 'Identifier') {
    const name = callee['name']
    return typeof name === 'string' && BARE_EGRESS_CALLEES.has(name) ? name : undefined
  }
  if (callee.type === 'MemberExpression' && callee['computed'] !== true) {
    const object = callee['object'] as AnyNode | undefined
    const property = callee['property'] as AnyNode | undefined
    const receiver = object?.type === 'Identifier' ? object['name'] : undefined
    if (
      property?.['name'] === 'fetch' &&
      typeof receiver === 'string' &&
      GLOBAL_FETCH_RECEIVERS.has(receiver)
    ) {
      return `${receiver}.fetch`
    }
  }
  return undefined
}

/** A destination fixed in source: a string literal or an interpolation-free template. */
export const isLiteralDestination = (node: AnyNode | undefined): boolean => {
  if (node === undefined) return false
  if (node.type === 'Literal') return typeof node['value'] === 'string'
  if (node.type === 'TemplateLiteral') {
    const expressions = node['expressions'] as readonly unknown[] | undefined
    return (expressions ?? []).length === 0
  }
  return false
}

/** The reason line an explicit resolution opt-out must carry. */
export const RESOLVE_HOST_REASON = /resolve-host: off -- \S/

/** `resolveHost: null` as an object property (identifier or string key). */
export const isResolveHostOptOut = (node: AnyNode): boolean => {
  if (node.type !== 'Property') return false
  const key = node['key'] as AnyNode | undefined
  const value = node['value'] as AnyNode | undefined
  const keyName =
    key?.type === 'Identifier' ? key['name'] : key?.type === 'Literal' ? key['value'] : undefined
  return keyName === 'resolveHost' && value?.type === 'Literal' && value['value'] === null
}

type Line = { readonly loc?: { readonly start: { readonly line: number } } | null }

/** True when a reason comment sits on the property's own line(s) or the line just above. */
export const hasReasonComment = (
  comments: readonly (Line & { readonly value: string })[],
  startLine: number,
  endLine: number
): boolean =>
  comments.some((comment) => {
    const line = comment.loc?.start.line
    if (line === undefined) return false
    return line >= startLine - 1 && line <= endLine && RESOLVE_HOST_REASON.test(comment.value)
  })

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Requests to a config- or user-chosen address go through guardedFetch, which validates the destination and every redirect hop; an opt-out of host resolution states its reason',
    },
    schema: [
      {
        type: 'object',
        properties: { bareEgress: { type: 'boolean' } },
        additionalProperties: false,
      },
    ],
    messages: {
      bareEgress:
        '`{{callee}}` to a non-literal URL bypasses the outbound-address check. Use `guardedFetch` (`@/infrastructure/egress/guarded-fetch`), which refuses private and loopback destinations and re-validates every redirect hop.',
      missingResolveHostReason:
        '`resolveHost: null` turns off host resolution, so a public name pointing at a private address is no longer refused. Say why on a `// resolve-host: off -- <reason>` comment on this line or the line above, or drop the opt-out.',
    },
  },
  create(context) {
    const options = (context.options[0] ?? {}) as { readonly bareEgress?: boolean }
    const checkBareEgress = options.bareEgress !== false
    const comments = context.sourceCode.getAllComments()
    return {
      Property(node) {
        const property = node as unknown as AnyNode &
          Line & {
            readonly loc?: {
              readonly start: { readonly line: number }
              readonly end: { readonly line: number }
            } | null
          }
        if (!isResolveHostOptOut(property)) return
        const loc = property.loc
        if (loc === undefined || loc === null) return
        if (hasReasonComment(comments, loc.start.line, loc.end.line)) return
        context.report({ node, messageId: 'missingResolveHostReason' })
      },
      CallExpression(node) {
        if (!checkBareEgress) return
        const call = node as unknown as AnyNode
        const callee = egressCalleeName(call['callee'] as AnyNode | undefined)
        if (callee === undefined) return
        const [destination] = (call['arguments'] as readonly AnyNode[] | undefined) ?? []
        if (isLiteralDestination(destination)) return
        context.report({ node, messageId: 'bareEgress', data: { callee } })
      },
    }
  },
}

export default rule
