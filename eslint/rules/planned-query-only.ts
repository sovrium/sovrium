/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/planned-query-only`
 *
 * An island reads data through `src/presentation/islands/runtime/planned-query.ts`
 * only (DEC-1667, `.claude/rules/data-loading.md` §4). The wrapper's type makes
 * every read declare `meta: { reads, class }`: the tables its answer depends on
 * and whether it is a row list or a derived figure. That declaration is what
 * lets one write refresh exactly the elements it concerns (`applyWrite`). A raw
 * TanStack read declares nothing, so a write anywhere on the page leaves it
 * stale, and nothing at runtime says so.
 *
 * WHAT IT REPORTS
 * ---------------
 * Every call of `useQuery`, `useInfiniteQuery`, `useQueries`, `useSuspenseQuery`
 * or `useSuspenseInfiniteQuery` bound to an import from `@tanstack/react-query`
 * (renamed imports included), and `RQ.useQuery(...)` through a namespace import
 * of it. One report per call, so the baseline counts call sites.
 *
 * WHERE: every non-test file under `src/presentation/islands/`, except the
 * wrapper itself (`eslint/write-refresh.config.ts`). The reads left are frozen
 * in `eslint-suppressions.json` and only shrink: they read nothing a page
 * writes (the drawer's own reads, the AI chat, the command palette, the
 * session probes) and move onto the wrapper as their surfaces are reworked.
 *
 * WHAT IT DOES NOT SEE: a read hook re-exported under another name by a module
 * outside `@tanstack/react-query`, and a hand-written `useEffect` + `fetch`
 * (that one is `docs/architecture/patterns/islands-data-fetching.md`'s, by review).
 */

import type { Rule } from 'eslint'

/** TanStack's read hooks. */
export const RAW_READ_HOOKS: readonly string[] = [
  'useQuery',
  'useInfiniteQuery',
  'useQueries',
  'useSuspenseQuery',
  'useSuspenseInfiniteQuery',
]

const SOURCE = '@tanstack/react-query'

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'An island reads through planned-query (declaring what it reads), never a raw TanStack read hook',
    },
    schema: [],
    messages: {
      rawRead:
        '`{{name}}` reads without saying what it reads, so a write on the page cannot refresh it. ' +
        'Use `usePlannedQuery` / `usePlannedInfiniteQuery` from `islands/runtime/planned-query.ts` ' +
        'with `meta: { reads, class }` (DEC-1667).',
    },
  },
  create(context) {
    const locals = new Map<string, string>()
    const namespaces = new Set<string>()
    return {
      ImportDeclaration(node) {
        if (node.source.value !== SOURCE || node.importKind === 'type') return
        for (const spec of node.specifiers) {
          if (spec.type === 'ImportNamespaceSpecifier') namespaces.add(spec.local.name)
          if (spec.type !== 'ImportSpecifier' || spec.importKind === 'type') continue
          const imported = spec.imported.type === 'Identifier' ? spec.imported.name : ''
          if (RAW_READ_HOOKS.includes(imported)) locals.set(spec.local.name, imported)
        }
      },
      CallExpression(node) {
        const { callee } = node
        const name =
          callee.type === 'Identifier'
            ? locals.get(callee.name)
            : callee.type === 'MemberExpression' &&
                callee.object.type === 'Identifier' &&
                namespaces.has(callee.object.name) &&
                callee.property.type === 'Identifier' &&
                RAW_READ_HOOKS.includes(callee.property.name)
              ? callee.property.name
              : undefined
        if (name !== undefined) context.report({ node, messageId: 'rawRead', data: { name } })
      },
    }
  },
}

export default rule
