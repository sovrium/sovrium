/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The days a calendar draws, read as one question: for each day, its first
 * records and the true count of the rest, counted by the database over every
 * record the reader may read (`?dayField=` with `?days=`).
 *
 * The days are cut in the zone the start field reads in: its own `timeZone`,
 * else the instance's (`SOVRIUM_TIMEZONE`, UTC when unset), never the
 * browser's. A `date` field is placed by the day it stores.
 */

import { DateTime, Effect, Option } from 'effect'
import { zonedEndOfIsoDate, zonedStartOfIsoDate } from '@/domain/kernel/time/zoned-calendar'
import {
  boundedPerDay,
  dayOffsetOf,
  dayWindowPage,
  type DayWindowPage,
} from '@/domain/models/app/tables/day-window-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { instanceZoneId } from '@/domain/models/process-env/timezone'
import type {
  DayFieldKind,
  DayWindowAnswer,
  DayWindowKeep,
  DayWindowQuery,
  WindowDay,
} from '@/application/ports/repositories/tables/day-window-read'
import type {
  TableReadError,
  TableRepository,
} from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

/** The most days one read covers: a month grid's six weeks. */
export const MAX_WINDOW_DAYS = 42

/** A day window as a list request names it. */
export interface DayWindowRequest {
  /** The start field, and the end field when records span days. */
  readonly fields: readonly string[]
  /** The first day, `YYYY-MM-DD`. */
  readonly start: string
  /** The day after the last, `YYYY-MM-DD`. */
  readonly end: string
  /** The first this many records of each day; absent, `MAX_RECORDS_PER_DAY`. */
  readonly perDay?: number | undefined
  /** The records covering this one day, from `offset`, counted for that day alone. */
  readonly day?: string | undefined
  /** With `day`: how many of the day's records in day order the answer starts after. */
  readonly offset?: number | undefined
  /** With `day`: how many records the answer carries, at most `MAX_RECORDS_PER_DAY`. */
  readonly limit?: number | undefined
}

/** The day after `day` (`YYYY-MM-DD`). */
const nextDay = (day: string): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

/** The days from `start` to `end` excluded, at most {@link MAX_WINDOW_DAYS}. */
const daysOfWindow = (start: string, end: string): readonly string[] =>
  Array.from({ length: MAX_WINDOW_DAYS }).reduce<readonly string[]>((days) => {
    const next = days.length === 0 ? start : nextDay(days[days.length - 1]!)
    return next < end ? [...days, next] : days
  }, [])

/** A field's declaration as a day window reads it. */
interface DayFieldDeclaration {
  readonly type: string
  readonly includeTime?: boolean
  readonly timeZone?: string
}

const declarationOf = (app: App, tableName: string, field: string) =>
  findTableByName(app.tables, tableName)?.fields.find((candidate) => candidate.name === field) as
    DayFieldDeclaration | undefined

/** A `date` field is the day it stores, `includeTime` or not; every other date field an instant. */
const kindOf = (declared: DayFieldDeclaration | undefined): DayFieldKind =>
  declared?.type === 'date' ? 'day' : 'instant'

/** The zone a field's days are cut in: its own `timeZone` when the runtime knows it, else the instance's. */
const zoneOf = (
  declared: DayFieldDeclaration | undefined,
  env: Readonly<Record<string, string | undefined>>
) =>
  declared?.timeZone !== undefined && Option.isSome(DateTime.zoneMakeNamed(declared.timeZone))
    ? declared.timeZone
    : instanceZoneId(env)

/** Each day of the window with the instants it starts and ends at in `zone`. */
const windowDays = (
  days: readonly string[],
  kind: DayFieldKind,
  zone: string
): readonly WindowDay[] =>
  days.map((day) =>
    kind === 'day'
      ? { day, from: day, until: day }
      : {
          day,
          from: zonedStartOfIsoDate(day, zone).toISOString(),
          until: zonedEndOfIsoDate(day, zone).toISOString(),
        }
  )

/**
 * Which records the answer carries, never more than the day ceiling of one
 * day (`boundedPerDay`): one day's from its `offset`, else each day's first `perDay`.
 */
const keepOf = (request: DayWindowRequest): DayWindowKeep => {
  if (request.day === undefined) return { kind: 'first', perDay: boundedPerDay(request.perDay) }
  return {
    kind: 'day',
    day: request.day,
    offset: dayOffsetOf(request.offset),
    limit: boundedPerDay(request.limit),
  }
}

/** The repository's question for `request`, over the list's own filter, trash and projection. */
const dayWindowQueryOf = (
  input: {
    readonly app: App
    readonly env: Readonly<Record<string, string | undefined>>
    readonly request: DayWindowRequest
  },
  list: Omit<DayWindowQuery, 'start' | 'end' | 'days' | 'keep'>
): DayWindowQuery => {
  const { app, env, request } = input
  const [startField = '', endField] = request.fields
  const start = declarationOf(app, list.tableName, startField)
  const end = endField === undefined ? undefined : declarationOf(app, list.tableName, endField)
  return {
    ...list,
    start: { field: startField, kind: kindOf(start) },
    ...(endField === undefined ? {} : { end: { field: endField, kind: kindOf(end) } }),
    // A day's page pairs and counts that day alone: the period's answer holds the others.
    days: windowDays(
      daysOfWindow(request.start, request.end).filter(
        (day) => request.day === undefined || day === request.day
      ),
      kindOf(start),
      zoneOf(start, env)
    ),
    keep: keepOf(request),
  }
}

/**
 * Read the days `input.request` names, over the list's own filter, trash and
 * projection: the records it keeps, each day's count, the window's total
 * (one day's alone for a day's page), and the page the answer is.
 */
export const readCalendarDays = (
  repo: TableRepository['Service'],
  input: Parameters<typeof dayWindowQueryOf>[0],
  list: Parameters<typeof dayWindowQueryOf>[1]
): Effect.Effect<
  DayWindowAnswer & { readonly page: DayWindowPage },
  TableReadError,
  OrganizationBoundary
> =>
  repo.readDayWindow(dayWindowQueryOf(input, list)).pipe(
    Effect.map((answer) => ({ ...answer, page: dayWindowPage(input.request, answer.total) })),
    Effect.withSpan('tables.read-calendar-days', { attributes: { tableName: list.tableName } })
  )
