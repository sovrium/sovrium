/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { fieldLabel, linkedFieldLabels } from './field-reading'
import type { FieldMetaMap } from '../../hooks/use-inline-editing'
import type { ImportTranslate } from './import-words'
import type { ImportNote, ImportNoteReason } from '@/domain/models/api/tables/record-import'

/** Each reason a row is reported for, as the report says it: its key, and its English. */
const REASONS: Readonly<
  Record<Exclude<ImportNoteReason, 'rule'>, readonly [key: string, english: string]>
> = {
  several: [
    'csvImport.noteSeveral',
    '{field}: {count} records are named “{value}”, so the row is linked to none',
  ],
  'not-allowed': [
    'csvImport.noteNotAllowed',
    '{field}: no record is named “{value}”, and you cannot add one',
  ],
  'missing-field': [
    'csvImport.noteMissingField',
    '{field}: “{value}” was not added, because a new record also needs {missing}',
  ],
  'not-tied': ['csvImport.noteNotTied', '{field}: “{value}” could not be linked to a record'],
  differs: [
    'csvImport.noteDiffers',
    '{field}: the app holds another value, so “{value}” was not imported',
  ],
  'not-changed': [
    'csvImport.noteNotChanged',
    '{field}: you cannot change this record, so “{value}” was not imported',
  ],
  'several-records': [
    'csvImport.noteSeveralRecords',
    '{field}: {count} records hold “{value}”, so the row was left out',
  ],
  'several-rows': [
    'csvImport.noteSeveralRows',
    '{field}: {count} rows of the file hold “{value}”, so the row was left out',
  ],
  invalid: ['csvImport.noteInvalid', '{field}: “{value}” is not a valid value'],
  unclear: ['csvImport.noteUnclear', '{field}: “{value}” can be read in two ways'],
  taken: [
    'csvImport.noteClash',
    'One of its values must be unique, and another record already has it',
  ],
}

/** The reasons of a row that is not imported (`IMPORT_REFUSAL_REASONS`, which the test holds them to). */
const REFUSALS: ReadonlySet<ImportNoteReason> = new Set(['invalid', 'unclear', 'taken', 'rule'])

/** Whether a note says that its row is not imported at all. */
export const refusesRow = ({ reason }: ImportNote): boolean => REFUSALS.has(reason)

/** The reasons one row is told with, each once. */
export const joinedReasons = (reasons: readonly string[]): string =>
  [...new Set(reasons)].join('; ')

/** The rows a check refuses, each once, with every reason it gives. */
export const refusedRowsOf = (
  notes: readonly ImportNote[],
  words: (note: ImportNote) => string
): readonly { readonly row: number; readonly reason: string }[] =>
  [...Map.groupBy(notes.filter(refusesRow), ({ row }) => row)].map(([row, same]) => ({
    row,
    reason: joinedReasons(same.map(words)),
  }))

/**
 * One line of the report, in the page's language; a rule of the app says its
 * own. A row refused while it is sent is told in the same words.
 */
export const noteWords = (
  { reason, field, value, count, missing, message = '' }: Omit<ImportNote, 'row'>,
  t: ImportTranslate,
  fieldMeta: FieldMetaMap | undefined
): string => {
  if (reason === 'rule') return message
  const [key, english] = REASONS[reason]
  return t(key, english, {
    field: field === undefined ? '' : fieldLabel(field, fieldMeta),
    value: value ?? '',
    count: count ?? 0,
    missing: linkedFieldLabels(field, missing ?? [], fieldMeta),
  })
}
