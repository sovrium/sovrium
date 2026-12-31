/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isReviewColumn } from './read-import-rows'
import type { FieldMetaMap } from '../../hooks/use-inline-editing'
import type { ColumnMapping } from './types'
import type { ImportColumnsResponse } from '@/domain/models/api/tables/record-import'

/** Ask which field each column of the file is; nothing when the server does not say. */
export async function askColumns(
  tableName: string,
  columns: readonly string[],
  signal: AbortSignal
): Promise<ImportColumnsResponse | undefined> {
  try {
    const response = await fetch(
      `/api/tables/${encodeURIComponent(tableName)}/records/import/columns`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ columns }),
        signal,
      }
    )
    return response.ok ? ((await response.json()) as ImportColumnsResponse) : undefined
  } catch {
    return undefined
  }
}

/**
 * Where each column starts: in the field the server says it is, when the dialog
 * offers that field, else in none. So does every column without an answer, and
 * the reasons of a report imported again.
 */
export const startingMappings = (
  headers: readonly string[],
  answer: ImportColumnsResponse | undefined,
  tableFields: readonly string[],
  reviewColumn: string
): readonly ColumnMapping[] =>
  headers.map((csvColumn, i) => {
    const { field = '', place } = answer?.columns[i] ?? {}
    return tableFields.includes(field) && !isReviewColumn(csvColumn, reviewColumn)
      ? { csvColumn, tableField: field, place }
      : { csvColumn, tableField: undefined }
  })

/** The fields with, beside the labels of their options, the words the app says mean them. */
export const withOptionWords = (
  fieldMeta: FieldMetaMap | undefined,
  options: ImportColumnsResponse['options']
): FieldMetaMap | undefined =>
  options.reduce((metas, { field, option, words }) => {
    const meta = metas?.[field]
    const labels = meta?.optionLabels
    return meta === undefined
      ? metas
      : {
          ...metas,
          [field]: {
            ...meta,
            optionLabels: { ...labels, [option]: [...(labels?.[option] ?? []), ...words] },
          },
        }
  }, fieldMeta)
