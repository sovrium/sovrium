/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-raw-request-body`
 *
 * Bans decoding a request body by hand in an API route — `c.req.json()`,
 * `c.req.parseBody()`, `c.req.formData()`, and the same three on the raw
 * `Request` (`c.req.raw.json()`, …).
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * Those calls hand back an UNVALIDATED structure (`any` for `json()`, a loose
 * record for the other two). Whatever the route does next — a cast, a field
 * read, a spread into a repository call — runs on a shape nobody has checked,
 * and the S4 rule ("shape everything through the `src/domain/models/api/`
 * Effect Schema definitions") is left to discipline. The repository already has
 * the one sanctioned door: `src/presentation/api/runtime/` — `effect-validator.ts`
 * (the Hono validator middleware, which also feeds the OpenAPI document) and
 * `validate-request.ts` (the imperative fallback) — both decode with Effect
 * Schema and turn a bad body into a sanitized 400. A route reading the body
 * itself bypasses both.
 *
 * WHAT IS DELIBERATELY NOT BANNED: `text()`, `arrayBuffer()`, `blob()`
 * ------------------------------------------------------------------
 * Those return BYTES, not a decoded structure, and their legitimate uses are
 * exactly the cases a schema decoder cannot serve: an inbound webhook must hash
 * the body byte-for-byte to verify its HMAC signature BEFORE anything parses it
 * (`automations/webhook-handler.ts`), and a signed-URL upload streams a binary
 * payload (`buckets/signed-urls.ts`). So the allowance is written into the
 * rule's vocabulary. Bytes that hold JSON are parsed by the kernel and decoded
 * with a schema, like any other body.
 *
 * WHAT IT MATCHES (syntactic only)
 * --------------------------------
 * A call `<anything>.req.<m>()` or `<anything>.req.raw.<m>()` with `m` one of
 * the three decoders. The context variable's name is not assumed (`c`, `ctx`,
 * `context` all match); only the `.req` member is.
 *
 * Scope (set in `eslint/security.config.ts`): `src/presentation/api/**`
 * minus `src/presentation/api/runtime/**` and tests. Existing sites are frozen
 * in `eslint-suppressions.json`.
 */

import type { Rule } from 'eslint'

/** The body readers that decode into an unvalidated structure. */
export const BANNED_BODY_READERS: ReadonlySet<string> = new Set(['json', 'parseBody', 'formData'])

/** Any ESTree node, typed structurally (see `no-partial-escape`). */
type AnyNode = { readonly type: string; readonly [key: string]: unknown }

const propertyName = (member: AnyNode): string | undefined => {
  if (member['computed'] === true) {
    const property = member['property'] as AnyNode
    return property.type === 'Literal' && typeof property['value'] === 'string'
      ? (property['value'] as string)
      : undefined
  }
  const property = member['property'] as AnyNode
  return property.type === 'Identifier' ? (property['name'] as string) : undefined
}

const isMember = (node: AnyNode | undefined, name: string): node is AnyNode =>
  node?.type === 'MemberExpression' && propertyName(node) === name

/**
 * The banned method name when `callee` is `<x>.req.<m>` or `<x>.req.raw.<m>`.
 *
 * Exported for direct unit testing.
 */
export const bannedReaderOf = (callee: AnyNode): string | undefined => {
  if (callee.type !== 'MemberExpression') return undefined
  const method = propertyName(callee)
  if (method === undefined || !BANNED_BODY_READERS.has(method)) return undefined
  const receiver = callee['object'] as AnyNode
  if (isMember(receiver, 'req')) return method
  if (isMember(receiver, 'raw') && isMember(receiver['object'] as AnyNode, 'req')) return method
  return undefined
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow reading a request body with `c.req.json()` / `parseBody()` / `formData()` outside `src/presentation/api/runtime/`; decode it through the Effect Schema validators.',
      recommended: true,
    },
    schema: [],
    messages: {
      rawRequestBody:
        '`req.{{method}}()` hands back an UNVALIDATED body, so everything downstream runs on a shape nobody checked (S4). Decode it through `src/presentation/api/runtime/` instead: the `effect-validator.ts` middleware for a route, or `validateRequest` from `validate-request.ts`, with the request schema from `src/domain/models/api/`. Reading raw BYTES for a signature check or a binary upload is allowed — use `req.text()` / `req.arrayBuffer()`.',
    },
  },

  create(context) {
    return {
      CallExpression(node) {
        const method = bannedReaderOf(node.callee as unknown as AnyNode)
        if (method === undefined) return
        context.report({ node, messageId: 'rawRequestBody', data: { method } })
      },
    }
  },
}

export default rule
