/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { leanAnswer } from './envelope-param'

const RECORD = {
  id: 7,
  fields: { name: 'Atlas' },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
  createdBy: 'u1',
  updatedBy: 'u2',
  _writeOnly: ['secret'],
}

describe('leanAnswer', () => {
  test('keeps the id, the fields and every other row key, and drops the envelope keys not named', () => {
    const { records } = leanAnswer({ records: [RECORD], pagination: { total: 1 } }, 'name')
    expect(records).toEqual([{ id: 7, fields: { name: 'Atlas' }, _writeOnly: ['secret'] }])
  })

  test('keeps an envelope key `fields` names', () => {
    const { records } = leanAnswer({ records: [RECORD] }, 'name,updatedAt')
    expect(records).toEqual([
      { id: 7, fields: { name: 'Atlas' }, updatedAt: RECORD.updatedAt, _writeOnly: ['secret'] },
    ])
  })

  test('leaves an answer listing no records as it is', () => {
    const groups = { groups: [{ key: 'a' }] }
    expect(leanAnswer(groups, 'name')).toBe(groups)
  })
})
