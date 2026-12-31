/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { makeDataStoreNotes } from './make-data-store-service'

const store = (id: number, module: string, store: unknown) => ({
  id,
  module,
  parameters: { datastore: store },
  mapper: { key: 'k', nested: { id: 9, module: 'datastore:AddRecord', parameters: {} } },
})

describe('makeDataStoreNotes', () => {
  test('reports each store once, however many modules use it', () => {
    const notes = makeDataStoreNotes([
      {
        json: {
          name: 'ledger',
          flow: [store(1, 'datastore:AddRecord', 48_213), store(2, 'datastore:GetRecord', 48_213)],
        },
      },
    ])
    expect(notes).toEqual([
      expect.objectContaining({
        domain: 'tables',
        kind: 'other',
        source: 'Make data store 48213',
      }),
    ])
    expect(notes[0]?.reason).toContain('CSV')
  })

  test('finds stores inside routes, in the API envelope, across blueprints, in first-met order', () => {
    const routed = {
      response: {
        blueprint: {
          flow: [
            {
              id: 1,
              module: 'builtin:BasicRouter',
              routes: [{ flow: [store(2, 'datastore:SearchRecord', 7)] }],
            },
          ],
        },
      },
    }
    const plain = { flow: [store(1, 'datastore:AddRecord', 5), store(2, 'datastore:AddRecord', 7)] }
    expect(
      makeDataStoreNotes([{ json: routed }, { json: plain }]).map((note) => note.source)
    ).toEqual(['Make data store 7', 'Make data store 5'])
  })

  test('says nothing for a scenario without a data store, and ignores values in a mapper', () => {
    expect(
      makeDataStoreNotes([
        { json: { flow: [{ id: 1, module: 'http:ActionSendData', mapper: { a: 1 } }] } },
      ])
    ).toEqual([])
  })
})
