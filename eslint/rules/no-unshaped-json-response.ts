/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-unshaped-json-response`
 *
 * A JSON success response leaves an API route through its published schema:
 * `respondWith(c, program, ResponseSchema)` (`api/runtime/run-effect.ts`),
 * which validates the value against the `src/domain/models/api/` contract and
 * answers a 500 rather than a half-valid body. A route calling `c.json(value)`
 * for a 2xx answers whatever the use-case or the port returned.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * Standing rule S4 says responses are shaped through the `models/api` Effect
 * Schema definitions. The encode step is what makes the OpenAPI document
 * describe the bytes: a column added to a port DTO reaches the wire only once
 * the contract names it.
 *
 * WHAT IT MATCHES (purely syntactic)
 * ---------------------------------
 * A call `<ctx>.json(value)` or `<ctx>.json(value, status)` whose status is
 * absent or a numeric literal from 200 to 299, where `value` is NOT:
 *
 *   - the output of a schema codec — a call whose (possibly curried) head is
 *     `Schema.encode*` / `Schema.decode*` (`Schema.encodeSync(S)(v)`);
 *   - an identifier bound by a single same-file `const` to such a call;
 *   - `<x>.data` / `<x>.success` read off a same-file `const` bound to a codec
 *     call (`decodeSafe(S)(v)` / `Schema.decodeUnknownResult(S)(v)` results).
 *
 * An error status (4xx/5xx) is out of scope: error envelopes go through
 * `sanitizeError` and its own rule (E5, `sovrium/no-bare-error-envelope`). A
 * non-literal status is out of scope too — the rule cannot read it, and a
 * guess in either direction would be a false finding.
 *
 * The receiver is not assumed to be named `c`; any `<x>.json(<arg>)` with an
 * argument matches, which keeps a renamed context visible. `Response.json` and
 * `res.json()` (no argument) are not answers and are not matched.
 *
 * THE ALLOWANCES
 * --------------
 * Enforced at `error` over `src/presentation/api/**`, with `api/runtime/`, the
 * shaping door, exempt (`eslint/security.config.ts`). A few answers have no
 * `models/api` schema to pass through: a foreign protocol's acknowledgement, a
 * document generated whole, a body another library shaped. Each file is listed
 * in the `allow` option with the EXACT number of sites it holds and why, so one
 * more site in that file reports every site, and one fewer reports the row as
 * stale until its count drops. A count rather than a line number, because a
 * line moves on every edit above it.
 */

import { toRepoPath } from './no-local-html-escaper'
import { resolveInitializer } from './no-unguarded-navigation'
import type { Rule, Scope } from 'eslint'

type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/** One file's deliberate unshaped answers. Exported for `eslint/security.config.ts`. */
export interface UnshapedAllowance {
  /** Repository-relative path. */
  readonly file: string
  /** How many unshaped 2xx sites the file holds, exactly. */
  readonly sites: number
  readonly reason: string
}

const CODEC = /^(?:encode|decode)/

/** The head identifier of a possibly-curried call: `Schema.encodeSync(S)(v)` -> `encodeSync`. */
const headName = (call: AnyNode): string | undefined => {
  let callee = call['callee'] as AnyNode
  while (callee.type === 'CallExpression') callee = callee['callee'] as AnyNode
  if (callee.type === 'Identifier') return callee['name'] as string
  if (callee.type === 'MemberExpression') {
    const property = callee['property'] as AnyNode
    return property.type === 'Identifier' ? (property['name'] as string) : undefined
  }
  return undefined
}

const isCodecCall = (node: AnyNode | undefined): boolean =>
  node?.type === 'CallExpression' && CODEC.test(headName(node) ?? '')

/** Whether a response value provably went through a schema. Exported for tests. */
export const isShapedValue = (
  node: AnyNode | undefined,
  scope: Scope.Scope | null | undefined
): boolean => {
  if (node === undefined) return false
  if (isCodecCall(node)) return true
  if (node.type === 'Identifier') {
    return isCodecCall(resolveInitializer(node['name'] as string, scope))
  }
  if (node.type === 'MemberExpression' && node['computed'] !== true) {
    const property = (node['property'] as AnyNode)['name']
    const object = node['object'] as AnyNode
    return (
      (property === 'data' || property === 'success') &&
      object.type === 'Identifier' &&
      isCodecCall(resolveInitializer(object['name'] as string, scope))
    )
  }
  return false
}

/** Absent, or a literal 2xx. Exported for tests. */
export const isSuccessStatus = (status: AnyNode | undefined): boolean =>
  status === undefined ||
  (status.type === 'Literal' &&
    typeof status['value'] === 'number' &&
    status['value'] >= 200 &&
    status['value'] < 300)

const rule: Rule.RuleModule = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'A JSON 2xx response is shaped by its `models/api` schema through `respondWith`, not a bare `c.json(value)` (S4)',
    },
    schema: [
      {
        type: 'object',
        properties: {
          allow: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                file: { type: 'string' },
                sites: { type: 'number' },
                reason: { type: 'string' },
              },
              required: ['file', 'sites', 'reason'],
              additionalProperties: false,
            },
          },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      unshapedJson:
        'This answers a 2xx with a value no schema checked, so a field added upstream reaches the wire silently (S4). Return `respondWith(c, program, ResponseSchema)` from `api/runtime/run-effect.ts`, with the response schema from `src/domain/models/api/`.',
      staleAllowance:
        'The `allow` entry for this file admits {{allowed}} unshaped site(s) and the file holds {{found}}: the rest drained, so lower or delete the entry in `eslint/security.config.ts`.',
    },
  },
  create(context) {
    const options = (context.options[0] ?? {}) as { readonly allow?: readonly UnshapedAllowance[] }
    const file = toRepoPath(context.filename, context.cwd)
    const allowance = (options.allow ?? []).find((entry) => entry.file === file)
    const found: Rule.Node[] = []
    return {
      CallExpression(node) {
        const callee = node.callee as unknown as AnyNode
        if (callee.type !== 'MemberExpression' || callee['computed'] === true) return
        if ((callee['property'] as AnyNode)['name'] !== 'json') return
        if ((callee['object'] as AnyNode).type === 'Identifier') {
          // `Response.json(…)` builds a response outside the Hono context; it is
          // not the route's answer channel this rule is about.
          if ((callee['object'] as AnyNode)['name'] === 'Response') return
        }
        const [value, status] = node.arguments as unknown as readonly AnyNode[]
        if (value === undefined || !isSuccessStatus(status)) return
        if (isShapedValue(value, context.sourceCode.getScope(node))) return
        found.push(node)
      },
      'Program:exit'(program: Rule.Node) {
        if (allowance !== undefined && found.length < allowance.sites) {
          context.report({
            node: program,
            messageId: 'staleAllowance',
            data: { allowed: String(allowance.sites), found: String(found.length) },
          })
        }
        if (allowance !== undefined && found.length <= allowance.sites) return
        for (const node of found) context.report({ node, messageId: 'unshapedJson' })
      },
    }
  },
}

export default rule
