/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The relative dates of an automation: `$today`, `$today+2d`, `$startOfMonth`,
 * `$now-1h`, the tokens a page's filter takes, in the `filter` of a record step
 * and in the `condition` of a record trigger.
 *
 * They are read by the one reader every filter goes through
 * (`resolveFilterRelativeDates`), so an automation acts on the records the
 * page shows: against a date a token is its day, and against a date and time
 * the instant that day begins in the app's time zone. A step's tokens are read
 * in the step AS WRITTEN, before any `{{...}}` is filled in, so text a run
 * brings in from outside is never taken for a date. Pure: the clock and
 * the fields that hold a moment are arguments.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  claimedRelativeDates,
  resolveFilterRelativeDates,
  type RelativeDateClock,
} from '@/domain/models/app/pages/components/relative-date-filter'

type Raw = Readonly<Record<string, unknown>>

/** What a relative date is read with: the clock of the read, and which fields of a table hold a moment. */
export interface DateReading {
  readonly clock: RelativeDateClock
  readonly readsMoment: (table: unknown, field: string) => boolean
}

/** A condition's `value`, on the field `field` of `table`, with its relative date read. */
export const conditionValueAt = (
  {
    value,
    field,
    table,
  }: { readonly value: unknown; readonly field: string; readonly table: string },
  { clock, readsMoment }: DateReading
): unknown =>
  resolveFilterRelativeDates({ field, value }, clock, (name) => readsMoment(table, name))['value']

/** `holder` with the relative dates of its `filter` read. */
const withFilterDates = <T>(holder: T, table: unknown, { clock, readsMoment }: DateReading): T =>
  isRecord(holder) && isRecord(holder['filter'])
    ? {
        ...holder,
        filter: resolveFilterRelativeDates(holder['filter'], clock, (name) =>
          readsMoment(table, name)
        ),
      }
    : holder

/** The steps of `list`, each with its relative dates read. */
const stepsAt = (list: unknown, reading: DateReading): unknown =>
  Array.isArray(list)
    ? list.map((step: unknown) => (isRecord(step) ? stepAtClock(step, reading) : step))
    : list

/** The props of a step with the relative dates of its record filters read. */
const propsAt = (type: unknown, props: Raw, reading: DateReading): Raw => {
  if (type === 'record') {
    const { table, items } = props
    const dated = withFilterDates(props, table, reading)
    return Array.isArray(items)
      ? { ...dated, items: items.map((item: unknown) => withFilterDates(item, table, reading)) }
      : dated
  }
  if (type === 'loop') return { ...props, actions: stepsAt(props['actions'], reading) }
  const { paths } = props
  if (type !== 'path' || !Array.isArray(paths)) return props
  return {
    ...props,
    paths: paths.map((branch: unknown) =>
      isRecord(branch) ? { ...branch, actions: stepsAt(branch['actions'], reading) } : branch
    ),
  }
}

/**
 * A step as written with the relative dates of its record filters read, at any
 * depth: a record step's own, and those of the steps of a loop or a path,
 * which read them when the loop or the path starts. A step holding none comes
 * back by reference.
 */
export const stepAtClock = (step: Raw, reading: DateReading): Raw => {
  const { type, props } = step
  return isRecord(props) && claimedRelativeDates(props).length > 0
    ? { ...step, props: propsAt(type, props, reading) }
    : step
}
