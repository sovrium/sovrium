/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  cellTextFieldOf,
  decimalMarkOfField,
  declaredCurrencyOf,
  fieldFormatOptionsOf,
  planFieldNamesOf,
  planZoneOf,
  recordTextFieldOf,
  type PlanTable,
  type RecordTextResolvers,
} from './record-text-plan-service'
import { formatRecordText } from './record-text-service'

const charges: PlanTable = {
  name: 'charges',
  fields: [{ name: 'amount', type: 'currency', currency: 'EUR' }],
}

const vessels: PlanTable = {
  name: 'vessels',
  fields: [
    { name: 'name', type: 'single-line-text' },
    { name: 'weekly_rate', type: 'formula', format: 'currency' },
    { name: 'plain_formula', type: 'formula' },
    { name: 'crew_ratio', type: 'formula', resultType: 'number' },
    { name: 'hull_code', type: 'formula', resultType: 'string' },
    { name: 'charges', type: 'relationship', relatedTable: 'charges' },
    {
      name: 'charges_total',
      type: 'rollup',
      relationshipField: 'charges',
      relatedField: 'amount',
      aggregation: 'SUM',
    },
    {
      name: 'charges_count',
      type: 'rollup',
      relationshipField: 'charges',
      relatedField: 'amount',
      aggregation: 'COUNT',
    },
    { name: 'turnaround', type: 'duration', displayFormat: 'h:mm:ss' },
    { name: 'share', type: 'percentage', precision: 1 },
    { name: 'status', type: 'single-select', options: ['open'] },
    { name: 'arrived', type: 'datetime', timeZone: 'Europe/Paris' },
    {
      name: 'departs',
      type: 'datetime',
      timeZone: 'Europe/Paris',
      dateFormat: 'European',
      timeFormat: '24-hour',
    },
    { name: 'day', type: 'date' },
  ],
}

const tables = [vessels, charges]

const resolvers: RecordTextResolvers = {
  locale: 'en-US',
  timeZone: 'America/New_York',
  optionLabels: () => ({ open: 'Open' }),
  currencyOf: (table, fieldName) => declaredCurrencyOf(table, fieldName, tables),
}

describe('recordTextFieldOf', () => {
  test('reads a formula declaring format currency as money', () => {
    expect(recordTextFieldOf(vessels, 'weekly_rate', resolvers)).toEqual({ format: 'currency' })
  })

  test('prints a formula declaring no format as stored', () => {
    expect(recordTextFieldOf(vessels, 'plain_formula', resolvers)).toBeUndefined()
  })

  test('reads a formula declaring a number with the page’s decimal mark, and one declaring text as stored', () => {
    const french = { ...resolvers, locale: 'fr-FR' }
    expect(recordTextFieldOf(vessels, 'crew_ratio', french)).toEqual({
      format: 'decimal',
      mark: ',',
    })
    expect(recordTextFieldOf(vessels, 'crew_ratio', resolvers)).toBeUndefined()
    expect(recordTextFieldOf(vessels, 'hull_code', french)).toBeUndefined()
    expect(recordTextFieldOf(vessels, 'plain_formula', french)).toBeUndefined()
  })

  test("reads a rollup summing a currency field in that field's currency", () => {
    expect(recordTextFieldOf(vessels, 'charges_total', resolvers)).toEqual({
      format: 'currency',
      currency: { currency: 'EUR' },
    })
  })

  test('prints a counting rollup as stored', () => {
    expect(recordTextFieldOf(vessels, 'charges_count', resolvers)).toBeUndefined()
  })

  test("reads a duration in its field's clock preset", () => {
    expect(recordTextFieldOf(vessels, 'turnaround', resolvers)).toEqual({
      format: 'duration-clock',
      displayFormat: 'h:mm:ss',
    })
  })

  test('reads a percentage at its precision and an option by its label', () => {
    expect(recordTextFieldOf(vessels, 'share', resolvers)).toEqual({
      format: 'percent',
      precision: 1,
    })
    expect(recordTextFieldOf(vessels, 'status', resolvers)).toEqual({
      format: 'option',
      labels: { open: 'Open' },
    })
  })

  test('reads the system timestamps as date-times in the operator zone, undeclared', () => {
    const plan = recordTextFieldOf(vessels, 'createdAt', resolvers)
    expect(plan).toMatchObject({ format: 'datetime', timeZone: 'America/New_York' })
    expect(recordTextFieldOf(vessels, 'updatedAt', resolvers)).toEqual(plan)
  })

  test('prints a text field as stored', () => {
    expect(recordTextFieldOf(vessels, 'name', resolvers)).toBeUndefined()
  })

  test('writes a number with the decimal mark of the page language, and says nothing in English', () => {
    const presses = {
      name: 'presses',
      fields: [
        { name: 'run', type: 'decimal' },
        { name: 'copies', type: 'integer' },
        { name: 'printer', type: 'relationship', relatedTable: 'vessels' },
      ],
    }
    const french = { ...resolvers, locale: 'fr-FR' }
    const plan = recordTextFieldOf(presses, 'run', french)
    expect(plan).toEqual({ format: 'decimal', mark: ',' })
    expect(formatRecordText('1200.50', plan!, 'fr-FR', new Date(0))).toBe('1200,50')
    expect(recordTextFieldOf(presses, 'copies', french)).toBeUndefined()
    expect(recordTextFieldOf(presses, 'run', { ...resolvers, locale: 'en-GB' })).toBeUndefined()
  })
})

/** The decimal mark a field of the vessels is read with on a page in `locale`. */
const markOf = (fieldName: string, locale: string) =>
  decimalMarkOfField(vessels, fieldName, { locale })

describe('decimalMarkOfField', () => {
  test('is the page language’s for a number, a computed one included', () => {
    expect(markOf('crew_ratio', 'fr-FR')).toBe(',')
    expect(markOf('crew_ratio', 'en-GB')).toBeUndefined()
  })

  test('is nobody’s for a value that is no number', () => {
    expect(markOf('hull_code', 'fr-FR')).toBeUndefined()
    expect(markOf('arrived', 'fr-FR')).toBeUndefined()
  })
})

describe('cellTextFieldOf', () => {
  test("reads a date-time in its own zone and a date's day in UTC", () => {
    expect(cellTextFieldOf(vessels, 'arrived', 'short-date', resolvers)).toEqual({
      format: 'short-date',
      timeZone: 'Europe/Paris',
    })
    expect(cellTextFieldOf(vessels, 'day', 'short-date', resolvers)).toEqual({
      format: 'short-date',
      timeZone: 'UTC',
    })
  })

  test("reads a duration field's number in seconds", () => {
    expect(cellTextFieldOf(vessels, 'turnaround', 'duration', resolvers)).toEqual({
      format: 'duration',
      durationUnit: 'seconds',
    })
  })
})

describe("a datetime field's own display options", () => {
  const noonUtc = '2026-11-20T12:00:00Z'

  test('reach the reading of a surface that names no format', () => {
    const plan = recordTextFieldOf(vessels, 'departs', resolvers)
    expect(plan && formatRecordText(noonUtc, plan, 'en-US', new Date())).toBe('20/11/2026 13:00')
  })

  test("give a time-only reading the field's clock, at its zone", () => {
    const plan = cellTextFieldOf(vessels, 'departs', 'time', resolvers)
    expect(formatRecordText(noonUtc, plan, 'en-US', new Date())).toBe('13:00')
    expect(fieldFormatOptionsOf(vessels, 'departs', resolvers).clock).toBeDefined()
  })

  test('leave a field declaring none of them reading as before', () => {
    expect(recordTextFieldOf(vessels, 'arrived', resolvers)).not.toHaveProperty('recipe')
  })
})

describe('planZoneOf', () => {
  test('reads a local date-time in the operator zone', () => {
    expect(planZoneOf({ name: 'at', type: 'datetime', timeZone: 'local' }, 'datetime', 'UTC')).toBe(
      'UTC'
    )
  })
})

describe('declaredCurrencyOf', () => {
  test('gives a currency field its keys and a plain number nothing', () => {
    expect(declaredCurrencyOf(charges, 'amount', tables)).toEqual({ currency: 'EUR' })
    expect(declaredCurrencyOf(vessels, 'name', tables)).toBeUndefined()
  })
})

describe('planFieldNamesOf', () => {
  test('lists the system timestamps before the declared fields', () => {
    expect(planFieldNamesOf(charges)).toEqual(['createdAt', 'updatedAt', 'amount'])
  })
})

describe('fieldFormatOptionsOf', () => {
  test('carries the zone for every format, a long-date or time-ms cell included', () => {
    expect(fieldFormatOptionsOf(vessels, 'arrived', resolvers)).toEqual({
      timeZone: 'Europe/Paris',
    })
    expect(fieldFormatOptionsOf(vessels, 'createdAt', resolvers)).toEqual({
      timeZone: 'America/New_York',
    })
    expect(fieldFormatOptionsOf(vessels, 'day', resolvers).timeZone).toBe('UTC')
  })

  test("carries a rollup's inherited currency and a duration field's unit", () => {
    expect(fieldFormatOptionsOf(vessels, 'charges_total', resolvers).currency).toEqual({
      currency: 'EUR',
    })
    expect(fieldFormatOptionsOf(vessels, 'turnaround', resolvers).durationUnit).toBe('seconds')
  })

  test('is what a grid column format reads through cellTextFieldOf', () => {
    const options = fieldFormatOptionsOf(vessels, 'arrived', resolvers)
    expect(cellTextFieldOf(vessels, 'arrived', 'short-date', resolvers)).toMatchObject(options)
  })
})
