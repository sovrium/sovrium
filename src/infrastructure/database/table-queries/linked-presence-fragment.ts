/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import {
  isLinkPresenceValue,
  LINK_PRESENCE_OPERATOR,
  type LinkPresenceValue,
} from '@/domain/models/app/tables/linked-presence-filter-service'
import { ruledRelatedTextFragment } from './related-text-fragment'
import { tenantRelation, type TenantDialect } from './statement/tenant-relation'
import { validateColumnName } from './statement/validation'

/** A filter node over the related table, compiled by the filter-tree renderer. */
type RenderRule = (rule: unknown) => Readonly<SQL>

interface Leaf {
  readonly field: string
  readonly operator: string
  readonly value?: unknown
}

const ID = sql.identifier('id')

/** The ids of the records holding at least one linked record that counts. */
const holdersOf = (
  dialect: TenantDialect,
  { relatedTable, counted, key }: LinkPresenceValue,
  render: RenderRule
): Readonly<SQL> => {
  validateColumnName(key)
  const column = sql.identifier(key)
  const rule = typeof counted === 'object' ? [render(counted.rule)] : []
  const where = sql.join(
    [sql`${column} IS NOT NULL`, sql`${sql.identifier('deleted_at')} IS NULL`, ...rule],
    sql` AND `
  )
  return sql`SELECT ${column} FROM ${tenantRelation(dialect, relatedTable)} WHERE ${where}`
}

/**
 * The WHERE condition of "has a linked record" or "has none"
 * (`linked-presence-filter-service.ts`): the row's `id` among the ids the
 * related table's key holds on a record that counts.
 *
 * Only a live record counts, and under a reader's rule only one that rule
 * admits: it is rendered by `render`, inside the subquery, where a bare column
 * can only name the related table. A condition that says nothing of its reader
 * counts no record. The ids compared are never null, which is what makes
 * `NOT IN` safe. `undefined` for any other leaf.
 */
export const linkPresenceFragment = (
  dialect: TenantDialect,
  { operator, value }: Leaf,
  render: RenderRule
): Readonly<SQL> | undefined => {
  if (operator !== LINK_PRESENCE_OPERATOR || !isLinkPresenceValue(value)) return undefined
  const asksNone = value.operator === 'isEmpty'
  if (value.counted === undefined || value.counted === 'no-row') {
    return asksNone ? sql`(1 = 1)` : sql`(1 = 0)`
  }
  const holders = holdersOf(dialect, value, render)
  return asksNone ? sql`(${ID} NOT IN (${holders}))` : sql`(${ID} IN (${holders}))`
}

/**
 * A leaf that carries a rule of the related table: "has a linked record", or a
 * linked record's name. The rule is compiled by `render`, the filter-tree
 * renderer, handed in so this module stays a leaf of it.
 */
export const ruledLinkFragment = (
  dialect: TenantDialect,
  leaf: Leaf & { readonly value: unknown },
  render: RenderRule
): Readonly<SQL> | undefined =>
  linkPresenceFragment(dialect, leaf, render) ?? ruledRelatedTextFragment(dialect, leaf, render)
