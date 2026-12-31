/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { lookupLinksOf } from './lookup-link-service'
import {
  applyJudgements,
  hiddenOnEveryRow,
  hiddenOutside,
  judgedByLinked,
  keysOf,
} from './lookup-row-judgement-service'
import type { App } from '@/domain/models/app'

const app = {
  name: 'guest-desk',
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [{ id: 1, name: 'guest_names', type: 'single-line-text' }],
    },
    {
      id: 2,
      name: 'badges',
      fields: [
        { id: 1, name: 'serial', type: 'single-line-text' },
        {
          id: 2,
          name: 'ticket',
          type: 'relationship',
          relatedTable: 'tickets',
          relationType: 'many-to-one',
        },
        {
          id: 3,
          name: 'holder',
          type: 'lookup',
          relationshipField: 'ticket',
          relatedField: 'guest_names',
        },
        { id: 4, name: 'shout', type: 'formula', formula: 'UPPER(holder)' },
      ],
    },
  ],
} as unknown as App

const [holder] = lookupLinksOf(app, 'badges')
if (holder === undefined) throw new Error('the fixture declares the holder lookup')

const cleared = {
  kept: new Set(['3']),
  narrowed: new Map<string, unknown>([['1', 'Lena Hoffmann']]),
}

describe('keysOf', () => {
  test('reads a bare key, an { id } object, a { value } object and a list of them', () => {
    expect(keysOf(4)).toEqual(['4'])
    expect(keysOf({ id: 5 })).toEqual(['5'])
    expect(keysOf({ value: '6' })).toEqual(['6'])
    expect(keysOf([1, { id: 2 }])).toEqual(['1', '2'])
    expect(keysOf(null)).toEqual([])
  })
})

describe('hiddenOutside', () => {
  test('hides a row linking outside the readable keys, keeps the others', () => {
    const verdict = hiddenOutside(holder, new Set(['1']))
    expect(verdict({ ticket: '1' })).toBe('kept')
    expect(verdict({ ticket: '2' })).toBe('hidden')
  })

  test('hides nothing when no rule governs the reader', () => {
    expect(hiddenOutside(holder, undefined)({ ticket: '2' })).toBe('kept')
  })

  test('hiddenOnEveryRow hides', () => {
    expect(hiddenOnEveryRow()).toBe('hidden')
  })
})

describe('judgedByLinked', () => {
  const verdict = judgedByLinked(holder, cleared)

  test('keeps a row whose linked record keeps the value as stored', () => {
    expect(verdict({ ticket: '3', holder: 'Ana Lopez, Lena Hoffmann' })).toBe('kept')
  })

  test('narrows a row whose one linked record narrows the copied list', () => {
    expect(verdict({ ticket: '1', holder: 'Lena Hoffmann, Omar Said' })).toEqual({
      narrowed: 'Lena Hoffmann',
    })
  })

  test('hides a row whose linked record leaves the value out', () => {
    expect(verdict({ ticket: '2', holder: 'Omar Said' })).toBe('hidden')
  })

  test('keeps a row that carries no value to narrow', () => {
    expect(verdict({ ticket: '1', holder: null })).toBe('kept')
  })

  test('hides a row naming several records when one of them narrows', () => {
    expect(verdict({ ticket: ['1', '3'], holder: 'x' })).toBe('hidden')
  })
})

describe('applyJudgements', () => {
  const row: Readonly<Record<string, unknown>> = {
    id: 1,
    serial: 'B-501',
    ticket: '1',
    holder: 'Lena Hoffmann, Omar Said',
    shout: 'X',
  }

  test('replaces a narrowed lookup and drops every formula over it', () => {
    const judged = applyJudgements(app, 'badges', row, [[holder, () => ({ narrowed: 'Lena' })]])
    expect(judged).toEqual({ id: 1, serial: 'B-501', ticket: '1', holder: 'Lena' })
  })

  test('drops a hidden lookup with every formula over it', () => {
    const judged = applyJudgements(app, 'badges', row, [[holder, () => 'hidden']])
    expect(judged).toEqual({ id: 1, serial: 'B-501', ticket: '1' })
  })

  test('hands back the row itself when every verdict keeps it', () => {
    expect(applyJudgements(app, 'badges', row, [[holder, () => 'kept']])).toBe(row)
  })
})
