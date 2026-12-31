/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MAX_WINDOW_DAYS } from '@/application/use-cases/tables/calendar-day-window'
import { MAX_RECORDS_PER_DAY } from '@/domain/models/app/tables/day-window-service'
import { readDayWindowParam } from './param-parsers'
import type { DayWindowRequest } from '@/application/use-cases/tables/calendar-day-window'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * The shape of a day-window request (`?dayField=`, `?days=`, `?dayLimit=`,
 * `?day=`), refused with a 400 before any read; whether the caller may read
 * the fields it names is `validateGroupByParam`'s, which asks for them here.
 */

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** The sentence refusing a `dayField` naming more fields than a day window places records by. */
const DAY_FIELD_REFUSAL = 'Invalid dayField: a date or date-time field, or two of them.'

/** Whether `day` names a real calendar day, `YYYY-MM-DD`. */
const isDay = (day: string | undefined): day is string =>
  day !== undefined &&
  DAY.test(day) &&
  new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day

/** The whole days from `start` to `end`. */
const spanOf = (start: string, end: string): number =>
  (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000

/** The field types holding a date or an instant: what a day window may place records by. */
const DATE_TYPES: ReadonlySet<string> = new Set(['date', 'datetime', 'created-at', 'updated-at'])

const tableOf = (app: App, tableName: string) =>
  app.tables?.find((table) => table.name === tableName)

/** A date field, or a date-time: what a day window may place records by. */
const isDateField = (app: App, tableName: string, name: string): boolean => {
  const field = tableOf(app, tableName)?.fields.find((candidate) => candidate.name === name)
  return field !== undefined && DATE_TYPES.has(field.type)
}

/**
 * Whether the table's records carry an `id`: every table does but one keyed by
 * a composite key that names no `id`, which declares none of its own. A day
 * window names its records by id, and a calendar opens them by it.
 */
const hasRecordId = (app: App, tableName: string): boolean => {
  const table = tableOf(app, tableName)
  if (table === undefined || table.fields.some((field) => field.name === 'id')) return true
  const { primaryKey } = table
  const keyFields = primaryKey?.type === 'composite' ? (primaryKey.fields ?? []) : []
  return keyFields.length === 0 || keyFields.includes('id')
}

/** Whether `perDay` is absent or a whole number the read accepts. */
const isPerDay = (perDay: number | undefined): boolean =>
  perDay === undefined || (Number.isInteger(perDay) && perDay >= 1 && perDay <= MAX_RECORDS_PER_DAY)

/** Whether `day` is absent, or one of the window's days asked without a per-day limit. */
const isOpenedDay = ({ start, end, perDay, day }: DayWindowRequest): boolean =>
  day === undefined || (perDay === undefined && isDay(day) && day >= start && day < end)

/** Whether the window's days are real, in order, and at most {@link MAX_WINDOW_DAYS}. */
const isSpan = ({ start, end }: DayWindowRequest): boolean =>
  isDay(start) && isDay(end) && start < end && spanOf(start, end) <= MAX_WINDOW_DAYS

/** The sentence refusing a well-named but malformed window; `undefined` when it is well formed. */
const windowRefusal = (
  c: Context,
  window: DayWindowRequest,
  table: { readonly app: App; readonly tableName: string }
): string | undefined => {
  const { fields } = window
  const refusals: readonly (readonly [boolean, string])[] = [
    [
      isSpan(window),
      `Invalid days: ${c.req.query('days') ?? ''}. Must be YYYY-MM-DD/YYYY-MM-DD, at most ${MAX_WINDOW_DAYS} days.`,
    ],
    [
      isPerDay(window.perDay),
      `Invalid dayLimit: ${c.req.query('dayLimit') ?? ''}. Must be an integer between 1 and ${MAX_RECORDS_PER_DAY}.`,
    ],
    [
      isOpenedDay(window),
      `Invalid day: ${window.day ?? ''}. Must be one of the days, without dayLimit.`,
    ],
    [
      fields.length <= 2 && fields.every((name) => isDateField(table.app, table.tableName, name)),
      DAY_FIELD_REFUSAL,
    ],
    [
      hasRecordId(table.app, table.tableName),
      `Invalid dayField: the records of ${table.tableName} carry no id, and a day window names its records by id.`,
    ],
  ]
  return refusals.find(([valid]) => !valid)?.[1]
}

/** The sentence refusing a malformed day window; `undefined` when it is well formed or absent. */
const dayWindowShapeRefusal = (c: Context, app: App, tableName: string): string | undefined => {
  const named = ['dayField', 'days', 'dayLimit', 'day'].filter((key) => c.req.query(key))
  if (named.length === 0) return undefined
  const window = readDayWindowParam(c)
  if (window === undefined) return 'dayField and days are asked together.'
  return windowRefusal(c, window, { app, tableName })
}

/**
 * The 400 refusing a `dayField` naming more than two fields, read from the
 * request's text alone: asked before any named field is looked up, so the
 * lookups never walk more than two names.
 */
export const dayFieldCountRefusal = (c: Context): Response | undefined =>
  (readDayWindowParam(c)?.fields.length ?? 0) > 2
    ? c.json({ success: false, message: DAY_FIELD_REFUSAL, code: 'VALIDATION_ERROR' }, 400)
    : undefined

/** The 400 refusing a malformed day window, or `undefined`. */
export const dayWindowRefusal = (c: Context, app: App, tableName: string): Response | undefined => {
  const message = dayWindowShapeRefusal(c, app, tableName)
  return message === undefined
    ? undefined
    : c.json({ success: false, message, code: 'VALIDATION_ERROR' }, 400)
}

/** The fields a day window names, which the caller must be able to read like a group's. */
export const dayWindowFields = (c: Context): readonly string[] =>
  readDayWindowParam(c)?.fields ?? []
