/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the table mapper reports for each decided table: the parts kept through
 * a fallback (`unmapped`), the parts left to finish (`todo`), and one line per
 * field for the report's `tables` section.
 *
 * - A field whose type has no Sovrium equivalent is reported with the text it
 *   fell back to.
 * - A field renamed because its name is a column Sovrium writes itself, or
 *   because it was called `source_id`, is reported with its new name.
 * - A table or field name cut to fit the 63 characters a Sovrium name may
 *   have is reported with its full name.
 */

import { secondsOfClockText } from '@/domain/models/app/tables/record-write-values-validation'
import { SOURCE_ID_FIELD, UNMAPPED_FIELD_TYPE } from './field-type-mappings'
import { MAX_NAME_LENGTH } from './import-names-service'
import { renamedSystemColumn } from './system-column-names-service'
import { viewsUnmapped } from './table-views-mapper-service'
import type { CanonicalField, CanonicalTable } from './canonical-base'
import type { FieldDecision } from './field-decision-service'
import type { ImportReport } from './import-report'

/** The name a source field called `source_id` is renamed to. */
export const RENAMED_SOURCE_ID_FIELD = `source_${SOURCE_ID_FIELD}`

type TablesSection = NonNullable<ImportReport['tables']>
type Unmapped = ImportReport['unmapped'][number]
type Todo = ImportReport['todo'][number]

/** One field, decided. */
export interface Row {
  readonly field: CanonicalField
  readonly name: string
  /** The name before it was cut to fit, when it was. */
  readonly shortenedFrom?: string
  readonly decision: FieldDecision
}

/** One table, decided. */
export interface Decided {
  readonly table: CanonicalTable
  readonly name: string
  /** The name before it was cut to fit, when it was. */
  readonly shortenedFrom?: string
  readonly rows: readonly Row[]
}

const tooLong = (full: string): string =>
  `"${full}" is longer than the ${String(MAX_NAME_LENGTH)} characters a Sovrium name may have, so it was shortened; formulas that read it use the new name.`

const where = (table: CanonicalTable, row: Row) =>
  `${table.name}.${row.field.name} (${row.field.sourceType})`

/** What a date, a date and time and a time are called in a sentence. */
const CALENDAR_WORDS = {
  date: 'date',
  datetime: 'date and time',
  time: 'time of day',
} as const

/** The most characters of a file's own text a note quotes. */
const MAX_QUOTED_LENGTH = 64

/**
 * Text from the imported file as a note quotes it: cut to
 * {@link MAX_QUOTED_LENGTH} characters, every control character and line
 * separator written as its `\u` escape, so a cell can neither flood the
 * report nor drive the terminal it is printed in.
 */
const quotedFromFile = (text: string): string => {
  const characters = [...text]
  const cut =
    characters.length > MAX_QUOTED_LENGTH
      ? `${characters.slice(0, MAX_QUOTED_LENGTH).join('')}…`
      : text
  return cut.replace(
    /[\p{Cc}\u2028\u2029]/gu,
    (character) => `\\u${(character.codePointAt(0) ?? 0).toString(16).padStart(4, '0')}`
  )
}

/**
 * What the note tells the operator to do. A clock column made text by a value
 * a duration reads (`36:00`) may hold durations, which have no spelling of
 * their own below 24 hours: the note names the type that reads it.
 */
const remedyOf = (refused: {
  readonly kind: keyof typeof CALENDAR_WORDS
  readonly value: string
}): string => {
  const fix = `the value in the file and convert again to get a ${refused.kind} column.`
  return refused.kind === 'time' && secondsOfClockText(refused.value) !== undefined
    ? `If the column holds durations, give it the type duration, which reads 36:00 as 36 hours; otherwise fix ${fix}`
    : `Fix ${fix}`
}

/** The note on a column typed as text because of a value its field would refuse. */
const refusedValueNote = (one: Decided, row: Row): readonly Unmapped[] => {
  const refused = row.field.refusedValue
  if (refused === undefined) return []
  return [
    {
      domain: 'tables' as const,
      source: `${one.name}.${row.name}`,
      kind: 'field-type' as const,
      reason: `Imported as text, not as a ${refused.kind} field: "${quotedFromFile(refused.value)}" (${quotedFromFile(refused.record)}) is not a real ${CALENDAR_WORDS[refused.kind]}, and the field would refuse it. ${remedyOf(refused)}`,
      fallback: row.decision.type,
    },
  ]
}

export const unmappedOf = (one: Decided): readonly Unmapped[] => [
  ...one.rows.flatMap((row) => refusedValueNote(one, row)),
  ...one.rows
    .filter((row) => row.decision.outcome === 'unmapped')
    .map((row) => ({
      domain: 'tables' as const,
      source: where(one.table, row),
      kind: 'field-type' as const,
      reason: row.decision.reason ?? 'No equivalent field type.',
      fallback: UNMAPPED_FIELD_TYPE,
    })),
  ...one.rows
    .filter((row) => renamedSystemColumn(row.name, row.field.name) !== undefined)
    .map((row) => ({
      domain: 'tables' as const,
      source: where(one.table, row),
      kind: 'other' as const,
      reason: `"${renamedSystemColumn(row.name, row.field.name) ?? ''}" is a column Sovrium writes itself, so this field was renamed.`,
      fallback: row.name,
    })),
  ...one.rows
    .filter((row) => row.name === RENAMED_SOURCE_ID_FIELD)
    .map((row) => ({
      domain: 'tables' as const,
      source: where(one.table, row),
      kind: 'other' as const,
      reason: `"${SOURCE_ID_FIELD}" holds the source record id on every imported table, so this field was renamed.`,
      fallback: RENAMED_SOURCE_ID_FIELD,
    })),
  ...one.rows
    .filter((row) => row.shortenedFrom !== undefined)
    .map((row) => ({
      domain: 'tables' as const,
      source: where(one.table, row),
      kind: 'other' as const,
      reason: tooLong(row.shortenedFrom ?? ''),
      fallback: row.name,
    })),
  ...(one.shortenedFrom === undefined
    ? []
    : [
        {
          domain: 'tables' as const,
          source: one.table.name,
          kind: 'other' as const,
          reason: tooLong(one.shortenedFrom),
          fallback: one.name,
        },
      ]),
  ...viewsUnmapped(one.table),
]

export const todoOf = (one: Decided): readonly Todo[] =>
  one.rows.flatMap((row) =>
    row.decision.todo === undefined
      ? []
      : [
          {
            domain: 'tables' as const,
            target: `tables.${one.name}.fields.${row.name}`,
            original: row.decision.todo.original,
            reason: row.decision.todo.reason,
          },
        ]
  )

export const sectionFields = (one: Decided): TablesSection['fields'] => [
  ...one.rows.map((row) => ({
    table: one.name,
    field: row.name,
    sourceType: row.field.sourceType,
    type: row.decision.type,
    outcome: row.decision.outcome,
    ...(row.decision.reason === undefined ? {} : { reason: row.decision.reason }),
  })),
  {
    table: one.name,
    field: SOURCE_ID_FIELD,
    sourceType: 'record id',
    type: 'single-line-text',
    outcome: 'mapped' as const,
  },
]
