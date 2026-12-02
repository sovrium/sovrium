/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Fragment } from 'react'
import { withDisplayLabels } from '@/domain/models/app/pages/substitute-record-vars'
import { formatCellValue } from '@/domain/models/app/tables/cell-value-format'
import { formatRecordText } from '@/domain/models/app/tables/record-text-service'
import {
  KANBAN_FOOTER_AVATAR_CLASSES,
  computeKanbanCardFooterChipClasses,
  computeKanbanFooterBadgeClasses,
} from '@/presentation/design/kanban-default-classes'
import { resolvePageTimezone } from '../runtime/page-timezone'
import { initialsOf } from './card-template'
import type { TableRecord } from '../runtime/types'
import type { KanbanFormat } from './use-kanban-format'
import type { KanbanCardFooterItem } from '@/domain/models/app/pages/components/component-types/data/kanban/schema'
import type { OptionChipPaint } from '@/presentation/design/option-chip-paint'
import type { ReactNode } from 'react'

/**
 * Render a single footer item per its format. Falls back to plain text when
 * format is unset or unrecognized.
 *
 * Every format now spends the shared chip recipe: 11px on the muted tone at the
 * canvas' 6px inner gap, down from the `text-sm` that made footer
 * metadata render at the same step as the card title above it. The `badge`
 * format routes to the shared badge recipe rather than keeping its bespoke
 * `rounded-full` pill — the same argument that retired the column count's pill,
 * applied to the last chip on this board.
 *
 * The `data-footer-format` attributes are untouched; specs select on them.
 */
/**
 * The text a PLAIN chip prints, per format — every format but `avatar` and
 * `badge`, which draw their own shapes.
 *
 * `relative-date` is signed and in the page's language — « dans 3 j » on a
 * French page — through the grid's own `relative-time` formatter, which rounds
 * to the nearest day where the English-only copy it replaced rounded down.
 * `currency` uses the column's own currency, precision and separators, and the
 * page language where the field declares no separator — exactly as the grid's
 * `format: currency` cell and its summary row print the same amount.
 */
function plainChipText(
  item: KanbanCardFooterItem,
  stored: unknown,
  label: unknown,
  format: KanbanFormat
): string {
  switch (item.format) {
    case 'relative-date':
      return formatCellValue(stored, 'relative-time', format.locale, { now: new Date() })
    case 'currency':
      return formatCellValue(stored, 'currency', format.locale, {
        currency: format.currencyOptionsFor(item.field),
        timeZone: resolvePageTimezone(),
        now: new Date(),
      })
    // The grid's own `short-date`: this year's date without its year.
    case 'short-date':
      return formatCellValue(stored, 'short-date', format.locale, {
        timeZone: resolvePageTimezone(),
        now: new Date(),
      })
    default:
      return String(label)
  }
}

/**
 * An item's text after its `label`, when it declares one — « Amount: €48,500.00 »,
 * with French's no-break space before the colon, as a grid summary label reads.
 * Inside the item's own text, so a screen reader reads the label with the value.
 */
const labelled = (item: KanbanCardFooterItem, text: string, locale: string): string =>
  item.label === undefined
    ? text
    : `${item.label}${locale.toLowerCase().startsWith('fr') ? '\u00A0: ' : ': '}${text}`

/** The names of a sheet field's sheets, read off its summary: a card shows those, never a cell. */
const sheetNamesOf = (value: unknown): readonly string[] => {
  const sheets = (value as { readonly sheets?: unknown } | null)?.sheets
  return Array.isArray(sheets)
    ? sheets.flatMap((sheet: { readonly name?: unknown } | null) =>
        typeof sheet?.name === 'string' ? [sheet.name] : []
      )
    : []
}

/** A `badge` footer chip, with its server-resolved paint and leading dot. */
function renderBadge(label: string, paint: OptionChipPaint | undefined): ReactNode {
  return (
    <span
      data-footer-format="badge"
      data-component-type="badge"
      className={computeKanbanFooterBadgeClasses()}
      style={paint?.style}
    >
      {paint?.dot && (
        <span
          data-badge-dot=""
          className={paint.dot.className}
          style={paint.dot.style}
        />
      )}
      {label}
    </span>
  )
}

/**
 * A `badge` footer item. An option value draws the grid's chip — its colour,
 * or the neutral outline, in the app's badge form, painted on the server
 * (`option-badge-paints.ts`) — and reads its option's label, as the server
 * translated it, never the stored value.
 */
function renderBadgeItem(
  item: KanbanCardFooterItem,
  stored: unknown,
  label: string,
  format: KanbanFormat
): ReactNode {
  const text = format.recordText?.[item.field]
  return renderBadge(
    labelled(
      item,
      text === undefined ? label : formatRecordText(stored, text, format.locale, new Date()),
      format.locale
    ),
    format.fieldMeta?.[item.field]?.paints?.[String(stored)]
  )
}

export function renderFooterItem(
  item: KanbanCardFooterItem,
  record: TableRecord,
  format: KanbanFormat
): ReactNode {
  const stored = record[item.field]
  if (stored === undefined || stored === null || stored === '') return undefined
  // A field the board's table declares a sheet reads as its sheets' names, one
  // badge each, never a cell value. Decided by the declared type the server
  // hands over (`recordText`), never by the value's shape: a JSON value that
  // looks like a sheet's summary is drawn as any JSON value is.
  if (format.recordText?.[item.field]?.format === 'sheet') {
    return sheetNamesOf(stored).map((name, index) => (
      <Fragment key={`sheet-${String(index)}`}>{renderBadge(name, undefined)}</Fragment>
    ))
  }
  // The chips that print a WORD are text sites, so a relationship reads as its
  // `displayField` label; the dates and the amount format the stored value.
  const label = String(withDisplayLabels(record)[item.field])

  if (item.format === 'avatar') {
    return (
      <span
        data-footer-format="avatar"
        className={computeKanbanCardFooterChipClasses()}
      >
        <span
          data-component-type="avatar"
          className={KANBAN_FOOTER_AVATAR_CLASSES}
          aria-hidden="true"
        >
          {initialsOf(label)}
        </span>
        <span>{labelled(item, label, format.locale)}</span>
      </span>
    )
  }
  if (item.format === 'badge') return renderBadgeItem(item, stored, label, format)
  return (
    <span
      data-footer-format={item.format ?? 'text'}
      className={computeKanbanCardFooterChipClasses()}
    >
      {labelled(item, plainChipText(item, stored, label, format), format.locale)}
    </span>
  )
}
