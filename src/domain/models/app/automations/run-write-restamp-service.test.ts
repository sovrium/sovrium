/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { afterRestamp, restampOf } from './run-write-restamp-service'

const RESTAMP = restampOf({ updated_at: 't3' }, { name: 'Apron', updated_at: 't2' })

describe('restampOf', () => {
  test('pairs each stamp left with what the undone update replaced there', () => {
    expect(RESTAMP).toEqual({ now: { updated_at: 't3' }, replaced: { updated_at: 't2' } })
  })

  test('a column the update did not journal replaced nothing, and matches a stored null', () => {
    const restamp = restampOf({ updated_at: 't3' }, {})
    expect(afterRestamp({ updated_at: null }, restamp)).toEqual({ updated_at: 't3' })
  })
})

describe('afterRestamp', () => {
  test('an older write that left the replaced stamp is compared with the new one', () => {
    expect(afterRestamp({ name: 'Apron', updated_at: 't2' }, RESTAMP)).toEqual({
      name: 'Apron',
      updated_at: 't3',
    })
  })

  test('a column holding another value is kept as it was', () => {
    expect(afterRestamp({ updated_at: 't1' }, RESTAMP)).toEqual({ updated_at: 't1' })
  })

  test('no restamp changes nothing', () => {
    const after = { updated_at: 't2' }
    expect(afterRestamp(after, undefined)).toBe(after)
  })

  test('applied twice, it changes nothing more', () => {
    const once = afterRestamp({ updated_at: 't2' }, RESTAMP)
    expect(afterRestamp(once, RESTAMP)).toEqual(once)
  })

  test('a large integer compares as the journal keeps it, as text', () => {
    const big = restampOf({ version: 8n }, { version: '7' })
    expect(afterRestamp({ version: 7n }, big)).toEqual({ version: 8n })
  })
})
