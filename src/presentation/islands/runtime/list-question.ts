/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the browser can tell of a cached list's question from its key, to apply
 * someone else's change to it in place (`apply-write-remote.ts`): whether the
 * question is plain, which fields the server counts its records by, and the
 * counts its answer carries (its total, its groups'). Pure, and no part of the
 * write runtime: it imports nothing.
 */

/** The records of a cached answer, all pages; a paged answer's total is its first page's. */
export const totalOf = (data: unknown): number | undefined => {
  const held = data as { readonly total?: unknown; readonly pages?: readonly unknown[] } | undefined
  const total = Array.isArray(held?.pages)
    ? (held.pages[0] as { readonly total?: unknown } | undefined)?.total
    : held?.total
  return typeof total === 'number' ? total : undefined
}

/** Rewrite every page's total of a cached answer, moved by `delta`. */
export const withTotal = (data: unknown, delta: number): unknown => {
  if (typeof data !== 'object' || data === null) return data
  const held = data as Readonly<Record<string, unknown>>
  if (Array.isArray(held['pages'])) {
    return {
      ...held,
      pages: (held['pages'] as readonly unknown[]).map((page) => withTotal(page, delta)),
    }
  }
  return typeof held['total'] === 'number' ? { ...held, total: held['total'] + delta } : data
}

/**
 * Whether a list-family view's key (`hooks/use-records-query.ts`,
 * `buildPageQueryKey`: prefix, table, view, filter, sort, size, extra
 * parameters) asks nothing only the server can judge: no view, filter, sort,
 * shared filter or search. Naming the fields a view draws (`fields`, with its
 * `envelope`) narrows what each row carries, never which rows answer. Read here
 * rather than declared by the view, so the views' own code stays as small as it was.
 */
const PLAIN_PARAMS: ReadonlySet<string> = new Set(['lang', 'listBody', 'fields', 'envelope'])

export const plainListKey = (key: readonly unknown[], also?: string): boolean => {
  const [prefix, , view, filter, sort, , extra] = key
  return (
    typeof prefix === 'string' &&
    /-record(s|-pages)$/.test(prefix) &&
    view === undefined &&
    filter === undefined &&
    sort === undefined &&
    Object.keys(extra ?? {}).every((name) => PLAIN_PARAMS.has(name) || name === also)
  )
}

/**
 * The fields a plain list also asks the server to count its records by
 * (`groupBy`: a board's columns and lanes), every group counted (no
 * `groupLimit`): a record placed in or taken out moves its groups' counts.
 */
export const groupedBy = (key: readonly unknown[]): readonly string[] | undefined => {
  const by = (key[6] as { readonly groupBy?: unknown } | undefined)?.groupBy
  return typeof by === 'string' && plainListKey(key, 'groupBy') ? by.split(',') : undefined
}

/** A counted group's path: its values outermost first, as the server names them. */
const pathOf = (group: { readonly name?: unknown; readonly path?: unknown }) =>
  (Array.isArray(group.path) ? group.path : [group.name]).map(String)

/**
 * `data` with every counted group holding `row` (its values of `by`, `''` when
 * empty) moved by `delta`; `undefined` when no group names the row's whole
 * path, and the list then reads itself again.
 */
export const recounted = (
  data: unknown,
  row: Readonly<Record<string, unknown>>,
  by: readonly string[],
  delta: number
): unknown => {
  const groups = (data as { readonly countedGroups?: unknown } | undefined)?.countedGroups
  const path = by.map((field) => String(row[field] ?? ''))
  const holds = (group: object) => pathOf(group).every((name, at) => name === path[at])
  return Array.isArray(groups) &&
    groups.some((group) => pathOf(group).length === by.length && holds(group))
    ? {
        ...(data as object),
        countedGroups: groups.map((group: { readonly count: number }) =>
          holds(group) ? { ...group, count: group.count + delta } : group
        ),
      }
    : undefined
}
