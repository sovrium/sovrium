/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectDateDefaultWarnings } from './date-default-validation'

const configWith = (field: Readonly<Record<string, unknown>>) => ({
  tables: [{ name: 'entries', fields: [{ id: 1, name: 'signed_at', ...field }] }],
})

describe('collectDateDefaultWarnings', () => {
  test('warns of nothing for an ISO date, an ISO instant and every spelling of now and today', () => {
    for (const value of [
      '2026-11-17',
      '2026-11-17T09:30:00Z',
      'now',
      '$now',
      'NOW()',
      'today',
      '$today',
      'CURRENT_DATE',
      '',
    ]) {
      expect(collectDateDefaultWarnings(configWith({ type: 'datetime', default: value }))).toEqual(
        []
      )
    }
  })

  test("warns of nothing for a date written in the field's format or its preset", () => {
    expect(
      collectDateDefaultWarnings(
        configWith({ type: 'date', format: 'DD/MM/YYYY', default: '15/03/2026' })
      )
    ).toEqual([])
    expect(
      collectDateDefaultWarnings(
        configWith({ type: 'date', dateFormat: 'European', default: '15/03/2026' })
      )
    ).toEqual([])
  })

  test('warns once, naming the table, the field and the value, of a default that is no date', () => {
    const [warning, ...rest] = collectDateDefaultWarnings(
      configWith({ type: 'date', default: 'tomorrow' })
    )
    expect(rest).toEqual([])
    expect(warning?.message).toContain(`Table 'entries' field 'signed_at': default "tomorrow"`)
    expect(warning?.message).toContain('kept as written')
  })

  test('leaves the default of another field type alone', () => {
    expect(
      collectDateDefaultWarnings(configWith({ type: 'single-line-text', default: 'tomorrow' }))
    ).toEqual([])
  })
})
