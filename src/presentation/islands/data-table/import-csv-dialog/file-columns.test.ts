/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { startingMappings, withOptionWords } from './file-columns'

describe('startingMappings', () => {
  const headers = ['Prénom', 'Budget', 'To review']
  const answer = {
    columns: [{ field: 'name', place: 0 }, { field: 'budget' }, { field: 'note' }],
    options: [],
  }

  test('starts each column in the field the server says, when the dialog offers it', () => {
    expect(startingMappings(headers, answer, ['name', 'note'], 'À revoir')).toEqual([
      { csvColumn: 'Prénom', tableField: 'name', place: 0 },
      { csvColumn: 'Budget', tableField: undefined },
      { csvColumn: 'To review', tableField: undefined },
    ])
  })

  test('leaves every column on Skip without an answer', () => {
    expect(
      startingMappings(headers, undefined, ['name', 'budget'], 'À revoir').map(
        ({ tableField }) => tableField
      )
    ).toEqual([undefined, undefined, undefined])
  })
})

describe('withOptionWords', () => {
  const fieldMeta = {
    source: { type: 'single-select', optionLabels: { fair: ['Trade fair', 'Salon'] } },
    stage: { type: 'status' },
  }

  test('adds the words of an option beside its labels', () => {
    expect(
      withOptionWords(fieldMeta, [
        { field: 'source', option: 'fair', words: ['foire'] },
        { field: 'stage', option: 'won', words: ['gagné'] },
        { field: 'unknown', option: 'x', words: ['y'] },
      ])
    ).toEqual({
      source: { type: 'single-select', optionLabels: { fair: ['Trade fair', 'Salon', 'foire'] } },
      stage: { type: 'status', optionLabels: { won: ['gagné'] } },
    })
  })

  test('changes nothing where the app gives no words', () => {
    expect(withOptionWords(fieldMeta, [])).toBe(fieldMeta)
    expect(withOptionWords(undefined, [])).toBeUndefined()
  })
})
