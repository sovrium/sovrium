/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A grid's configuration as its reader receives it: the parts standing on a
 * field closed to her are left out, one by one, and the grid keeps the rest.
 *
 *  - a total (`summary`) on such a field goes; the rows and the other totals stay;
 *  - so does a column on one;
 *  - a relationship column naming its linked record by a field of the related
 *    table she may not read (`displayField`) names it as the relationship does.
 *
 * Applied where the grid is stamped for its reader, before the page plans its
 * first read: the address of that read is made of what is left, so the server
 * and the island ask the same question.
 */

import { mayReadRelatedField } from '@/domain/models/app/tables/related-field-read-service'
import { componentField, rewriteComponent } from '@/presentation/render/resolve/component-rewrite'
import type { App } from '@/domain/models/app'
import type { Component } from '@/domain/models/app/pages/components'
import type { Tables } from '@/domain/models/app/tables'
import type { RelatedReader } from '@/domain/models/app/tables/related-field-read-service'

type Table = Tables[number]

/** What is closed to the grid's reader, and who she is to the tables it links to. */
export interface GridReading {
  readonly app: App
  readonly table: Table
  readonly closed: ReadonlySet<string>
  readonly relatedReader: RelatedReader
}

type Entry = Readonly<Record<string, unknown>>

const isEntry = (value: unknown): value is Entry => typeof value === 'object' && value !== null

/** The entries of a list less those whose `field` is closed; the list itself when none is. */
function openEntries(entries: unknown, closed: ReadonlySet<string>): unknown {
  if (!Array.isArray(entries)) return entries
  const kept = entries.filter((entry) => !isEntry(entry) || !closed.has(String(entry['field'])))
  return kept.length === entries.length ? entries : kept
}

/** The table the relationship field `name` of `table` links to. */
const relatedTableOf = (table: Table, name: unknown): string | undefined => {
  const field = table.fields.find((candidate) => candidate.name === name)
  const { relatedTable } = (field ?? {}) as { readonly relatedTable?: unknown }
  return typeof relatedTable === 'string' ? relatedTable : undefined
}

/** A column naming its linked record by a field its reader may read, else as the relationship does. */
const withOpenDisplayField =
  ({ app, table, relatedReader }: GridReading) =>
  (column: unknown): unknown => {
    if (!isEntry(column) || typeof column['displayField'] !== 'string') return column
    const { displayField, ...rest } = column
    const related = relatedTableOf(table, column['field'])
    if (related === undefined) return column
    return mayReadRelatedField(app, relatedReader, related, String(displayField)) ? column : rest
  }

/** The columns as their reader receives them; the list itself when none changed. */
function openColumns(columns: unknown, reading: GridReading): unknown {
  const kept = openEntries(columns, reading.closed)
  if (!Array.isArray(kept)) return kept
  const named = kept.map(withOpenDisplayField(reading))
  return named.every((column, index) => column === kept[index]) ? kept : named
}

/** The grid less what stands on a field closed to its reader; the grid itself when nothing does. */
export function gridConfigForReader(grid: Component, reading: GridReading): Component {
  const summary = componentField(grid, 'summary')
  const columns = componentField(grid, 'columns')
  const openSummary = openEntries(summary, reading.closed)
  const named = openColumns(columns, reading)
  if (openSummary === summary && named === columns) return grid
  const isEmptied = Array.isArray(openSummary) && openSummary.length === 0
  return rewriteComponent(grid, {
    ...(openSummary !== summary && { summary: isEmptied ? undefined : openSummary }),
    ...(named !== columns && { columns: named }),
  })
}
