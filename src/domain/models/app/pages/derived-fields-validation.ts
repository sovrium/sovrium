/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { boundNodesOf } from './record-binding-walk'

/**
 * What a `description-list`'s `{ fieldsFrom: table }` item can actually read,
 * judged on one page.
 *
 * The item stands for every readable field of the bound record's table, so it
 * needs a record: the page's own `dataSource` (`mode: single`, its table named
 * or a `$param` reference), an ancestor's, or the list's own. With none, the
 * list would draw nothing at all, the silent failure this refuses. And it
 * stands for every field once: a second such item could only draw each field
 * twice.
 *
 * The record-binding walk is the one `$record.` references are judged by
 * ({@link boundNodesOf}); like that rule it declines to refuse where it cannot
 * tell (an ancestor bound to a system endpoint counts as bound), since refusing
 * a valid page is the one direction an author cannot work around.
 *
 * Pure: no I/O.
 */
export function derivedFieldViolations(
  page: Readonly<Record<string, unknown>>,
  label: string
): readonly string[] {
  return boundNodesOf(page).flatMap(({ node, boundByAncestor }) => {
    if (node['type'] !== 'description-list' || !Array.isArray(node['items'])) return []
    const derived = node['items'].filter(
      (item: unknown) => isRecord(item) && item['fieldsFrom'] !== undefined
    ).length
    if (derived === 0) return []
    const bound = boundByAncestor || isRecord(node['dataSource'])
    return [
      ...(bound
        ? []
        : [
            `${label} declares a description-list item fieldsFrom: table with no record bound from a table — there is no record whose fields it could draw. Bind the page (or an ancestor) to one record with dataSource: { table, mode: single }`,
          ]),
      ...(derived > 1
        ? [
            `${label} declares a description-list with fieldsFrom: table more than once — one such item already stands for every readable field of the bound record`,
          ]
        : []),
    ]
  })
}
