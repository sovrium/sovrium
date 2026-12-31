/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sheetSummariesOfRow } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-read-service'
import {
  SHEET_SUMMARIES_COLUMN,
  sheetFieldSetOf,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-service'
import type { App } from '@/domain/models/app'

type Row = Readonly<Record<string, unknown>>

const isRow = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The entries of `summaries` whose field `record` holds: a field its reader may not read stays gone. */
const heldBy = (record: Row, summaries: Row): Row =>
  Object.fromEntries(Object.entries(summaries).filter(([name]) => Object.hasOwn(record, name)))

/**
 * A record an automation receives or returns, each `sheet` field it holds as
 * its summary, never the document: the one shaper of the record trigger's
 * payload and of every record a step reads (`record` `read` and `list`, an AI
 * agent's record tools). A step's output is stored in the run's history and
 * flows on to e-mails, webhooks and AI providers, outside the field's read
 * rules; the cells of a sheet reach a run only through a step that reads one
 * range.
 *
 * `stored` is the row the record was shaped from (the record itself for a
 * trigger): the summary is read from it, recorded beside the document when
 * the row carries the summaries column, else computed from the document. The
 * summaries column itself never reaches the run. A field the record does not
 * hold (its reader may not read it) is not added.
 */
export const withRunSheetSummaries = (
  app: App,
  tableName: string,
  record: Row,
  stored: Row = record
): Row => {
  const keys = sheetFieldSetOf(app.tables, tableName)
  const { [SHEET_SUMMARIES_COLUMN]: _recorded, ...fields } = record
  if (keys.size === 0) return fields
  const summaries = sheetSummariesOfRow(stored, keys)
  const nested = fields['fields']
  return {
    ...fields,
    ...heldBy(fields, summaries),
    ...(isRow(nested) ? { fields: { ...nested, ...heldBy(nested, summaries) } } : {}),
  }
}
