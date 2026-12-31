/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/** The longest gap, in days, a date dependency keeps between two records. */
export const MAX_DATE_DEPENDENCY_GAP_DAYS = 365

/** How a record follows its predecessors when their dates move. */
export const DATE_DEPENDENCY_MODES = ['push', 'keep-gap'] as const

const fieldName = (description: string) =>
  Schema.String.pipe(Schema.annotate({ description }), Schema.check(Schema.isMinLength(1)))

/**
 * Records that wait on other records of the same table: when a record's end
 * moves, the records that follow it move with it, keeping their duration.
 *
 * The moves are the table's rule, made with the app's authority as a formula
 * is, in the same transaction as the write that caused them. Which fields each
 * key may name is judged with the other table rules, since the answer depends
 * on the table's fields.
 *
 * @example
 * ```typescript
 * {
 *   name: 'tasks',
 *   fields: [...],
 *   dateDependencies: { start: 'starts_on', end: 'ends_on', predecessors: 'blocked_by', gap: 1 },
 * }
 * ```
 */
export const TableDateDependenciesSchema = Schema.Struct({
  start: fieldName('The field a record starts on: a date or datetime field of this table.'),
  end: fieldName(
    'The field a record ends on, of the same kind as start. When it moves, the records that follow move with it.'
  ),
  predecessors: fieldName(
    'A relationship from this table to itself naming the records that must end first.'
  ),
  mode: Schema.optional(
    Schema.Literals(DATE_DEPENDENCY_MODES).annotate({
      description:
        'push moves a record later only when it would now start before its predecessors end, and never earlier. keep-gap moves it by exactly as much as its latest predecessor moved, earlier or later.',
      defaultNote: 'push',
    })
  ),
  gap: Schema.optional(
    Schema.Int.pipe(
      Schema.annotate({
        description:
          'Days kept between a predecessor and the record that follows it. On date fields, a record may start the day after its predecessor ends plus this many days.',
        defaultNote: '0',
      }),
      Schema.check(
        Schema.isGreaterThanOrEqualTo(0),
        Schema.isLessThanOrEqualTo(MAX_DATE_DEPENDENCY_GAP_DAYS)
      )
    )
  ),
}).pipe(
  Schema.annotate({
    identifier: 'TableDateDependencies',
    title: 'Date Dependencies',
    description:
      "Moves the records that follow a record whose end moved, keeping each one's duration. The moves are made in the same write, on records any writer may not see.",
  })
)

/** @public */
export type TableDateDependencies = Schema.Schema.Type<typeof TableDateDependenciesSchema>
