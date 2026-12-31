/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { TableRecord } from '../runtime/types'

export interface KanbanColumnData {
  readonly value: string
  readonly records: readonly TableRecord[]
  /**
   * Hex accent color for the column header, resolved from a colored `status`
   * groupBy option (`{ value, color }`). Absent for plain-string options.
   */
  readonly color?: string
  /** The option's label in the page language, when it reads differently from `value`. */
  readonly label?: string
  /**
   * How many records of this column the reader may read, counted by the server
   * over the whole board. Absent when the answer carries no counts (a system
   * source, a read model, a view): the column then holds the whole answer.
   */
  readonly count?: number
}

/** What a column header reads beside its value, both keyed by the stored value. */
export interface KanbanHeaderPaint {
  readonly colors?: Readonly<Record<string, string>>
  readonly labels?: Readonly<Record<string, string>>
  /** The server's counts: each column carries its `count`, and a counted value draws its column. */
  readonly counted?: CountedValues
}

/** The bucket a card with no group value falls in — its `data-column`, never its words. */
const UNCATEGORIZED = 'Uncategorized'

/** The column (or lane) a value falls in: its text, or the unstaged bucket when empty. */
export const groupValueOf = (raw: unknown): string =>
  raw === null || raw === undefined || raw === '' ? UNCATEGORIZED : String(raw)

/** The server's counts for one axis: the values it found, and each one's count. */
export interface CountedValues {
  readonly values: readonly string[]
  readonly countOf: (value: string) => number
  /** Over a relationship or a user field: each value's title, as the server labelled it. */
  readonly labels?: Readonly<Record<string, string>>
}

/**
 * A header paint's labels with the unstaged bucket's words in the page
 * language (`kanban.uncategorized`) — present only where they differ from the
 * English value, which the header prints by default. A declared option's own
 * label still wins.
 */
export function withUncategorizedLabel(
  labels: Readonly<Record<string, string>> | undefined,
  strings: Readonly<Record<string, string>> | undefined
): Readonly<Record<string, string>> | undefined {
  const word = strings?.['kanban.uncategorized']
  return word === undefined ? labels : { [UNCATEGORIZED]: word, ...labels }
}

/**
 * Groups records into columns by the configured field.
 *
 * Column ordering rules:
 *   1. When `columnOptions` is provided (e.g. select/status field options),
 *      render one column per option in the schema-defined order. This keeps
 *      empty columns visible so the empty-column message can render.
 *   2. Otherwise, infer columns from distinct values present in the data,
 *      preserving first-seen order.
 *
 * Records whose grouping field is null/undefined/empty are bucketed under
 * 'Uncategorized' so they stay visible on the board.
 *
 * With `paint.colors` (a colored `status` groupBy), each column carries its
 * option `color` so the header can render an accent swatch; with
 * `paint.labels`, its option `label`, which the header prints instead of the value.
 *
 * With `paint.counted`, the server's counts: each column carries its `count`,
 * and a value the server counted that no held card carries still draws its column.
 */
export function groupRecords(
  records: readonly TableRecord[],
  field: string,
  columnOptions: readonly string[] | undefined,
  paint?: KanbanHeaderPaint
): readonly KanbanColumnData[] {
  const counted = paint?.counted
  // The header's accent and label: both keyed by the stored value, never by the label;
  // its count, when the server counted the board.
  const decorate = (value: string) => ({
    ...(paint?.colors?.[value] ? { color: paint.colors[value] } : {}),
    ...(paint?.labels?.[value] ? { label: paint.labels[value] } : {}),
    ...(counted ? { count: counted.countOf(value) } : {}),
  })

  // Build a value -> records map preserving insertion order, then the values
  // the server counted that no held card carries, each an empty column.
  const held = records.reduce<ReadonlyMap<string, readonly TableRecord[]>>((acc, record) => {
    const value = groupValueOf(record[field])
    const existing = acc.get(value) ?? []
    return new Map([...acc, [value, [...existing, record]]])
  }, new Map())
  const buckets = new Map([
    ...held,
    ...(counted?.values ?? [])
      .filter((value) => !held.has(value))
      .map((value) => [value, [] as readonly TableRecord[]] as const),
  ])

  if (columnOptions && columnOptions.length > 0) {
    // Schema-driven columns: one per option, ordered by option list.
    // Any value present in the data but not declared in the options list is
    // appended at the end so records aren't silently dropped.
    const declared = columnOptions.map((value) => ({
      value,
      records: buckets.get(value) ?? [],
      ...decorate(value),
    }))
    const undeclared = Array.from(buckets.entries())
      .filter(([value]) => !columnOptions.includes(value))
      .map(([value, columnRecords]) => ({ value, records: columnRecords, ...decorate(value) }))
    return [...declared, ...undeclared]
  }

  return Array.from(buckets.entries()).map(([value, columnRecords]) => ({
    value,
    records: columnRecords,
    ...decorate(value),
  }))
}
