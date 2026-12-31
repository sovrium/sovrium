/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectStandaloneColumnWarnings } from './form-standalone-column-validation'

const leads = {
  name: 'leads',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' },
    { id: 2, name: 'email', type: 'email' },
    { id: 3, name: 'notes', type: 'long-text' },
    { id: 4, name: 'stand_colour', type: 'color' },
    { id: 5, name: 'office', type: 'json' },
    { id: 6, name: 'site', type: 'geolocation' },
  ],
}

const configWith = (
  fields: readonly Record<string, unknown>[],
  mapping?: Readonly<Record<string, string>>
) => ({
  name: 'call-back-app',
  tables: [leads],
  forms: [
    {
      name: 'call-back',
      submitTo: { table: 'leads', ...(mapping === undefined ? {} : { mapping }) },
      fields,
    },
  ],
})

describe('collectStandaloneColumnWarnings', () => {
  test('warns about a standalone question named like an unmapped column', () => {
    const warnings = collectStandaloneColumnWarnings(
      configWith([{ kind: 'standalone', name: 'notes', inputType: 'long-text' }])
    )
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.path).toBe('forms[0].fields[0]')
    expect(warnings[0]?.message).toContain('Form "call-back"')
    expect(warnings[0]?.message).toContain('"notes"')
    expect(warnings[0]?.message).toContain('"leads"')
    expect(warnings[0]?.message).toContain('not written')
    expect(warnings[0]?.message).toContain('submitTo.mapping')
  })

  test('a question the mapping names draws none, whatever column it writes', () => {
    expect(
      collectStandaloneColumnWarnings(
        configWith([{ kind: 'standalone', name: 'name', inputType: 'short-text' }], {
          name: 'name',
        })
      )
    ).toEqual([])
  })

  test('a table-field question draws none', () => {
    expect(
      collectStandaloneColumnWarnings(configWith([{ kind: 'table-field', column: 'notes' }]))
    ).toEqual([])
  })

  test('a colour, an address and a location written into the column they are named after draw none', () => {
    expect(
      collectStandaloneColumnWarnings(
        configWith([
          { kind: 'standalone', name: 'stand_colour', inputType: 'color' },
          { kind: 'standalone', name: 'office', inputType: 'address' },
          { kind: 'standalone', name: 'site', inputType: 'location' },
        ])
      )
    ).toEqual([])
  })

  test('a colour named after a column that cannot hold it is still warned about', () => {
    expect(
      collectStandaloneColumnWarnings(
        configWith([{ kind: 'standalone', name: 'office', inputType: 'color' }])
      )
    ).toHaveLength(1)
  })

  test('a standalone question named like no column draws none', () => {
    expect(
      collectStandaloneColumnWarnings(
        configWith([{ kind: 'standalone', name: 'callback_time', inputType: 'short-text' }])
      )
    ).toEqual([])
  })

  test('a config without forms, or a form without a table, draws none', () => {
    expect(collectStandaloneColumnWarnings({ name: 'empty' })).toEqual([])
    expect(collectStandaloneColumnWarnings(undefined)).toEqual([])
    expect(
      collectStandaloneColumnWarnings({
        tables: [leads],
        forms: [{ name: 'loose', submitTo: {}, fields: [{ kind: 'standalone', name: 'notes' }] }],
      })
    ).toEqual([])
  })
})
