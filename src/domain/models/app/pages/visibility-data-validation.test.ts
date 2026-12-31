/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateDataVisibilityGates } from './visibility-data-validation'

const tables = [
  {
    id: 1,
    name: 'settings',
    fields: [
      { id: 1, name: 'label', type: 'single-line-text' },
      { id: 2, name: 'seats_left', type: 'integer' },
    ],
  },
]

const gated = (data: unknown, position: 'root' | 'props' = 'root') => ({
  tables,
  pages: [
    {
      name: 'home',
      path: '/',
      components: [
        {
          type: 'container',
          children: [
            position === 'root'
              ? { type: 'link', content: 'Ask', visibility: { data } }
              : { type: 'link', content: 'Ask', props: { visibility: { data } } },
          ],
        },
      ],
    },
  ],
})

describe('validateDataVisibilityGates', () => {
  test('accepts a gate on a declared table and its declared or system fields', () => {
    const config = gated({
      table: 'settings',
      filter: [
        { field: 'seats_left', operator: 'gt', value: 0 },
        { field: 'id', operator: 'isNotEmpty' },
      ],
    })
    expect(validateDataVisibilityGates(config)).toEqual([])
  })

  test('refuses an undeclared table, naming it, at depth', () => {
    const [message] = validateDataVisibilityGates(gated({ table: 'setings' }))
    expect(message).toContain("'setings'")
    expect(message).toContain('settings')
  })

  test('refuses a filter field the table lacks, naming it', () => {
    const config = gated({
      table: 'settings',
      filter: [{ field: 'seat_left', operator: 'gt', value: 0 }],
    })
    const messages = validateDataVisibilityGates(config)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain("'seat_left'")
  })

  test('reads the legacy props.visibility position too', () => {
    expect(validateDataVisibilityGates(gated({ table: 'nope' }, 'props'))).toHaveLength(1)
  })

  test('reads the shared components a page references', () => {
    const config = {
      tables,
      pages: [],
      components: [{ name: 'cta', type: 'link', visibility: { data: { table: 'nope' } } }],
    }
    expect(validateDataVisibilityGates(config)).toHaveLength(1)
  })

  test('reads a command’s authored groups and items', () => {
    const config = {
      tables,
      pages: [
        {
          name: 'home',
          path: '/',
          components: [
            {
              type: 'command',
              groups: [
                {
                  label: 'Go',
                  visibility: { data: { table: 'nope' } },
                  items: [{ label: 'Ask', visibility: { data: { table: 'gone' } } }],
                },
              ],
            },
          ],
        },
      ],
    }
    const messages = validateDataVisibilityGates(config)
    expect(messages).toHaveLength(2)
    expect(messages.join('\n')).toContain("'gone'")
  })

  test('refuses a $record.* filter value, alone or in a list, naming the token', () => {
    const config = gated({
      table: 'settings',
      filter: [
        { field: 'label', operator: 'eq', value: '$record.label' },
        { field: 'seats_left', operator: 'in', value: ['1', '$record.seats'] },
      ],
    })
    const messages = validateDataVisibilityGates(config)
    expect(messages).toHaveLength(2)
    expect(messages[0]).toContain("'$record.label'")
    expect(messages[1]).toContain("'$record.seats'")
  })

  test('accepts an escaped \\$record. literal and request-level tokens', () => {
    const config = gated({
      table: 'settings',
      filter: [
        { field: 'label', operator: 'eq', value: '\\$record.label' },
        { field: 'label', operator: 'eq', value: '$param.label' },
        { field: 'id', operator: 'eq', value: '$currentUser.id' },
      ],
    })
    expect(validateDataVisibilityGates(config)).toEqual([])
  })

  test('says nothing about a config with no gate, or no config at all', () => {
    expect(validateDataVisibilityGates({ tables, pages: [] })).toEqual([])
    expect(validateDataVisibilityGates(undefined)).toEqual([])
  })
})
