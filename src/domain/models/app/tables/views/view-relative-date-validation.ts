/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  describeUnknownRelativeDate,
  unknownRelativeDateTokens,
} from '@/domain/models/app/pages/components/relative-date-filter'

/** One view filter value that claims to be a relative date and is not one. */
export interface ViewRelativeDateWarning {
  readonly message: string
}

/** The conditions a view reads by: its `filters`, and the `when` of each colour rule. */
const conditionsOf = (view: Readonly<Record<string, unknown>>): readonly unknown[] => [
  view['filters'],
  ...(Array.isArray(view['colors'])
    ? view['colors'].flatMap((entry: unknown) => (isRecord(entry) ? [entry['when']] : []))
    : []),
]

/** How a view is named in a warning: its id, which is how it is addressed. */
const viewNameOf = (view: Readonly<Record<string, unknown>>): string =>
  String(view['id'] ?? view['name'] ?? '')

/** The field types whose `filters` narrow the related records they read. */
const COMPUTED_FIELD_TYPES: ReadonlySet<unknown> = new Set(['count', 'rollup', 'lookup'])

/** The warnings of one table's views. */
const viewWarnings = (
  table: Readonly<Record<string, unknown>>
): readonly ViewRelativeDateWarning[] => {
  if (!Array.isArray(table['views'])) return []
  const tableName = String(table['name'] ?? '')
  return table['views'].flatMap((view: unknown) => {
    if (!isRecord(view)) return []
    const tokens = [...new Set(conditionsOf(view).flatMap(unknownRelativeDateTokens))]
    return tokens.map((token) => ({
      message: `Table '${tableName}', view '${viewNameOf(view)}': ${describeUnknownRelativeDate(token)} It matches no record, and will be refused from the next release.`,
    }))
  })
}

/**
 * The warnings of one table's count, rollup and lookup fields: a value in
 * their `filters` outside the grammar matches no related record.
 */
const computedFieldWarnings = (
  table: Readonly<Record<string, unknown>>
): readonly ViewRelativeDateWarning[] => {
  if (!Array.isArray(table['fields'])) return []
  const tableName = String(table['name'] ?? '')
  return table['fields'].flatMap((field: unknown) => {
    if (!isRecord(field) || !COMPUTED_FIELD_TYPES.has(field['type'])) return []
    return [...new Set(unknownRelativeDateTokens(field['filters']))].map((token) => ({
      message: `Table '${tableName}', field '${String(field['name'] ?? '')}': ${describeUnknownRelativeDate(token)} It matches no related record, and will be refused from the next release.`,
    }))
  })
}

/**
 * Every value in a view's `filters`, a colour rule's condition, or the
 * `filters` of a count, rollup or lookup field, that starts like a relative
 * date (`$today`, `$now`, `$startOf`) and is not a token of the grammar, such
 * as `$today+1m` (months are anchors, never offsets).
 *
 * Such a value validated before, so it is warned about rather than refused,
 * for one release, by `sovrium validate`, `start` and `build`. The condition
 * holding it matches no record. A page filter already refuses the same value.
 */
export const collectViewRelativeDateWarnings = (
  config: unknown
): readonly ViewRelativeDateWarning[] => {
  if (!isRecord(config) || !Array.isArray(config['tables'])) return []
  return config['tables'].flatMap((table: unknown) =>
    isRecord(table) ? [...viewWarnings(table), ...computedFieldWarnings(table)] : []
  )
}
