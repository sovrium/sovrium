/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-hand-cache-write`
 *
 * After a write, the page's caches are changed in ONE place: `applyWrite`
 * (`src/presentation/islands/runtime/apply-write*.ts`, DEC-1667). It keeps a
 * snapshot of every cache it touches, patches row lists by id, re-reads the
 * derived figures in one batch and puts everything back if the write is
 * refused. The seed reader (`runtime/seed-page-data.ts`) fills the cache from
 * the server's answer at mount. A hand-written `setQueryData` elsewhere is an
 * optimistic update with no rollback; a hand-written `invalidateQueries` is a
 * refresh of one element when the write concerned five, and a second read of
 * what `applyWrite` already re-read (`.claude/rules/data-loading.md` §4).
 *
 * WHAT IT REPORTS: every call of a member named `setQueryData`,
 * `setQueriesData` or `invalidateQueries` (on any object: a query client is
 * passed around under many names), one report per call.
 *
 * WHERE: every non-test file under `src/presentation/islands/`, except
 * `runtime/apply-write*.ts` and `runtime/seed-page-data.ts`
 * (`eslint/write-refresh.config.ts`). The sites left are frozen in
 * `eslint-suppressions.json` and drain as their writes move onto `applyWrite`.
 *
 * WHAT IT DOES NOT SEE: a cache method read by a computed key or destructured
 * off the client first (`const { setQueryData } = client`).
 */

import type { Rule } from 'eslint'

/** The query client's cache-writing methods. */
export const CACHE_WRITES: readonly string[] = [
  'setQueryData',
  'setQueriesData',
  'invalidateQueries',
]

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description: 'The query cache is written after a write by applyWrite only',
    },
    schema: [],
    messages: {
      handWrite:
        '`{{name}}` changes the cache by hand, with no snapshot and no rollback. End the write in ' +
        '`applyWrite` (`islands/runtime/apply-write.ts`), which patches and re-reads every ' +
        'element the write concerns (DEC-1667).',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const { callee } = node
        if (callee.type !== 'MemberExpression') return
        const name =
          callee.property.type === 'Identifier' && !callee.computed
            ? callee.property.name
            : callee.property.type === 'Literal' && typeof callee.property.value === 'string'
              ? callee.property.value
              : undefined
        if (name !== undefined && CACHE_WRITES.includes(name)) {
          context.report({ node, messageId: 'handWrite', data: { name } })
        }
      },
    }
  },
}

export default rule
