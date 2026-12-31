/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CORE_EDIT_OPERATIONS } from '@/domain/models/api/config'
import { withJsonTextRead } from './edit-operation-json-text-service'

const read = (name: string, args: Readonly<Record<string, unknown>>) => {
  const definition = CORE_EDIT_OPERATIONS.find((operation) => operation.name === name)
  if (definition === undefined) throw new Error(name)
  return withJsonTextRead(definition, args)
}

describe('withJsonTextRead', () => {
  test('reads the list a setting takes, and keeps the text one that takes text is given', () => {
    const choices = { thing: 'Status', in: 'Quotes', setting: 'choices' }
    expect(read('change', { ...choices, value: '["Draft", "Sent"]' })).toEqual({
      ...choices,
      value: ['Draft', 'Sent'],
    })
    expect(read('change', { thing: 'Quotes', setting: 'details', value: '["Reference"]' })).toEqual(
      {
        thing: 'Quotes',
        setting: 'details',
        value: ['Reference'],
      }
    )
    const subject = { thing: 'Late', setting: 'subject', value: '["Late"]' }
    expect(read('change', subject)).toEqual(subject)
    expect(read('change', { ...choices, value: 'Draft' })).toEqual({ ...choices, value: 'Draft' })
  })

  test('reads every other argument that takes a list', () => {
    expect(read('set_access', { entity: 'Quotes', roles: '["admin"]' })).toEqual({
      entity: 'Quotes',
      roles: ['admin'],
    })
    expect(read('add_field', { entity: 'Quotes', name: '[Due]', choices: '["A"]' })).toEqual({
      entity: 'Quotes',
      name: '[Due]',
      choices: ['A'],
    })
  })

  test('reads the lists inside a kind of thing, flat or not', () => {
    const fields = [{ name: 'State', kind: 'choice', choices: ['New'] }]
    const sent = JSON.stringify([{ name: 'State', kind: 'choice', choices: '["New"]' }])
    expect(read('add_entities', { entities: [{ name: 'Suppliers', fields: sent }] })).toEqual({
      entities: [{ name: 'Suppliers', fields }],
    })
    expect(read('add_entities', { name: 'Suppliers', fields: sent })).toEqual({
      name: 'Suppliers',
      fields,
    })
  })
})
