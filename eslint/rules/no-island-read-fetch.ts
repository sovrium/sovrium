/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-island-read-fetch`
 *
 * The sibling of `sovrium/planned-query-only` for the read that rule cannot
 * see: a hand-written `fetch(` that READS. An island reads through
 * `usePlannedQuery` (`islands/runtime/planned-query.ts`), which declares what
 * it reads so a write refreshes it (DEC-1667), and the server draws what the
 * page shows in the first place (`.claude/rules/data-loading.md` L2). A raw
 * read is invisible to both: a write on the page leaves it stale, and the
 * page's data plan cannot count it (`docs/architecture/patterns/islands-data-fetching.md`
 * § Hand-written `fetch`).
 *
 * WHAT IT REPORTS
 * ---------------
 * A call of the global `fetch` (bare, or as `window.fetch` / `globalThis.fetch`
 * / `self.fetch`) that is a READ by its own text:
 *
 *   - no second argument, or
 *   - an object literal without a spread and without a `method` key, or
 *   - an object literal whose `method` is the string `'GET'` or `'HEAD'`.
 *
 * WHAT IT LEAVES TO OTHERS: a write (a `method` other than GET or HEAD) is
 * not reported here; what a write does to the cache afterwards is
 * `sovrium/no-hand-cache-write`'s, so the two never report the same call.
 * A call whose init it cannot read (a variable, a spread with no `method`,
 * a computed method) is left alone rather than guessed at. `$fetch` and other
 * members of a client object are not the global `fetch`.
 *
 * WHERE: every non-test file under `src/presentation/islands/`, except
 * `islands/runtime/` (the transport the planned reads and the write primitive
 * are built on). The remaining sites are frozen in `eslint-suppressions.json`,
 * and each moves onto `usePlannedQuery`.
 */

import type { Rule } from 'eslint'

/** A node read structurally (no `estree` dependency). */
type AnyNode = { readonly type: string; readonly [key: string]: unknown }

const HOSTS = new Set(['window', 'globalThis', 'self'])
const READ_METHODS = new Set(['GET', 'HEAD'])

export const isGlobalFetch = (callee: AnyNode): boolean => {
  if (callee.type === 'Identifier') return callee['name'] === 'fetch'
  if (callee.type !== 'MemberExpression' || callee['computed'] === true) return false
  const object = callee['object'] as AnyNode
  const property = callee['property'] as AnyNode
  return (
    object.type === 'Identifier' &&
    HOSTS.has(object['name'] as string) &&
    property.type === 'Identifier' &&
    property['name'] === 'fetch'
  )
}

const keyName = (property: AnyNode): string | undefined => {
  if (property['computed'] === true) return undefined
  const key = property['key'] as AnyNode
  if (key.type === 'Identifier') return key['name'] as string
  return key.type === 'Literal' && typeof key['value'] === 'string' ? key['value'] : undefined
}

/** `'read'`, `'write'`, or `'unknown'` from the init argument's own text. */
export const classifyInit = (init: AnyNode | undefined): 'read' | 'write' | 'unknown' => {
  if (init === undefined) return 'read'
  if (init.type !== 'ObjectExpression') return 'unknown'
  const properties = init['properties'] as readonly AnyNode[]
  const method = properties.find(
    (property) => property.type === 'Property' && keyName(property) === 'method'
  )
  if (method === undefined) {
    return properties.some((property) => property.type === 'SpreadElement') ? 'unknown' : 'read'
  }
  const value = method['value'] as AnyNode
  if (value.type !== 'Literal' || typeof value['value'] !== 'string') return 'unknown'
  return READ_METHODS.has(value['value'].toUpperCase()) ? 'read' : 'write'
}

const DOC = 'docs/architecture/patterns/islands-data-fetching.md § Hand-written fetch'

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'An island reads through usePlannedQuery (declaring what it reads), never a hand-written read fetch',
    },
    schema: [],
    messages: {
      readFetch:
        'A hand-written read `fetch` says nothing about what it reads, so a write on the page ' +
        'cannot refresh it and the page data plan cannot count it. Read through ' +
        '`usePlannedQuery` (`islands/runtime/planned-query.ts`) with `meta: { reads, class }`, ' +
        `or take the value from the server-drawn props (DEC-1667; ${DOC}).`,
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (!isGlobalFetch(node.callee as unknown as AnyNode)) return
        const init = node.arguments[1] as unknown as AnyNode | undefined
        if (classifyInit(init) === 'read') context.report({ node, messageId: 'readFetch' })
      },
    }
  },
}

export default rule
