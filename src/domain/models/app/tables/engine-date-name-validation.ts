/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  ENGINE_DATE_TYPE_BY_NAME,
  isEngineDateField,
  isMisdeclaredEngineDate,
} from './engine-date-name-service'

/** The release from which a field named after an engine date with another type is refused. */
const REFUSED_FROM = '0.52.0'

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const recordsOf = (list: unknown): ReadonlyArray<Readonly<Record<string, unknown>>> =>
  Array.isArray(list) ? list.filter(isRecord) : []

/** One field of a raw config table: the table's name, the field's name and type. */
interface RawField {
  readonly table: string
  readonly name: string
  readonly type: string
}

const rawFieldsOf = (config: unknown): readonly RawField[] =>
  recordsOf(isRecord(config) ? config['tables'] : undefined).flatMap((table) => {
    const tableName = table['name']
    if (typeof tableName !== 'string') return []
    return recordsOf(table['fields']).flatMap((field) => {
      const { name, type } = field
      return typeof name === 'string' && typeof type === 'string'
        ? [{ table: tableName, name, type }]
        : []
    })
  })

/**
 * One warning per field named `created_at`, `updated_at` or `deleted_at` whose
 * type is not the engine type of that name (refused from 0.52.0). Such a field
 * is the date the engine keeps for every record: the engine fills it and
 * refuses a value sent for it. Read on the RAW config, before it is decoded,
 * like the other deprecation warnings `sovrium validate`, `start` and `build`
 * print.
 */
export const collectEngineDateNameWarnings = (
  config: unknown
): ReadonlyArray<{ readonly message: string }> =>
  rawFieldsOf(config)
    .filter(isMisdeclaredEngineDate)
    .map((field) => ({
      message:
        `Table '${field.table}' field "${field.name}" is a ${field.type}, but ${field.name} is ` +
        `the date Sovrium keeps for every record: it fills it and refuses a value sent for it. ` +
        `Declare it as type: ${ENGINE_DATE_TYPE_BY_NAME.get(field.name)}, or give your own ` +
        `date another name; it is refused from ${REFUSED_FROM}.`,
    }))

/** The column `field` names, when it is a string. */
const columnOf = (value: unknown): readonly string[] => (typeof value === 'string' ? [value] : [])

/** The columns a form question writes: a table field's column, an appointment's start and end. */
const questionColumnsOf = (question: Readonly<Record<string, unknown>>): readonly string[] => {
  if (question['kind'] === 'table-field') return columnOf(question['column'])
  if (question['kind'] !== 'appointment') return []
  const bind = isRecord(question['bind']) ? question['bind'] : {}
  return [...columnOf(bind['start']), ...columnOf(bind['end'])]
}

/** One place of the config that writes a date: where it is, the table and the column. */
interface DateWriter {
  readonly place: string
  readonly table: string
  readonly column: string
}

const formWritersOf = (config: Readonly<Record<string, unknown>>): readonly DateWriter[] =>
  recordsOf(config['forms']).flatMap((form) => {
    const submitTo = isRecord(form['submitTo']) ? form['submitTo'] : {}
    const { name } = form
    const { table } = submitTo
    if (typeof name !== 'string' || typeof table !== 'string') return []
    return recordsOf(form['fields'])
      .flatMap(questionColumnsOf)
      .map((column) => ({ place: `The form '${name}' writes`, table, column }))
  })

const dependencyWritersOf = (config: Readonly<Record<string, unknown>>): readonly DateWriter[] =>
  recordsOf(config['tables']).flatMap((table) => {
    const { name, dateDependencies } = table
    if (typeof name !== 'string' || !isRecord(dateDependencies)) return []
    return [...columnOf(dateDependencies['start']), ...columnOf(dateDependencies['end'])].map(
      (column) => ({ place: `The date dependencies of table '${name}' write`, table: name, column })
    )
  })

/**
 * One warning per form question, appointment start or end, or `dateDependencies`
 * start or end that writes one of the record's own dates (a field of type
 * `created-at`, `updated-at` or `deleted-at`, or a field named after one): the
 * engine keeps that date, so the value is never written, and the binding is
 * refused from 0.52.0. Read on the RAW config, like the warning above.
 */
export const collectEngineDateWriterWarnings = (
  config: unknown
): ReadonlyArray<{ readonly message: string }> => {
  if (!isRecord(config)) return []
  const fields = rawFieldsOf(config)
  const isEngineDate = (writer: DateWriter): boolean =>
    fields.some(
      (field) =>
        field.table === writer.table && field.name === writer.column && isEngineDateField(field)
    )
  return [...formWritersOf(config), ...dependencyWritersOf(config)]
    .filter(isEngineDate)
    .map((writer) => ({
      message:
        `${writer.place} "${writer.column}" of table '${writer.table}', a date Sovrium ` +
        `keeps for every record: the value is never written. Write a date field of your own; ` +
        `it is refused from ${REFUSED_FROM}.`,
    }))
}
