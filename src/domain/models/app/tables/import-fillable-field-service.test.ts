/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isFillableByFile, unfillableFieldNamed } from './import-fillable-field-service'
import type { App } from '@/domain/models/app'

const field = (type: string, name = 'subject', relationType?: string) => ({
  ...{ name, type },
  ...(relationType === undefined ? {} : { relationType }),
})

describe('isFillableByFile', () => {
  test('a person fills a text, a tick box, a link they set and a summary an AI proposes', () => {
    const typed = [
      ...[field('single-line-text'), field('checkbox'), field('ai-summary')],
      ...['many-to-one', 'one-to-one', 'many-to-many'].map((kind) =>
        field('relationship', 'company', kind)
      ),
    ]
    expect(typed.filter((one) => !isFillableByFile(one))).toEqual([])
  })

  test('nobody fills what the app works out or records itself', () => {
    const types = [
      ...['formula', 'rollup', 'count', 'lookup', 'autonumber'],
      ...['created-at', 'updated-at', 'deleted-at', 'created-by', 'updated-by', 'deleted-by'],
      ...['button', 'sheet'],
    ]
    expect(types.filter((type) => isFillableByFile(field(type)))).toEqual([])
    expect(isFillableByFile(field('relationship', 'calls', 'one-to-many'))).toBe(false)
    expect(isFillableByFile(field('datetime', 'updated_at'))).toBe(false)
  })
})

describe('unfillableFieldNamed', () => {
  const app = {
    name: 'address-book',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'contacts',
        fields: [
          { id: 1, name: 'first_name', type: 'single-line-text' },
          { id: 2, name: 'margin', type: 'formula', formula: '1' },
          { id: 3, name: 'pause', type: 'button', label: 'Pause' },
          { id: 4, name: 'calls', type: 'relationship', relationType: 'one-to-many' },
        ],
        permissions: { fields: [{ field: 'margin', read: ['admin'] }] },
      },
    ],
  } as unknown as App
  const named = (role: string, ...rows: readonly Readonly<Record<string, unknown>>[]) =>
    unfillableFieldNamed(app, 'contacts', { role, groups: [] }, rows)

  test('names the first in the order of the table, on any row and whatever its value', () => {
    expect(named('member', { first_name: 'Ada' }, { calls: undefined, pause: '' })).toBe('pause')
    expect(named('member', { first_name: 'Ada' })).toBeUndefined()
  })

  test('never names one the caller may not read', () => {
    expect(named('member', { margin: 3 })).toBeUndefined()
    expect(named('admin', { margin: 3 })).toBe('margin')
  })

  test('names nothing in a table that is not declared', () => {
    expect(unfillableFieldNamed(app, 'ghosts', { role: 'admin', groups: [] }, [{ a: 1 }])).toBe(
      undefined
    )
  })
})
