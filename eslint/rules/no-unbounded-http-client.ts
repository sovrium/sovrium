/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-unbounded-http-client`
 *
 * Pins standing rule **E6** ("every network egress has a timeout that aborts")
 * for egress that goes through Effect's `HttpClient` rather than `fetch`.
 * Decided in [ADR-046](../../docs/architecture/decisions/046-single-agent-runtime-on-effect-ai.md) D5.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * `sovrium/require-egress-timeout` sees a bare `fetch(...)` call. It cannot see
 * an `HttpClient` request, and after ADR-046 the busiest egress in the binary —
 * the model provider calls — is exactly that: `@effect/ai-openai-compat` builds
 * its requests inside `node_modules`, where no lint runs, and executes them on
 * whatever `HttpClient` service the layer graph provides. The request sites are
 * unlintable by construction. The PROVISION site is not: a fetch-backed
 * `HttpClient` is constructed in exactly one way, `FetchHttpClient.layer`. So
 * the control point is the import of `FetchHttpClient`, and the rule is that it
 * happens in one place, `src/infrastructure/egress/`, where the client is
 * wrapped with a deadline before anything can be given it.
 *
 * WHY A DEADLINE ON `HttpClient` IS ENOUGH THERE (and is not for `fetch`)
 * ----------------------------------------------------------------------
 * `require-egress-timeout` warns that `Effect.timeout` bounds the RESPONSE and
 * not the RESOURCE, because interrupting a fiber does not cancel a promise. For
 * `HttpClient` that is false: `HttpClient.make` (effect/http/HttpClient.ts)
 * owns an `AbortController` per request and calls `controller.abort()` when the
 * request fiber is interrupted, and it registers the response so an abandoned
 * BODY is aborted too. A timeout applied with `HttpClient.transform` therefore
 * closes the socket. What it does not bound is a streamed body that keeps
 * trickling: that needs an idle deadline on the stream that FAILS
 * (`Stream.timeoutOrElse` into a failing stream) — `Stream.timeout` ends the
 * stream silently, and a truncated reply would read as a complete one.
 *
 * WHAT IT MATCHES (purely syntactic)
 * ----------------------------------
 *   1. Any static import, re-export or dynamic `import()` of
 *      `effect/http/FetchHttpClient`.
 *   2. A named import of `FetchHttpClient` from the `effect/http` barrel.
 *   3. `<ns>.FetchHttpClient` where `<ns>` is a namespace import of
 *      `effect/http` in the same file.
 *
 * Scope lives in `eslint/effect-invariants.config.ts`, not here: the home
 * (`src/infrastructure/egress/**`) and the one pre-existing site are exempted
 * there by path, each with its reason.
 */

import type { Rule } from 'eslint'

const FETCH_HTTP_CLIENT_MODULE = 'effect/http/FetchHttpClient'
const HTTP_BARREL = 'effect/http'
const EXPORT_NAME = 'FetchHttpClient'

/** Any ESTree node, typed structurally (see `no-partial-escape` for why). */
type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/** The string value of a node when it is a plain string literal. */
const stringValueOf = (node: unknown): string | undefined => {
  const candidate = node as AnyNode | undefined
  if (!candidate || candidate.type !== 'Literal') return undefined
  const value = candidate['value']
  return typeof value === 'string' ? value : undefined
}

/** The name of an `Identifier` or string-literal module export name. */
const exportNameOf = (node: unknown): string | undefined => {
  const candidate = node as AnyNode | undefined
  if (!candidate) return undefined
  if (candidate.type === 'Identifier') return candidate['name'] as string
  return stringValueOf(candidate)
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow constructing a fetch-backed Effect `HttpClient` outside `src/infrastructure/egress/`, where the client is given a deadline that aborts (E6).',
      recommended: true,
      url: 'https://github.com/sovrium/sovrium/blob/main/docs/architecture/decisions/046-single-agent-runtime-on-effect-ai.md',
    },
    schema: [],
    messages: {
      unboundedHttpClient:
        'Constructs a fetch-backed Effect `HttpClient` from `FetchHttpClient`. Every egress has a deadline that aborts (standing rule E6), and an `HttpClient` gets it in ONE place: the bounded layer in `src/infrastructure/egress/` (ADR-046 D5), which wraps the client with a timeout via `HttpClient.transform` — interruption aborts the request there — plus the shared retry schedule. Provide that layer instead of `FetchHttpClient.layer`. Provider packages such as `@effect/ai-openai-compat` build their requests where no lint can see them, so the layer they are given is the only place the deadline can be enforced.',
    },
  },

  create(context) {
    const httpNamespaces = new Set<string>()

    const reportModule = (node: unknown, source: unknown): void => {
      if (stringValueOf(source) !== FETCH_HTTP_CLIENT_MODULE) return
      context.report({ node: node as never, messageId: 'unboundedHttpClient' })
    }

    return {
      ImportDeclaration(node) {
        const source = stringValueOf(node.source)
        if (source === FETCH_HTTP_CLIENT_MODULE) {
          context.report({ node, messageId: 'unboundedHttpClient' })
          return
        }
        if (source !== HTTP_BARREL) return
        for (const specifier of node.specifiers) {
          if (specifier.type === 'ImportNamespaceSpecifier') {
            httpNamespaces.add(specifier.local.name)
          } else if (
            specifier.type === 'ImportSpecifier' &&
            exportNameOf(specifier.imported) === EXPORT_NAME
          ) {
            context.report({ node: specifier, messageId: 'unboundedHttpClient' })
          }
        }
      },
      ImportExpression: (node) => reportModule(node, (node as unknown as AnyNode)['source']),
      ExportAllDeclaration: (node) => reportModule(node, node.source),
      ExportNamedDeclaration(node) {
        reportModule(node, node.source)
        if (stringValueOf(node.source) !== HTTP_BARREL) return
        for (const specifier of node.specifiers) {
          if (exportNameOf(specifier.local) === EXPORT_NAME) {
            context.report({ node: specifier, messageId: 'unboundedHttpClient' })
          }
        }
      },
      MemberExpression(node) {
        const object = node.object as unknown as AnyNode
        if (object.type !== 'Identifier' || !httpNamespaces.has(object['name'] as string)) return
        if (!node.computed && exportNameOf(node.property) === EXPORT_NAME) {
          context.report({ node, messageId: 'unboundedHttpClient' })
        }
      },
    }
  },
}

export default rule
