/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readableFieldsForComponent } from '@/presentation/render/props/caller-table-inputs'
import { recordTextFieldsOf } from '@/presentation/render/props/record-value-format'
import { synthesizedComponent } from '@/presentation/render/resolve/component-rewrite'
import type { CallerTableView } from '@/application/ports/services/page-renderer'
import type { Languages } from '@/domain/models/app/languages'
import type { Tables } from '@/domain/models/app/tables'
import type { RecordTextFields } from '@/domain/models/app/tables/record-text-service'

/**
 * `fields` narrowed to the fields the reader `callerTable` answers may read
 * (through the component's view when it reads one), `undefined` when none is
 * left. Without a stamp every field is kept: a render outside the page route
 * funnel, or an app without `auth`, whose read gate already answered her.
 */
const readableRecordText = (
  fields: RecordTextFields | undefined,
  table: Tables[number] | undefined,
  component: Readonly<Record<string, unknown>>,
  callerTable: CallerTableView | undefined
): RecordTextFields | undefined => {
  if (fields === undefined || callerTable === undefined || table === undefined) return fields
  if (callerTable.refused === true) return undefined
  const readable = new Set(
    readableFieldsForComponent(table, synthesizedComponent(component), callerTable)
  )
  const kept = Object.entries(fields).filter(([name]) => readable.has(name))
  return kept.length === 0 ? undefined : Object.fromEntries(kept)
}

/**
 * An island's props carrying {@link recordTextFieldsOf} for the table its
 * `dataSource` names, under `recordText` — unchanged when that table formats
 * nothing, so a board over plain text fields ships exactly what it shipped.
 * With the table as its reader may see it (`callerTable`, the page's stamp),
 * only the fields she may read are carried, and nothing over a table that
 * refuses her: an option label is the table's content, not the author's.
 */
export const withRecordTextProp = (
  props: Readonly<Record<string, unknown>>,
  context: {
    readonly tables: Tables | undefined
    readonly languages: Languages | undefined
    readonly locale: string | undefined
    readonly callerTable?: CallerTableView | undefined
  }
): Readonly<Record<string, unknown>> => {
  const table = (props['dataSource'] as { readonly table?: unknown } | undefined)?.table
  const tableName = typeof table === 'string' ? table : undefined
  const recordText = readableRecordText(
    recordTextFieldsOf(context.tables, tableName, {
      locale: context.locale ?? 'en-US',
      languages: context.languages,
    }),
    context.tables?.find((candidate) => candidate.name === tableName),
    props,
    context.callerTable
  )
  return recordText === undefined ? props : { ...props, recordText }
}
