/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/require-egress-timeout`
 *
 * Pins the second sentence of standing rule **E6**: every network egress has a
 * timeout.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * A bare `fetch` has no deadline. Not a long one — none. The default is whatever
 * the OS and the peer negotiate, which for a peer that accepts the connection
 * and then stops talking is forever. Sovrium's egress targets are exactly the
 * kind that do that: a self-hosted Ollama on a saturated box, an S3-compatible
 * endpoint mid-failover, an SMTP relay under greylisting, a user-supplied
 * webhook URL. One hung request holds its fiber, its pooled connection, and —
 * on a streaming route — a socket that `server.stop()` then cannot drain.
 *
 * `src/infrastructure/egress/with-fetch-timeout.ts` exists for this, so nobody
 * writes an `AbortController` + `setTimeout` block by hand.
 *
 * WHY NOT THE tsgo RULE. `@effect/tsgo` ships `globalFetchInEffect`, which bans
 * `fetch` in Effect code outright. It cannot tell a wrapped call from a bare
 * one, so under it `withFetchTimeout`'s own implementation is a violation and
 * the remedy is indistinguishable from the disease. It stays `off`; this rule is
 * what enforces the invariant, because it can see the difference.
 *
 * WHAT COUNTS AS EGRESS (purely syntactic — no type information)
 * -------------------------------------------------------------
 *   1. A bare global `fetch(...)` — an unqualified call, so `client.fetch(...)`
 *      and a locally shadowed `fetch` are someone else's API.
 *   2. `<anything>.sendMail(...)` — nodemailer's transport method, which has no
 *      other plausible meaning in this tree.
 *   3. `<s3>.list|file|write|delete|exists|stat(...)`, where `<s3>` is an
 *      identifier THIS FILE declares to be a `Bun.S3Client`. The receiver
 *      constraint is not fastidiousness: `.delete(` and `.file(` are `Map` and
 *      `FormData` methods too, and a bare method-name match would report them.
 *      A name is treated as an S3 client when it carries an `S3Client` type
 *      annotation anywhere in the file (parameter, declarator, or interface
 *      member — the last is what makes the destructured `params.client` in
 *      `s3-adapter.ts` resolvable) or is initialised from `new …S3Client(…)` or
 *      from a factory whose name ends in `S3Client`.
 *
 *      `presign` is NOT on that list, and the omission is load-bearing rather
 *      than an oversight — see the note on `S3_EGRESS_METHODS` below.
 *
 * WHAT MAKES A SITE SAFE (either is enough)
 * -----------------------------------------
 *   1. The call passes a `signal:` option. This is the real mechanism — it is
 *      what actually aborts the socket.
 *   2. The call sits lexically inside `withFetchTimeout(…)`, `Effect.timeout*(…)`
 *      or `Effect.timeoutOrElse(…)`.
 *
 * HONEST LIMIT, and it is the important one. `Effect.timeout` bounds the
 * RESPONSE, not the RESOURCE: interrupting the fiber does not cancel the
 * underlying socket, so the abandoned request keeps its connection until the
 * peer gives up. It is accepted here because it bounds the caller's latency and
 * is strictly better than nothing — but `withFetchTimeout` (which aborts) is the
 * remedy the message names first. The same asymmetry is documented at length for
 * the database pool in `docs/architecture/patterns/bounded-database-fan-out.md`.
 *
 * An `init` object held in a variable — `fetch(url, init)` — cannot be inspected
 * syntactically, so it reports. The remedy is to route the call through
 * `withFetchTimeout`.
 *
 * SCOPE: `src/infrastructure/**` and `src/application/**`, excluding tests and
 * `*.generated.ts`. Existing sites are frozen in `eslint-suppressions.json`; a
 * NEW unguarded egress fails on the commit that introduces it.
 */

import type { Rule } from 'eslint'

/** Any ESTree node, typed structurally (see `no-vendor-import` for why). */
type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/**
 * `Bun.S3Client` methods that cross the network.
 *
 * `presign` is deliberately ABSENT: it is declared
 * `presign(path: string, options?: S3FilePresignOptions): string` at
 * `vendor/bun/packages/bun-types/s3.d.ts:1148` — a `string`, not a
 * `Promise<string>`, because signing is local arithmetic over the credentials
 * and never contacts the object store. Every method listed below returns a
 * `Promise` on that same declaration. A call with no request has no deadline to
 * carry, so reporting it produced two findings in `s3-adapter.ts` whose only
 * available remedy was inert ceremony that reads as protection.
 */
export const S3_EGRESS_METHODS: ReadonlySet<string> = new Set([
  'list',
  'file',
  'write',
  'delete',
  'exists',
  'stat',
])

/** Call expressions that establish a deadline for everything inside them. */
const TIMEOUT_WRAPPERS: ReadonlySet<string> = new Set(['withFetchTimeout'])

/** `Effect.timeout`, `Effect.timeoutOption`, `Effect.timeoutFail`, … */
const isEffectTimeout = (callee: AnyNode | undefined): boolean => {
  if (!callee || callee.type !== 'MemberExpression' || callee['computed'] === true) return false
  const object = callee['object'] as AnyNode | undefined
  const property = callee['property'] as AnyNode | undefined
  if (object?.['name'] !== 'Effect') return false
  const name = property?.['name']
  return typeof name === 'string' && name.startsWith('timeout')
}

/**
 * The rightmost name of a type reference, so `Bun.S3Client` and a bare
 * `S3Client` both answer `S3Client`. Exported: the qualified-vs-bare
 * distinction is where a naive implementation silently stops matching
 * `s3-adapter.ts`, which annotates every parameter as `Bun.S3Client`.
 */
export const rightmostTypeName = (typeAnnotation: unknown): string | undefined => {
  const annotation = typeAnnotation as AnyNode | undefined
  if (!annotation) return undefined
  const inner = (annotation['typeAnnotation'] as AnyNode | undefined) ?? annotation
  if (inner.type !== 'TSTypeReference') return undefined
  const walk = (node: AnyNode | undefined): string | undefined => {
    if (!node) return undefined
    if (node.type === 'Identifier') return node['name'] as string | undefined
    if (node.type === 'TSQualifiedName') return walk(node['right'] as AnyNode | undefined)
    return undefined
  }
  return walk(inner['typeName'] as AnyNode | undefined)
}

/** True when a name ends in `S3Client` — the factory and constructor shapes. */
export const namesAnS3Client = (name: unknown): boolean =>
  typeof name === 'string' && /S3Client$/.test(name)

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Pins invariant I11 and standing rule E6: every network egress — `fetch`, `sendMail`, an S3 client call — carries a timeout, via `withFetchTimeout`, an `Effect.timeout*`, or an explicit `signal:`.',
      recommended: true,
      url: 'https://github.com/sovrium/sovrium/blob/main/docs/architecture/patterns/effect-conventions.md',
    },
    schema: [],
    messages: {
      unguardedEgress:
        'Unguarded network egress ({{what}}): no deadline, so a peer that accepts the connection ' +
        'and stops talking holds this fiber, its pooled connection, and on a streaming route a ' +
        'socket `server.stop()` cannot then drain. Route it through `withFetchTimeout` ' +
        '(`@/infrastructure/utils/with-fetch-timeout`), which ABORTS the request, or pass an ' +
        'explicit `signal:`. An `Effect.timeout*` around it is accepted but weaker — it bounds ' +
        'the response, not the socket. Standing rule E6, see ' +
        'docs/architecture/patterns/effect-conventions.md.',
    },
  },

  create(context) {
    const sourceCode = context.sourceCode

    /** Identifiers this file declares to hold a `Bun.S3Client`. */
    const s3Names = new Set<string>()

    const noteIfS3 = (name: unknown, typeAnnotation: unknown): void => {
      if (typeof name !== 'string') return
      if (rightmostTypeName(typeAnnotation) === 'S3Client') s3Names.add(name)
    }

    /** True when any ancestor establishes a deadline over this call. */
    const insideTimeout = (ancestors: readonly AnyNode[]): boolean =>
      ancestors.some((a) => {
        if (a.type !== 'CallExpression') return false
        const callee = a['callee'] as AnyNode | undefined
        if (callee?.type === 'Identifier' && TIMEOUT_WRAPPERS.has(callee['name'] as string)) {
          return true
        }
        return isEffectTimeout(callee)
      })

    /** True when any argument object literal carries a `signal` property. */
    const carriesSignal = (node: AnyNode): boolean => {
      const args = (node['arguments'] as readonly AnyNode[] | undefined) ?? []
      return args.some((arg) => {
        if (arg?.type !== 'ObjectExpression') return false
        const properties = (arg['properties'] as readonly AnyNode[] | undefined) ?? []
        return properties.some((p) => {
          if (p.type !== 'Property') return false
          if (p['computed'] === true) return false
          const key = p['key'] as AnyNode | undefined
          return key?.['name'] === 'signal' || key?.['value'] === 'signal'
        })
      })
    }

    /** The egress kind of a call, or `undefined` when it is not egress. */
    const egressKindOf = (node: AnyNode): string | undefined => {
      const callee = node['callee'] as AnyNode | undefined
      if (!callee) return undefined
      if (callee.type === 'Identifier' && callee['name'] === 'fetch') return 'a bare global `fetch`'
      if (callee.type !== 'MemberExpression' || callee['computed'] === true) return undefined
      const property = callee['property'] as AnyNode | undefined
      const method = property?.['name']
      if (typeof method !== 'string') return undefined
      if (method === 'sendMail') return '`sendMail`'
      if (!S3_EGRESS_METHODS.has(method)) return undefined
      const object = callee['object'] as AnyNode | undefined
      const receiver = object?.type === 'Identifier' ? (object['name'] as string) : undefined
      if (receiver === undefined || !s3Names.has(receiver)) return undefined
      return `an S3 client \`.${method}()\``
    }

    return {
      // Collect S3 bindings first. A parameter may be annotated BELOW the call
      // that uses it only in file order, never in scope order — but an interface
      // member declaring `readonly client: Bun.S3Client` genuinely can appear
      // after the function that destructures it, so reporting is deferred to
      // `Program:exit`.
      Identifier(node) {
        const n = node as unknown as AnyNode
        noteIfS3(n['name'], n['typeAnnotation'])
      },
      TSPropertySignature(node) {
        const n = node as unknown as AnyNode
        noteIfS3((n['key'] as AnyNode | undefined)?.['name'], n['typeAnnotation'])
      },
      VariableDeclarator(node) {
        const n = node as unknown as AnyNode
        const id = n['id'] as AnyNode | undefined
        const init = n['init'] as AnyNode | undefined
        if (id?.type !== 'Identifier' || !init) return
        const calleeName =
          init.type === 'NewExpression' || init.type === 'CallExpression'
            ? (() => {
                const callee = init['callee'] as AnyNode | undefined
                if (callee?.type === 'Identifier') return callee['name']
                if (callee?.type === 'MemberExpression')
                  return (callee['property'] as AnyNode | undefined)?.['name']
                return undefined
              })()
            : undefined
        if (namesAnS3Client(calleeName)) s3Names.add(id['name'] as string)
      },

      'Program:exit'(program) {
        const walk = (node: AnyNode, ancestors: readonly AnyNode[]): void => {
          if (node.type === 'CallExpression') {
            const kind = egressKindOf(node)
            if (kind !== undefined && !carriesSignal(node) && !insideTimeout(ancestors)) {
              context.report({
                node: node as never,
                messageId: 'unguardedEgress',
                data: { what: kind },
              })
            }
          }
          const keys = sourceCode.visitorKeys[node.type] ?? []
          for (const key of keys) {
            const value = node[key]
            const children = Array.isArray(value) ? value : [value]
            for (const child of children) {
              if (child && typeof (child as AnyNode).type === 'string') {
                walk(child as AnyNode, [...ancestors, node])
              }
            }
          }
        }
        walk(program as unknown as AnyNode, [])
      },
    }
  },
}

export default rule
