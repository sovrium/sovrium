/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ACTIVITY_ENTRY_KEYS, withNamesTheAppHas } from './activity-entry-names-service'

const followUps = { fields: [{ name: 'company' }, { name: 'stage' }] }

describe('withNamesTheAppHas', () => {
  test('a side lists the details the table declares, on both sides', () => {
    expect(
      withNamesTheAppHas(followUps, {
        before: { stage: 'quoted', callback: 'Monday' },
        after: { stage: 'agreed', callback: 'Friday' },
      })
    ).toEqual({ before: { stage: 'quoted' }, after: { stage: 'agreed' } })
  })

  test('a side keeps the columns the engine keeps on every record', () => {
    const row = {
      id: 7,
      created_at: '2026-10-05',
      updated_at: '2026-10-06',
      deleted_at: null,
      created_by: 'louis',
      updated_by: 'louis',
      deleted_by: null,
      stage: 'quoted',
    }
    expect(withNamesTheAppHas(followUps, { before: row })).toEqual({ before: row })
  })

  test('a side left with no detail stays, empty', () => {
    expect(withNamesTheAppHas(followUps, { before: { callback: 1 }, after: {} })).toEqual({
      before: {},
      after: {},
    })
  })

  test('a side that is no map of values is kept as it came', () => {
    expect(withNamesTheAppHas(followUps, { before: null, after: { stage: 'x' } })).toEqual({
      before: null,
      after: { stage: 'x' },
    })
  })

  test('every name the engine writes beside the sides stays, whatever the table declares', () => {
    const beside = Object.fromEntries(
      ACTIVITY_ENTRY_KEYS.filter(
        (key) => !['before', 'after', 'acceptedProposals'].includes(key)
      ).map((key) => [key, `the ${key}`])
    )
    expect(Object.keys(beside)).toHaveLength(9)
    expect(withNamesTheAppHas(followUps, beside)).toEqual(beside)
    expect(withNamesTheAppHas(undefined, beside)).toEqual(beside)
  })

  test('a name beside the sides that neither the app nor the engine has goes', () => {
    expect(withNamesTheAppHas(followUps, { form: 'intake', callback: 'Monday' })).toEqual({
      form: 'intake',
    })
  })

  test('a diff per detail stays for a declared detail, and goes for another', () => {
    expect(
      withNamesTheAppHas(followUps, {
        stage: { old: 'quoted', new: 'agreed' },
        callback: { old: 'Monday', new: 'Friday' },
        company: 'Quayside Freight',
        id: 7,
      })
    ).toEqual({ stage: { old: 'quoted', new: 'agreed' }, company: 'Quayside Freight', id: 7 })
  })

  test('the accepted proposals name the declared details, and go when none is left', () => {
    expect(withNamesTheAppHas(followUps, { acceptedProposals: ['stage', 'callback'] })).toEqual({
      acceptedProposals: ['stage'],
    })
    expect(withNamesTheAppHas(followUps, { acceptedProposals: ['callback'] })).toEqual({})
  })

  test('the entry of a table the app does not declare keeps what the engine writes', () => {
    expect(
      withNamesTheAppHas(undefined, {
        restoredFrom: 'e-1',
        before: { id: 7, stage: 'quoted' },
        after: { id: 7, stage: 'agreed' },
      })
    ).toEqual({ restoredFrom: 'e-1', before: { id: 7 }, after: { id: 7 } })
  })
})
