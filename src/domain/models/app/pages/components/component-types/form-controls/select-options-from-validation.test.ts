/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateSelectOptionsFrom } from './select-options-from-validation'

const tables = [
  {
    name: 'tickets',
    fields: [
      { name: 'subject', type: 'single-line-text' },
      { name: 'status', type: 'status', options: [{ value: 'open' }] },
    ],
  },
]

const withSelect = (select: Record<string, unknown>) => ({
  tables,
  pages: [{ name: 'p', path: '/p', components: [{ type: 'select', ...select }] }],
})

describe('validateSelectOptionsFrom', () => {
  test('a choice field of a declared table passes', () => {
    expect(
      validateSelectOptionsFrom(withSelect({ optionsFrom: { table: 'tickets', field: 'status' } }))
    ).toEqual([])
  })

  test('optionsFrom beside options is refused, naming both keys', () => {
    const [message] = validateSelectOptionsFrom(
      withSelect({
        options: [{ value: 'open', label: 'Open' }],
        optionsFrom: { table: 'tickets', field: 'status' },
      })
    )
    expect(message).toContain('`optionsFrom`')
    expect(message).toContain('`options`')
    expect(message).toContain('pages[0].components[0]')
  })

  test('optionsFrom beside dataSource is refused', () => {
    expect(
      validateSelectOptionsFrom(
        withSelect({
          dataSource: { table: 'tickets', displayField: 'subject' },
          optionsFrom: { table: 'tickets', field: 'status' },
        })
      )[0]
    ).toContain('`dataSource`')
  })

  test('a field that is not a choice field is refused, naming it', () => {
    const [message] = validateSelectOptionsFrom(
      withSelect({ optionsFrom: { table: 'tickets', field: 'subject' } })
    )
    expect(message).toContain("'subject'")
    expect(message).toContain('single-line-text')
  })

  test('a field the table does not declare is refused, naming it and the choice fields', () => {
    const [message] = validateSelectOptionsFrom(
      withSelect({ optionsFrom: { table: 'tickets', field: 'priority' } })
    )
    expect(message).toContain("'priority'")
    expect(message).toContain('status')
  })

  test('a table taken from the address is decided per request', () => {
    expect(
      validateSelectOptionsFrom(
        withSelect({ optionsFrom: { table: '$param.table', field: 'anything' } })
      )
    ).toEqual([])
  })

  test('an unknown table is left to the table-name rule', () => {
    expect(
      validateSelectOptionsFrom(withSelect({ optionsFrom: { table: 'ghosts', field: 'status' } }))
    ).toEqual([])
  })
})
