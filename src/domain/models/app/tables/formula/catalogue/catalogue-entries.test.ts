/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CATALOGUE_SIGNATURES } from './catalogue-entries'

const named = (name: string) => CATALOGUE_SIGNATURES.filter((entry) => entry.name === name)

describe('CATALOGUE_SIGNATURES', () => {
  test('covers the ten families', () => {
    expect(new Set(CATALOGUE_SIGNATURES.map((entry) => entry.family)).size).toBe(10)
  })

  test('reads the compact notation into arities', () => {
    expect(named('LEFT')[0]?.arity).toEqual({ min: 1, max: 2 })
    expect(named('IF')[0]?.arity).toEqual({ min: 2, max: 3 })
    expect(named('SUM')[0]?.arity).toEqual({ min: 1, max: Number.POSITIVE_INFINITY })
    expect(named('TEXTJOIN')[0]?.arity).toEqual({ min: 3, max: Number.POSITIVE_INFINITY })
    expect(named('LAST_MODIFIED_TIME')[0]?.arity.min).toBe(0)
    expect(named('PI')[0]?.arity).toEqual({ min: 0, max: 0 })
  })

  test('keeps REPLACE’s two forms apart by arity', () => {
    expect(named('REPLACE').map((entry) => entry.arity.max)).toEqual([3, 4])
  })

  test('holds each of these accepted functions, with its `today` flag', () => {
    const today = [
      'concat',
      'upper',
      'lower',
      'trim',
      'length',
      'substr',
      'substring',
      'replace',
      'overlay',
      'repeat',
      'strpos',
      'lpad',
      'string_to_array',
      'array_to_string',
      'chr',
      'ascii',
      'encode',
      'decode',
      'initcap',
      'round',
      'ceil',
      'floor',
      'abs',
      'power',
      'sqrt',
      'mod',
      'greatest',
      'least',
      'exp',
      'trunc',
      'log',
      'ln',
      'sign',
      'sum',
      'avg',
      'max',
      'min',
      'count',
      'now',
      'extract',
      'date_add',
      'date_trunc',
      'to_char',
      'to_date',
      'to_timestamp',
      'age',
      'year',
      'month',
      'day',
      'hour',
      'minute',
      'second',
      'days_between',
      'add_days',
      'date_part_utc',
      'coalesce',
      'nullif',
      'array',
      'array_length',
      'array_remove',
      'cardinality',
      'arrayunique',
      'unnest',
      'regexp_match',
      'regexp_replace',
      'convert_from',
      'left',
      'right',
      'if',
    ]
    const spelledToday = new Set(
      CATALOGUE_SIGNATURES.filter((entry) => entry.today === true).flatMap((entry) =>
        [entry.name, ...entry.aliases].map((spelling) => spelling.toLowerCase())
      )
    )
    expect(today.filter((name) => !spelledToday.has(name))).toEqual([])
  })

  test('flags the PostgreSQL-only spellings', () => {
    const postgresOnly = CATALOGUE_SIGNATURES.filter((entry) => entry.postgresOnly === true).map(
      (entry) => entry.name
    )
    expect(postgresOnly).toEqual(
      expect.arrayContaining(['TO_CHAR', 'DATE_TRUNC', 'EXTRACT', 'REGEXP_REPLACE', 'INITCAP'])
    )
  })
})
