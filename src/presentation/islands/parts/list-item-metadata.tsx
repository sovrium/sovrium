/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The trailing metadata of a list row (`itemTemplate.metadata`), drawn by
 * `list-item-rows.tsx` for the data-bound list and the search list alike.
 */

import { withRecordText } from '@/domain/models/app/pages/substitute-record-vars'
import { formatCellValue } from '@/domain/models/app/tables/cell-value-format'
import { isColumnFormat } from '@/domain/models/app/tables/column-format-validation'
import { resolvePageLocale } from '../runtime/page-locale'
import { resolvePageTimezone } from '../runtime/page-timezone'
import { formatWeekdayDate } from './weekday-dates'
import type { ItemTemplate, ListRowInputs } from './list-item-rows'
import type { CurrencyDisplayOptions } from '@/domain/kernel/format/currency-format'
import type React from 'react'

/**
 * One metadata value, written in the format its entry declares when that is a
 * value format (`currency`, `relative-date`, `short-date`…), in the page's
 * language — the same formatter a data-table cell uses, so a list row and a
 * grid row print one value one way. Any other word (`badge`, `text`), or none,
 * prints the value as it reads with no format (`plain`).
 */
function formatMetadataValue(
  value: unknown,
  format: string | undefined,
  currency: CurrencyDisplayOptions | undefined,
  plain: unknown
): string {
  return isColumnFormat(format)
    ? formatCellValue(value, format, resolvePageLocale(), {
        timeZone: resolvePageTimezone(),
        currency,
        now: new Date(),
      })
    : // An empty value (an unlinked lookup reads NULL) prints nothing, never `null`.
      String(plain ?? '')
}

/**
 * A value with no format: an option field's as its option's label in the page
 * language, the text the title slot prints; any other field's as stored. The
 * two option plans are `option` and `options`, and no column format starts so.
 */
const plainValueOf = (
  field: string,
  record: Record<string, unknown>,
  inputs: ListRowInputs | undefined
): unknown =>
  (inputs?.recordText?.[field]?.format.startsWith('option') ? withRecordText(record) : record)[
    field
  ]

/**
 * The trailing metadata group.
 *
 * Wrapped in a row of its own so the values sit on a 6px gap rather than
 * inheriting the item's 10px — they are one group (`4 items · 2 days ago`), not
 * peers of the title and the badge. The wrapper is omitted entirely when no
 * declared field resolved, so an item without metadata pays no gap for an empty
 * box.
 *
 * The declared index is preserved through the filter so React keys stay stable
 * when a nullable column drops out of one record and not another.
 */
export function renderItemMetadata(
  metadata: ItemTemplate['metadata'],
  record: Record<string, unknown>,
  inputs: ListRowInputs | undefined,
  { key, className }: { readonly key: string; readonly className: string }
): React.ReactNode {
  const entries = (metadata ?? [])
    .map((meta, index) => ({ meta, index }))
    .filter(({ meta }) => record[meta.field] !== undefined)
  if (entries.length === 0) return undefined
  return (
    <div className={className}>
      {entries.map(({ meta, index }) => (
        <span
          key={`${key}-meta-${index}`}
          data-list-meta={meta.field}
          className={meta.className}
        >
          {formatWeekdayDate(meta.field, record[meta.field], inputs?.weekdays) ??
            formatMetadataValue(
              record[meta.field],
              meta.format,
              inputs?.currencies?.[meta.field],
              plainValueOf(meta.field, record, inputs)
            )}
        </span>
      ))}
    </div>
  )
}
