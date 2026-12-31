/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-loopback-read-in-render`
 *
 * A page's reads go through the page data plan and the application's read
 * use-cases, as the reader (DEC-1670 point 15, ADR-067, `.claude/rules/data-loading.md`
 * L2): never through a request the app sends to itself. A loopback read
 * re-enters the whole HTTP stack: every middleware runs again, the read escapes
 * the plan's merge and the read-set cache, and its cost is invisible to the
 * page's statement count.
 *
 * WHAT IT REPORTS (one report per site)
 * -----------------------------------------------------------------
 * - `loopbackModule`: an import (value or type) of a module that answers a
 *   request in this process: the loopback reader itself, the in-process hop,
 *   the self-request handler, and the `AppSelfDispatch` port. Matched on the
 *   specifier's tail, so an alias and a relative path are both seen.
 * - `loopbackSeam`: an import of, or a declaration of, one of the three
 *   injected seam types the loopback reaches the render tree through
 *   (`SystemRowsFetcher`, `SystemRecordFetcher`, `FetchSystemPage`). The render
 *   tree never imports the reader: it receives it as an option, so the seam's
 *   types are where it is visible.
 *
 * WHERE (`eslint/page-reads.config.ts`): the render tree, the page-render
 * funnels under `src/presentation/api/pages/` and the mounted app's render
 * options, and `src/application/use-cases/pages/` (the plan's runner). NOT the
 * batch route: `POST /api/reads` answers its
 * entries in process by design (DEC-1650) and lives under
 * `src/presentation/api/tables/`, which this rule does not cover; nor does it
 * report `hono.fetch(...)`, which is how that route dispatches.
 *
 * ENFORCING, with no suppression, and `Data Plan Coverage` refuses a new suppression of
 * this rule, so its list stays empty.
 *
 * WHAT IT DOES NOT SEE: a property that carries the reader without its type
 * being imported (`fetchSystemRows: options.fetchSystemRows`, inferred), a
 * dynamic `import()` of the reader, and a hand-written `fetch` to the app's
 * own origin (that one is `sovrium/egress-through-guarded-fetch`'s, which
 * refuses an unguarded `fetch` anywhere under `src/`).
 */

import type { Rule } from 'eslint'

/** The modules that answer a request in this process, by specifier tail. */
export const LOOPBACK_MODULE_TAILS: readonly string[] = [
  'egress/system-rows-fetcher',
  'egress/in-process-hop',
  'server/self-request-handler',
  'services/app-self-dispatch',
]

/** The injected seam types the loopback reader reaches the render tree through. */
export const LOOPBACK_SEAM_TYPES: readonly string[] = [
  'SystemRowsFetcher',
  'SystemRecordFetcher',
  'FetchSystemPage',
]

const isLoopbackModule = (source: string): boolean =>
  LOOPBACK_MODULE_TAILS.some((tail) => source === tail || source.endsWith(`/${tail}`))

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'A page read goes through the page data plan and the read use-cases, never through a request the app sends to itself',
    },
    schema: [],
    messages: {
      loopbackModule:
        '`{{source}}` answers a request in this process: a page read through it re-enters the ' +
        'whole HTTP stack, escapes the page data plan and the read-set cache, and is not counted. ' +
        'Read through the application read use-cases instead (DEC-1670 point 15).',
      loopbackSeam:
        '`{{name}}` is the seam the loopback reader reaches the render tree through. Plan the read ' +
        '(page data plan) and read it through the read use-cases, as the reader (DEC-1670 point 15).',
    },
  },
  create(context) {
    return {
      ImportDeclaration(node) {
        const source = typeof node.source.value === 'string' ? node.source.value : ''
        if (isLoopbackModule(source)) {
          context.report({ node, messageId: 'loopbackModule', data: { source } })
          return
        }
        for (const spec of node.specifiers) {
          if (spec.type !== 'ImportSpecifier') continue
          const imported = spec.imported.type === 'Identifier' ? spec.imported.name : ''
          if (LOOPBACK_SEAM_TYPES.includes(imported))
            context.report({ node: spec, messageId: 'loopbackSeam', data: { name: imported } })
        }
      },
      // A declaration of the seam (`export type SystemRowsFetcher = ...`). Read
      // structurally: the core rule types carry no TypeScript node kinds.
      'TSTypeAliasDeclaration, TSInterfaceDeclaration'(node: Rule.Node) {
        const id: unknown = Reflect.get(node, 'id')
        const raw: unknown = typeof id === 'object' && id !== null ? Reflect.get(id, 'name') : ''
        const name = typeof raw === 'string' ? raw : ''
        if (LOOPBACK_SEAM_TYPES.includes(name))
          context.report({ node, messageId: 'loopbackSeam', data: { name } })
      },
    }
  },
}

export default rule
