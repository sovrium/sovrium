/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which field of a table each column of a file fills, from the columns' names
 * alone, for the person who imports the file.
 *
 * The rules are the ones every import into the app's own tables follows
 * (`placeFields`): the field's own name and labels in every language of the
 * app, then the words its `import.yaml` lists, whole, and several columns put
 * together where a word says so. What an earlier import decided is not
 * followed: a decision is about one source, and this file may be any. A column
 * nothing names goes, last, to a field still free that shares a word with it.
 *
 * A field she may not read is not there: a column named after it is answered
 * as any unknown column is. One she reads and no file may fill, or she may not
 * change, takes nothing, and its column is never guessed into another field.
 */

import { guessBySharedWords } from '@/domain/kernel/matching/shared-words'
import {
  declaresTranslatable,
  recordLanguageOrder,
} from '@/domain/models/app/tables/translatable-field-service'
import { appTablesOf, type AppField, type AppTable } from './match-app-service'
import { isChoiceField } from './match-choices-service'
import { placeFields } from './match-fields-service'
import { isNamed, matchKeyOf } from './match-name-service'
import { fillingsOf } from './match-records-service'
import type { CanonicalTable } from './canonical-base'
import type { ImportMatchFile } from './import-match-file'
import type { App } from '@/domain/models/app'

type Table = NonNullable<App['tables']>[number]
type Words = ImportMatchFile['words']

/** Where one column goes: the field it fills, and its place there among several. */
interface ColumnPlace {
  readonly field?: string
  readonly place?: number
}

/** Where each column goes, and the words that mean an option of the choice fields filled. */
export interface MatchedColumns {
  /** One per column asked about, in the same order; empty for a column that goes nowhere. */
  readonly columns: readonly ColumnPlace[]
  readonly options: readonly {
    readonly field: string
    readonly option: string
    readonly words: readonly string[]
  }[]
}

/** What the matching reads. */
export interface ColumnsToMatch {
  readonly app: Pick<App, 'languages'>
  readonly table: Table
  /** The names of the file's columns, in its order. */
  readonly columns: readonly string[]
  /** What the app's `import.yaml` says its fields and choices are called elsewhere. */
  readonly words: Words
  /** Whether the person importing may know of a field. */
  readonly isSeen: (field: string) => boolean
  /** Whether a column of her file may fill it. */
  readonly isFilled: (field: string) => boolean
}

/** A field, then one target per language of the app where it holds a value for each. */
const targetsOf = (app: Pick<App, 'languages'>, field: Table['fields'][number]) => {
  const codes = declaresTranslatable(field) ? recordLanguageOrder(app.languages) : []
  return [
    { entry: field as object, name: field.name, field: field.name },
    // The language is in the name alone: the label is the field's own.
    ...codes.map((code) => ({
      entry: { ...field, name: `${field.name}.${code}`, label: undefined },
      name: `${field.name}.${code}`,
      field: field.name,
    })),
  ]
}

/** The table as the matching reads it: the fields she may know of, with the names they answer to. */
const readTable = ({ app, table, words, isSeen }: ColumnsToMatch) => {
  const targets = table.fields
    .filter((field) => isSeen(field.name))
    .flatMap((field) => targetsOf(app, field))
  const [read] = appTablesOf(
    {
      languages: app.languages,
      tables: [{ name: table.name, fields: targets.map(({ entry }) => entry) }],
    },
    words
  )
  return { read, targets }
}

/** Every name the fields of the table answer to, own or listed. */
const namesIn = ({ fields }: AppTable): ReadonlySet<string> =>
  new Set(fields.flatMap((field) => [...field.own, ...field.words]))

/** Every part of the words that put several columns together. */
const partsIn = ({ fields }: AppTable): readonly string[] =>
  fields.flatMap((field) => field.joins.flat())

const spelling = (column: string): string => column.trim().toLowerCase()

/**
 * The columns the rules are asked about: those some field answers to, one per
 * name, the one spelled as the field is before another. The rest could go
 * nowhere, and a file may have a thousand.
 */
const namedColumns = (read: AppTable, columns: readonly string[]): readonly string[] => {
  const names = new Set([...namesIn(read), ...partsIn(read)])
  const spelled = new Set(read.fields.map((field) => field.name))
  const known = [...new Set(columns)].filter((column) => isNamed(names, column))
  const kept = new Set(
    [...Map.groupBy(known, matchKeyOf).values()].map(
      (same) => same.find((column) => spelled.has(spelling(column))) ?? same[0]
    )
  )
  return known.filter((column) => kept.has(column))
}

/** A file of these columns, as the rules read a table of any source. */
const sourceOf = (columns: readonly string[]): CanonicalTable => ({
  sourceId: 'file',
  name: 'file',
  views: [],
  records: [],
  fields: columns.map((name) => ({ sourceId: name, name, sourceType: 'text' })),
})

/** The columns each field takes, in the order they are put together. */
const placedColumns = (
  read: AppTable,
  columns: readonly string[]
): ReadonlyMap<AppField, readonly string[]> => {
  const spelled = new Map(
    columns.flatMap((column) => {
      const field = read.fields.find((one) => one.name === spelling(column))
      return field === undefined ? [] : [[field.name, column] as const]
    })
  )
  // A column spelled as the field is that field, whatever another one's label says.
  const decision = {
    ...{ from: 'file', source: 'file', into: read.name },
    fields: Object.fromEntries([...spelled].map(([field, column]) => [column, field])),
  }
  const placed = placeFields(
    'csv',
    {
      ...{ source: sourceOf(columns), name: read.name, target: read },
      ...{ outcome: 'filled', couldBe: [], decision },
    },
    new Map()
  )
  return new Map(
    fillingsOf(placed, (field) => matchKeyOf(field.name)).map(({ target, sources }) => [
      target,
      sources.map((source) => source.name),
    ])
  )
}

/** The parts, as they are compared, of a name the columns hold every part of. */
const wholePartsOf = (read: AppTable, columns: readonly string[]): ReadonlySet<string> => {
  const keys = new Set(columns.map(matchKeyOf))
  return new Set(
    read.fields.flatMap((field) =>
      field.joins.filter((parts) => parts.every((part) => keys.has(part))).flat()
    )
  )
}

/** The columns nothing names, each with the field still free that shares a word with it. */
const guessedColumns = (
  unnamed: readonly string[],
  free: readonly string[]
): ReadonlyMap<string, string> =>
  unnamed.reduce<ReadonlyMap<string, string>>((found, column) => {
    const taken = new Set(found.values())
    const field = guessBySharedWords(
      column,
      free.filter((name) => !taken.has(name))
    )
    return field === undefined ? found : new Map([...found, [column, field]])
  }, new Map())

/** The words of each choice of the fields filled; one that is a name of another choice is none. */
const optionWords = (
  fields: readonly AppField[],
  words: NonNullable<Words>[string] | undefined
): MatchedColumns['options'] =>
  fields.filter(isChoiceField).flatMap((field) =>
    Object.entries(words?.choices?.[field.name] ?? {}).flatMap(([option, listed]) => {
      const mine = listed.filter((word) => {
        const key = matchKeyOf(word)
        return (
          field.choiceWords.get(key) === option &&
          !field.choices.some((choice) => choice.value !== option && choice.own.has(key))
        )
      })
      const isOffered = field.choices.some((choice) => choice.value === option)
      return isOffered && mine.length > 0 ? [{ field: field.name, option, words: mine }] : []
    })
  )

/** Where each column goes, and the words of the choices those fields offer. */
export const matchColumns = (input: ColumnsToMatch): MatchedColumns => {
  const { table, words, isFilled } = input
  const { read, targets } = readTable(input)
  if (read === undefined) return { columns: input.columns.map(() => ({})), options: [] }
  // A second column of one name fills nothing: the first one does.
  const columns = [...new Set(input.columns)]
  const fillable = new Set(targets.filter(({ field }) => isFilled(field)).map(({ name }) => name))
  const placed = [...placedColumns(read, namedColumns(read, columns))].filter(([field]) =>
    fillable.has(field.name)
  )
  const named = new Map<string, ColumnPlace>(
    placed.flatMap(([{ name }, from]) =>
      from.map((column, place): readonly [string, ColumnPlace] => [
        column,
        from.length > 1 ? { field: name, place } : { field: name },
      ])
    )
  )
  const taken = new Set(placed.map(([field]) => field.name))
  const names = namesIn(read)
  const parts = wholePartsOf(read, columns)
  const guessed = guessedColumns(
    columns.filter((column) => !isNamed(names, column) && !parts.has(matchKeyOf(column))),
    // Never into one language of a field: only its whole name says which.
    table.fields.map(({ name }) => name).filter((name) => fillable.has(name) && !taken.has(name))
  )
  const filled = new Set([...taken, ...guessed.values()])
  return {
    columns: input.columns.map((column, index) => {
      if (input.columns.indexOf(column) !== index) return {}
      const field = guessed.get(column)
      return field === undefined ? (named.get(column) ?? {}) : { field }
    }),
    options: optionWords(
      read.fields.filter((field) => filled.has(field.name)),
      words?.[table.name]
    ),
  }
}
