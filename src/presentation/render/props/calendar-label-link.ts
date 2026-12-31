/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { recordTitleFields } from '@/domain/models/app/tables/record-title-service'
import type { App } from '@/domain/models/app'
import type { Component } from '@/domain/models/app/pages/components'

type Tables = NonNullable<App['tables']>

/**
 * The calendar's binding, asking the records API for the label of a
 * relationship its `labelField` names (`labels: '<field>:<related field>'`):
 * the field's `displayField`, else the related table's record title column. A
 * chip then names the linked record, never its stored id. The label is read
 * under the reader's permissions, like any other, so a related table she may
 * not read leaves the chip on the id. Absent when `labelField` names no
 * relationship.
 */
export function calendarLabelDataSource(
  table: Tables[number],
  component: Component,
  tables: Tables
): Readonly<Record<string, unknown>> | undefined {
  const { labelField, dataSource } = component as {
    readonly labelField?: unknown
    readonly dataSource?: unknown
  }
  if (typeof labelField !== 'string' || typeof dataSource !== 'object' || dataSource === null) {
    return undefined
  }
  const field = table.fields.find((candidate) => candidate.name === labelField) as
    | {
        readonly type: string
        readonly relatedTable?: unknown
        readonly displayField?: unknown
      }
    | undefined
  if (field?.type !== 'relationship') return undefined
  const related = tables.find((candidate) => candidate.name === field.relatedTable)
  const shown =
    typeof field.displayField === 'string'
      ? field.displayField
      : recordTitleFields(related?.fields)[0]
  return shown === undefined ? undefined : { ...dataSource, labels: `${labelField}:${shown}` }
}
