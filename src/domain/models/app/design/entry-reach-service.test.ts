/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ENGINE_COMPONENT_TYPES } from '../engine-component-types'
import { compiledEntries, entryCompiles, PLACED_ONLY_ENTRY_TYPES } from './entry-reach-service'

describe('entryCompiles', () => {
  test('compiles a type the engine may draw on its own, placed or not', () => {
    expect(entryCompiles('calendar', new Set())).toBe(true)
    expect(entryCompiles('button', new Set(['text']))).toBe(true)
  })

  test('compiles a placed-only type only where the config places it', () => {
    expect(entryCompiles('kanban', new Set(['text']))).toBe(false)
    expect(entryCompiles('kanban', new Set(['kanban']))).toBe(true)
  })

  test('compiles every entry when the placed types cannot be read', () => {
    expect(entryCompiles('kanban', 'all')).toBe(true)
  })

  test('lists only engine component types', () => {
    const known: readonly string[] = ENGINE_COMPONENT_TYPES
    expect([...PLACED_ONLY_ENTRY_TYPES].filter((type) => !known.includes(type))).toEqual([])
  })
})

describe('compiledEntries', () => {
  const components = {
    text: { parts: { root: 'pt-[13px]' } },
    'date-picker': { parts: { root: 'pt-[19px]' } },
    kanban: { parts: { root: 'pt-[23px]' } },
    matrix: { parts: { root: 'pt-[29px]' } },
  }

  test('drops the entries of placed-only types nothing places', () => {
    expect(Object.keys(compiledEntries(components, new Set(['text', 'matrix'])) as object)).toEqual(
      ['text', 'date-picker', 'matrix']
    )
  })

  test('keeps the block as it is when the placed types cannot be read', () => {
    expect(compiledEntries(components, 'all')).toBe(components)
    expect(compiledEntries(undefined, new Set())).toBeUndefined()
  })
})
