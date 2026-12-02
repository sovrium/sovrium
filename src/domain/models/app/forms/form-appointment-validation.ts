/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Refuse an appointment question a form cannot book through, naming the form
 * and the question, when the config is read (`sovrium validate`, `start` and a
 * reload alike). The decode already holds each key's own bounds; what is
 * checked here reads the form and its table together:
 *
 *  - the form writes into a table, whose fields `bind` names with the right types;
 *  - that table declares a unique constraint over the start and the seat, which
 *    is what lets exactly one visitor have the last place;
 *  - `email` names a required email question of the same form;
 *  - an `interval` never lets two slots overlap, and some stretch offers a slot;
 *  - the keys a question takes elsewhere but a booking cannot (`placeholder`,
 *    `readOnly`, `hidden`, `defaultValue`, `required: false`), a mapping onto
 *    the answer, and a second appointment question in one form.
 */

import { appointmentDurationMinutes } from './fields/appointment'

interface AppointmentFieldShape {
  readonly kind: string
  readonly name?: string
  readonly column?: string
  readonly inputType?: string
  readonly required?: boolean
  readonly placeholder?: unknown
  readonly readOnly?: unknown
  readonly hidden?: unknown
  readonly defaultValue?: unknown
  readonly bind?: {
    readonly start: string
    readonly end: string
    readonly seat: string
    readonly status: string
    readonly timezone?: string
  }
  readonly email?: string
  readonly duration?: string
  readonly interval?: string
  readonly bufferBefore?: string
  readonly bufferAfter?: string
  readonly weeklyHours?: Readonly<Record<string, ReadonlyArray<unknown> | undefined>>
  readonly dateOverrides?: ReadonlyArray<{ readonly hours: ReadonlyArray<unknown> }>
}

interface AppointmentFormShape {
  readonly name: string
  readonly submitTo: {
    readonly table?: string
    readonly mapping?: Readonly<Record<string, string>>
  }
  readonly fields?: ReadonlyArray<AppointmentFieldShape>
  readonly editAfterSubmit?: unknown
}

interface AppointmentTableShape {
  readonly name: string
  readonly fields?: ReadonlyArray<{
    readonly name: string
    readonly type?: string
    readonly required?: boolean
    readonly options?: ReadonlyArray<unknown>
  }>
  readonly unique?: ReadonlyArray<{ readonly fields: ReadonlyArray<string> }>
}

type AppointmentField = AppointmentFieldShape & {
  readonly name: string
  readonly bind: NonNullable<AppointmentFieldShape['bind']>
}

/** A duration written back as the config would write it: `45m`, `2h`. */
const durationText = (minutes: number): string =>
  minutes > 0 && minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`

/** The minutes of an optional duration, 0 when left out. */
const minutesOf = (value: string | undefined): number =>
  value === undefined ? 0 : appointmentDurationMinutes(value)

/** The name a single-select option is stored under, whether written bare or as an object. */
const optionValue = (option: unknown): unknown =>
  typeof option === 'object' && option !== null
    ? ((option as { readonly value?: unknown; readonly label?: unknown }).value ??
      (option as { readonly label?: unknown }).label)
    : option

/** Why a status field cannot hold a booking's two states, if it cannot. */
const statusRefusal = (
  where: string,
  column: string,
  field: { readonly type?: string; readonly options?: ReadonlyArray<unknown> }
): string | undefined => {
  const options = new Set((field.options ?? []).map(optionValue))
  return field.type === 'single-select' && options.has('confirmed') && options.has('cancelled')
    ? undefined
    : `${where} binds status to '${column}', which needs to be a single-select field offering confirmed and cancelled`
}

/** The type each bound key needs, and the sentence a field of another type gets. */
const BOUND_TYPES: Readonly<Record<string, readonly [string, string]>> = {
  start: ['datetime', 'start and end need datetime fields'],
  end: ['datetime', 'start and end need datetime fields'],
  seat: ['integer', 'seat needs an integer field'],
  timezone: ['single-line-text', 'timezone needs a single-line-text field'],
}

/** Why one bound column cannot receive what `bind` sends it, if it cannot. */
const bindColumnRefusal = (
  where: string,
  table: AppointmentTableShape,
  [key, column]: readonly [string, string]
): string | undefined => {
  const field = table.fields?.find((candidate) => candidate.name === column)
  if (field === undefined)
    return `${where} binds ${key} to '${column}', which is not a field of '${table.name}'`
  if (key === 'status') return statusRefusal(where, column, field)
  const needed = BOUND_TYPES[key]
  const type = field.type ?? 'unknown'
  return needed === undefined || needed[0] === type
    ? undefined
    : `${where} binds ${key} to '${column}', a ${type} field; ${needed[1]}`
}

/** True when the table declares a unique constraint over exactly the start and the seat. */
const declaresSeatIndex = (table: AppointmentTableShape, start: string, seat: string): boolean =>
  (table.unique ?? []).some(
    (entry) =>
      entry.fields.length === 2 && entry.fields.includes(start) && entry.fields.includes(seat)
  )

/** True when `name` is a question of the form asking a required email. */
const isRequiredEmailQuestion = (
  form: AppointmentFormShape,
  table: AppointmentTableShape,
  name: string
): boolean => {
  const question = (form.fields ?? []).find((field) =>
    field.kind === 'table-field' ? field.column === name : field.name === name
  )
  if (question === undefined) return false
  if (question.kind === 'standalone')
    return question.inputType === 'email' && question.required === true
  if (question.kind !== 'table-field') return false
  const column = table.fields?.find((candidate) => candidate.name === name)
  if (column?.type !== 'email') return false
  return question.required ?? column.required === true
}

/** True when some weekday or some date has a stretch to lay slots in. */
const offersAStretch = (field: AppointmentFieldShape): boolean =>
  Object.values(field.weeklyHours ?? {}).some((day) => (day ?? []).length > 0) ||
  (field.dateOverrides ?? []).some((override) => override.hours.length > 0)

/** The first key a booking does not take, if the question sets one. */
const refusedKey = (field: AppointmentFieldShape): string | undefined => {
  if (field.placeholder !== undefined) return 'placeholder'
  if (field.readOnly !== undefined) return 'readOnly'
  if (field.hidden !== undefined) return 'hidden'
  if (field.defaultValue !== undefined) return 'defaultValue'
  return field.required === false ? 'required: false' : undefined
}

/** Why the question's timing cannot offer slots: overlapping ones, or none. */
const timingRefusal = (where: string, field: AppointmentField): string | undefined => {
  const total =
    minutesOf(field.duration) + minutesOf(field.bufferBefore) + minutesOf(field.bufferAfter)
  if (field.interval !== undefined && appointmentDurationMinutes(field.interval) < total)
    return `${where} sets interval ${field.interval}, shorter than its duration and buffers (${durationText(total)}), so slots would overlap`
  return offersAStretch(field)
    ? undefined
    : `${where} offers no slot: neither weeklyHours nor dateOverrides has a stretch`
}

/** Why one appointment question of a form cannot book, if it cannot. */
const questionRefusal = (
  form: AppointmentFormShape,
  field: AppointmentField,
  tables: ReadonlyArray<AppointmentTableShape>
): string | undefined => {
  const where = `Form '${form.name}': appointment question '${field.name}'`
  const tableName = form.submitTo.table
  if (tableName === undefined) return `${where} needs submitTo.table to write the booking into`
  const table = tables.find((candidate) => candidate.name === tableName)
  // A table that does not exist is refused, with its own sentence, by the forms' checks.
  if (table === undefined) return undefined
  const binds = Object.entries(field.bind).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string'
  )
  const bindError = binds.reduce<string | undefined>(
    (acc, entry) => acc ?? bindColumnRefusal(where, table, entry),
    undefined
  )
  if (bindError !== undefined) return bindError
  return tableRefusal(where, { form, field, table }) ?? shapeRefusal(where, form, field)
}

/** Why the table or the email question cannot carry the booking, if they cannot. */
const tableRefusal = (
  where: string,
  {
    form,
    field,
    table,
  }: {
    readonly form: AppointmentFormShape
    readonly field: AppointmentField
    readonly table: AppointmentTableShape
  }
): string | undefined => {
  const { start, seat } = field.bind
  if (!declaresSeatIndex(table, start, seat))
    return `${where} needs '${table.name}' to declare unique: [{ fields: [${start}, ${seat}] }], so that one place is never given twice`
  const email = field.email ?? ''
  return isRequiredEmailQuestion(form, table, email)
    ? undefined
    : `${where} sends its confirmation to '${email}', which is not a required email question of this form`
}

/** Why the question's own keys cannot book, if they cannot. */
const shapeRefusal = (
  where: string,
  form: AppointmentFormShape,
  field: AppointmentField
): string | undefined => {
  const timing = timingRefusal(where, field)
  if (timing !== undefined) return timing
  const key = refusedKey(field)
  if (key !== undefined) return `${where} sets ${key}, which an appointment question does not take`
  if (Object.keys(form.submitTo.mapping ?? {}).includes(field.name))
    return `${where} is written through bind; remove it from submitTo.mapping`
  return boundColumnRefusal(form, field)
}

/**
 * Why a column the question writes is also asked or mapped, or why the form
 * offers an edit link beside a booking, if it does: a bound column is the
 * question's alone, and a booking is changed from its own link.
 */
const boundColumnRefusal = (
  form: AppointmentFormShape,
  field: AppointmentField
): string | undefined => {
  const bound = new Set(Object.values(field.bind).filter((column) => column !== undefined))
  const asked = (form.fields ?? []).find(
    (other) => other.kind === 'table-field' && other.column !== undefined && bound.has(other.column)
  )?.column
  if (asked !== undefined)
    return `Form '${form.name}': question '${asked}' asks the column '${asked}', which appointment question '${field.name}' writes; remove the question`
  const mapped = Object.entries(form.submitTo.mapping ?? {}).find(([, column]) => bound.has(column))
  if (mapped !== undefined)
    return `Form '${form.name}': submitTo.mapping writes '${mapped[0]}' into '${mapped[1]}', which appointment question '${field.name}' writes; remove that entry`
  return form.editAfterSubmit === undefined
    ? undefined
    : `Form '${form.name}': appointment question '${field.name}' cannot sit in a form with editAfterSubmit; a booking is changed from its own private link`
}

/** The appointment questions of a form, in their order. */
const appointmentsOf = (form: AppointmentFormShape): ReadonlyArray<AppointmentField> =>
  (form.fields ?? []).filter(
    (field): field is AppointmentField =>
      field.kind === 'appointment' && field.name !== undefined && field.bind !== undefined
  )

/** The first refusal of any form's appointment questions, if one cannot book. */
export const validateFormAppointments = (
  forms: ReadonlyArray<AppointmentFormShape>,
  tables: ReadonlyArray<AppointmentTableShape>
): string | undefined =>
  forms.reduce<string | undefined>((acc, form) => {
    if (acc !== undefined) return acc
    const questions = appointmentsOf(form)
    const [first, second] = questions
    if (first !== undefined && second !== undefined)
      return `Form '${form.name}' has two appointment questions, '${first.name}' and '${second.name}'; a form books one slot`
    return first === undefined ? undefined : questionRefusal(form, first, tables)
  }, undefined)
