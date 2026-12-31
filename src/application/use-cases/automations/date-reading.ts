/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { CHECKBOX_FIELD_TYPES } from '@/domain/models/app/tables/checkbox-literal-service'
import { momentFieldReader } from '@/domain/models/app/tables/fields/field-types/date-time/moment-field-types-service'
import { givenFieldOf } from '@/domain/models/app/tables/given-field-service'
import { NUMBER_FIELD_TYPES } from '@/domain/models/app/tables/stored-value-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import type { App } from '@/domain/models/app'
import type { DateReading } from '@/domain/models/app/automations/condition-relative-date-service'
import type { RelativeDateClock } from '@/domain/models/app/pages/components/relative-date-filter'

/**
 * How an automation of `app` reads a relative date at `clock`: as the instant
 * its day begins on a field that holds a date and time, as its day on any
 * other, and on a table whose name the run fills in.
 */
export const dateReadingOf = (app: App, clock: RelativeDateClock): DateReading => ({
  clock,
  readsMoment: (table, field) =>
    typeof table === 'string' &&
    momentFieldReader(findTableByName(app.tables, table)?.fields, app.tables)(field),
})

/** How the engines may hand over a field's value otherwise than as what it is. */
export type GivenAs = 'number' | 'worked-out-yes-no'

/**
 * What a field of `tableName` gives, where a row may hold it in another shape:
 * a number, handed over as text for a decimal on both engines and for a worked
 * out one on PostgreSQL, or a worked out yes or no, `1` or `0` on SQLite. A
 * checkbox is neither: its value is a boolean on both engines already.
 */
export const givenAsReader =
  (app: App, tableName: string) =>
  (name: string): GivenAs | undefined => {
    const fields = findTableByName(app.tables, tableName)?.fields ?? []
    const field = fields.find((candidate) => candidate.name === name)
    if (field === undefined) return undefined
    const { type } = givenFieldOf(field, fields, app.tables)
    if (NUMBER_FIELD_TYPES.has(type)) return 'number'
    const isWorkedOut = !CHECKBOX_FIELD_TYPES.has(field.type)
    return isWorkedOut && CHECKBOX_FIELD_TYPES.has(type) ? 'worked-out-yes-no' : undefined
  }
