/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parsedDay } from './source-emitters-service'
import { formulaFieldMap, translateFormula } from './translation-service'
import type { FormulaDialect } from './ast'

const FIELDS = formulaFieldMap([
  { sourceId: 'fldName', label: 'Name', name: 'name', type: 'single-line-text' },
  { sourceId: 'fldHours', label: 'Hours', name: 'hours', type: 'number' },
  { sourceId: 'fldDue', label: 'Due', name: 'due', type: 'date' },
  { sourceId: 'fldStart', label: 'Start', name: 'start', type: 'datetime' },
])

const translate = (dialect: FormulaDialect, source: string) =>
  translateFormula(dialect, source, FIELDS)

describe('RECORD_ID', () => {
  test('reads source_id, noting that later records have none', () => {
    expect(translate('airtable', '"FA-" & RECORD_ID()')).toEqual({
      ok: true,
      formula: "'FA-' || COALESCE(source_id, '')",
      resultType: 'text',
      notes: [
        'Reads the Airtable record id kept in source_id; records created after the import have none, so it is blank for them',
      ],
    })
  })

  test("Notion's id() is not translated", () => {
    expect(translate('notion', 'id()')).toMatchObject({ ok: false, outcome: 'degraded' })
  })
})

describe('VALUE and toNumber', () => {
  test('read a number written out as text here, and keep a number as itself', () => {
    expect(translate('airtable', 'VALUE("12.5") * {Hours}')).toMatchObject({
      formula: '12.5 * hours',
    })
    expect(translate('airtable', 'VALUE({Hours})')).toMatchObject({ formula: 'hours' })
    expect(translate('notion', 'toNumber("-4") + prop("Hours")')).toMatchObject({
      formula: '(-4) + hours',
    })
  })

  test('refuse text that a cast would read differently on each engine', () => {
    expect(translate('airtable', 'VALUE({Name})')).toMatchObject({ ok: false, outcome: 'degraded' })
    expect(translate('airtable', 'VALUE("1,000")')).toMatchObject({ ok: false })
  })
})

describe('DATETIME_PARSE', () => {
  test('a day written out becomes a YYYY-MM-DD date', () => {
    expect(
      translate('airtable', "IS_AFTER({Due}, DATETIME_PARSE('30/09/2020', 'DD/MM/YYYY'))")
    ).toMatchObject({ ok: true, formula: "due > '2020-09-30'", resultType: 'boolean' })
  })

  test('is never compared with a date and time, which PostgreSQL reads in its own zone', () => {
    expect(translate('airtable', "IS_AFTER({Start}, DATETIME_PARSE('2020-09-30'))")).toMatchObject({
      ok: false,
      outcome: 'degraded',
    })
  })

  test.each([
    ["DATETIME_PARSE({Name}, 'DD/MM/YYYY')", 'computed text'],
    ["DATETIME_PARSE('01-01-2018')", 'no format and not ISO'],
    ["DATETIME_PARSE('31/02/2020', 'DD/MM/YYYY')", 'a day that does not exist'],
    ["DATETIME_PARSE('1 mars 2020', 'D MMMM YYYY', 'fr')", 'a locale'],
  ])('%s is refused: %s', (source) => {
    expect(translate('airtable', source)).toMatchObject({ ok: false, outcome: 'degraded' })
  })
})

describe('parsedDay', () => {
  test('reads each token, accounting for every character', () => {
    expect(parsedDay('2020-09-30', undefined)).toBe('2020-09-30')
    expect(parsedDay('3/9/2020', 'D/M/YYYY')).toBe('2020-09-03')
    expect(parsedDay('2024-02-29', 'YYYY-MM-DD')).toBe('2024-02-29')
    expect(parsedDay('2023-02-29', 'YYYY-MM-DD')).toBeUndefined()
    expect(parsedDay('30/09/2020 extra', 'DD/MM/YYYY')).toBeUndefined()
    expect(parsedDay('09/2020', 'MM/YYYY')).toBeUndefined()
  })
})
