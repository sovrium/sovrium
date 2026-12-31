/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-repository-in-route`
 *
 * A route is thin: it reads the request, calls ONE use-case through
 * `runHandlerEffect(c, respondWith(c, useCase(…), responseSchema))`, and
 * shapes the answer (ADR-072 D1,
 * `docs/architecture/patterns/use-case-conventions.md` § Thin routes). A route
 * that reaches a repository itself is the use-case, so the CLI verb, the MCP
 * tool or the automation doing the same work re-implements it, and the
 * authorisation that belongs to the use-case lives in the route.
 *
 * WHAT IT REPORTS
 * ---------------
 * A repository TAG put to work in a route. A tag is an identifier the file
 * imports by value whose local name ends in `Repository`
 * (`OAuthConnectionRepository`, `AuthRepository`, …): every repository port
 * under `application/ports/repositories/` is named that way. "Put to work" is
 * any of:
 *
 * - `yield* Tag` (and `yield* Tag.pipe(…)`, `yield* (Tag)`);
 * - `Tag.use(…)` and `Tag.pipe(…)`;
 * - `Effect.service(Tag)`, and `Effect.flatMap|andThen|map|tap(Tag, …)`.
 *
 * NOT REPORTED: `Effect.provideService(Tag, live)` and `Layer` wiring (that is
 * composition, held by the boundaries allowance, not this rule), a type-only
 * import or a type position, a method called on a repository INSTANCE a
 * use-case handed the route (`repository.findById(…)`), and a tag reached
 * through an alias or a namespace import.
 *
 * WHERE: every non-test file under `src/presentation/api/`
 * (`eslint/architecture-shapes.config.ts`). The baseline in
 * `eslint-suppressions.json` only shrinks.
 */

import type { Rule } from 'eslint'

type AnyNode = { readonly type: string; readonly [key: string]: unknown }

const DOC = 'docs/architecture/patterns/use-case-conventions.md § Thin routes'

const isRepositoryName = (name: string): boolean => /^[A-Z]\w*Repository$/.test(name)

/** `Effect.<name>` callees whose FIRST argument, when a tag, is run. */
const EFFECT_RUNNERS: ReadonlySet<string> = new Set(['service', 'flatMap', 'andThen', 'map', 'tap'])

/** Tag methods that run the tag. */
const TAG_METHODS: ReadonlySet<string> = new Set(['use', 'pipe'])

const unwrap = (node: AnyNode | null | undefined): AnyNode | undefined => {
  let current = node ?? undefined
  while (current?.type === 'TSAsExpression' || current?.type === 'TSNonNullExpression') {
    current = current['expression'] as AnyNode | undefined
  }
  return current
}

const staticName = (node: AnyNode | undefined): string | undefined =>
  node?.type === 'Identifier' ? (node['name'] as string) : undefined

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description: 'A route calls one use-case; it never puts a repository tag to work itself',
    },
    schema: [],
    messages: {
      repositoryInRoute:
        'This route puts `{{tag}}` to work itself, so the route is the use-case. Move the read or ' +
        'write (and its authorisation) into ONE use-case under `application/use-cases/<slug>/` ' +
        'that declares `{{tag}}` in its `R`, and call it with ' +
        '`runHandlerEffect(c, respondWith(c, useCase(…), responseSchema))` ' +
        `(${DOC}; ADR-072 D1).`,
    },
  },
  create(context) {
    /** Local names of value-imported repository tags in this file. */
    const tags = new Set<string>()

    const reportIfTag = (node: AnyNode | undefined, at: AnyNode): boolean => {
      const name = staticName(unwrap(node))
      if (name === undefined || !tags.has(name)) return false
      context.report({
        node: at as unknown as Rule.Node,
        messageId: 'repositoryInRoute',
        data: { tag: name },
      })
      return true
    }

    return {
      ImportDeclaration(node) {
        const declaration = node as unknown as AnyNode
        if (declaration['importKind'] === 'type') return
        const specifiers = (declaration['specifiers'] as readonly AnyNode[] | undefined) ?? []
        for (const specifier of specifiers) {
          if (specifier.type !== 'ImportSpecifier' || specifier['importKind'] === 'type') continue
          const local = staticName(specifier['local'] as AnyNode | undefined)
          if (local !== undefined && isRepositoryName(local)) tags.add(local)
        }
      },
      YieldExpression(node) {
        const expression = node as unknown as AnyNode
        if (expression['delegate'] !== true) return
        const argument = unwrap(expression['argument'] as AnyNode | null | undefined)
        // `yield* Tag.pipe(…)` / `yield* Tag.use(…)` is reported once, by the
        // CallExpression visitor below.
        reportIfTag(argument, expression)
      },
      CallExpression(node) {
        const call = node as unknown as AnyNode
        const callee = unwrap(call['callee'] as AnyNode | undefined)
        if (callee?.type !== 'MemberExpression' || callee['computed'] === true) return
        const method = staticName(callee['property'] as AnyNode | undefined)
        if (method === undefined) return
        const object = unwrap(callee['object'] as AnyNode | undefined)
        if (TAG_METHODS.has(method) && reportIfTag(object, call)) return
        if (staticName(object) === 'Effect' && EFFECT_RUNNERS.has(method)) {
          const [first] = (call['arguments'] as readonly AnyNode[] | undefined) ?? []
          reportIfTag(first, call)
        }
      },
    }
  },
}

export default rule
