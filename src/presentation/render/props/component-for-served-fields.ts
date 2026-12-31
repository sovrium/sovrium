/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A component as a reader served some fields of its table, and no other,
 * receives it: built from those fields alone.
 *
 * Two reductions, applied where the reader's answer is stamped on the component
 * (`caller-table-stamp.ts`) and where it is drawn (`component-renderer.tsx`):
 *
 *  - its CONFIGURATION loses every part naming a field outside `served`, and
 *    every part shown or run under a condition on one. A type with a dimension
 *    it is not drawn without answers first (`recordViewForServed`); then one
 *    walk, the same for every type, takes out what names such a field
 *    (`island-props-for-reader.ts`). A type nothing here knows names nothing;
 *  - what is DERIVED for it (types, choices, colours, zones, currencies) comes
 *    from its table's declaration reduced to `served` ({@link servedTables}).
 *
 * The input is the set of served fields, never what serves them. A sentence, a
 * title or a label the author wrote is text, kept whatever it spells. A
 * component nested with a binding of its own is reduced by its own answer.
 */

import { maskViewDefinition } from '@/domain/models/app/tables/views/view-read-service'
import {
  componentFields,
  synthesizedComponent,
} from '@/presentation/render/resolve/component-rewrite'
import { callerTableOf } from './caller-table-inputs'
import { islandPropsForReader } from './island-props-for-reader'
import {
  bagOf,
  EMPTY_SCOPE,
  viewedScope,
  type Bag,
  type ReaderFieldModel,
} from './island-props-reader-scope'
import { recordViewForServed, type RecordViewForReader } from './record-view-for-reader'
import { tableScopeOf } from './table-field-scope'
import type { Component } from '@/domain/models/app/pages/components'
import type { Tables } from '@/domain/models/app/tables'

type Table = Tables[number]

/** What the walk judges the component's configuration by: `table` alone hides anything. */
const modelOf = (
  table: Table,
  served: readonly string[],
  keepsQuestions: boolean
): ReaderFieldModel => ({
  byTable: new Map([[table.name, viewedScope(tableScopeOf(table, served))]]),
  everywhere: EMPTY_SCOPE,
  tableFields: new Map([[table.name, new Set(table.fields.map(({ name }) => name))]]),
  leavesBound: true,
  keepsQuestions,
})

/**
 * The binding asking its records for the served fields alone: `readFields`, one
 * comma-joined text, is set from the configuration as written
 * (`page-drawn-fields.ts`).
 */
function withServedRead(component: Bag, table: Table, served: readonly string[]): Bag {
  const dataSource = bagOf(component['dataSource'])
  const asked = dataSource?.['readFields']
  if (typeof asked !== 'string') return component
  const declared = new Set<string>(table.fields.map(({ name }) => name))
  const kept = asked.split(',').filter((name) => !declared.has(name) || served.includes(name))
  const { readFields: _asked, ...binding } = dataSource ?? {}
  return {
    ...component,
    dataSource: kept.length === 0 ? binding : { ...binding, readFields: kept.join(',') },
  }
}

/**
 * `component`, bound to `table`, for a reader served the fields `served` of it;
 * `'withheld'` when it is not drawn without a field outside them. Only a field
 * the table declares is judged: `table` is its whole declaration, since a name
 * a reduced one does not hold reads as no field at all. `keepsQuestions` where
 * its steps send every value their author wrote.
 */
export function componentForServedFields(
  component: Component,
  table: Table,
  served: readonly string[],
  { keepsQuestions }: { readonly keepsQuestions: boolean } = { keepsQuestions: false }
): RecordViewForReader {
  const own = recordViewForServed(component, table, served)
  if (own === 'withheld') return 'withheld'
  const reading = withServedRead(componentFields(own), table, served)
  return synthesizedComponent(
    islandPropsForReader(reading, modelOf(table, served, keepsQuestions), (html) => html) as object
  )
}

/** `tables` with `tableName` declaring only the fields `served`, its views only what they say of them. */
export const servedTables = (
  tables: Tables,
  tableName: string,
  served: readonly string[]
): Tables => {
  const isServed = (name: string): boolean => served.includes(name)
  return tables.map((table) =>
    table.name === tableName
      ? {
          ...table,
          fields: table.fields.filter(({ name }) => isServed(name)),
          ...(table.views && {
            views: table.views.map((view) => maskViewDefinition(view, isServed)),
          }),
        }
      : table
  ) as Tables
}

/**
 * The tables a component's inputs are derived from: where its reader is served
 * some fields of its table through a view, and no other (`viewFields`), that
 * table reduced to them; every other component keeps `tables` as it is. The
 * components nested in it are drawn from the whole declaration, each by its own
 * answer.
 */
export function tablesDrawnFrom(
  component: Component,
  tables: Tables | undefined
): Tables | undefined {
  const served = callerTableOf(component)?.viewFields
  const table = bagOf(componentFields(component)['dataSource'])?.['table']
  if (tables === undefined || served === undefined || typeof table !== 'string') return tables
  return servedTables(tables, table, served)
}
