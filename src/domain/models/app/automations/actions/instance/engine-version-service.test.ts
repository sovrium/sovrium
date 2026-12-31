/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  chooseReleaseEngine,
  compareReleaseNumbers,
  reservedEngineEntry,
  raisesEngine,
  sortReleaseNumbers,
} from './engine-version-service'

describe('compareReleaseNumbers', () => {
  test('orders by number, not by text', () => {
    expect(compareReleaseNumbers('0.36.10', '0.36.9')).toBeGreaterThan(0)
    expect(compareReleaseNumbers('0.9.0', '0.10.0')).toBeLessThan(0)
    expect(compareReleaseNumbers('1.0.0', '0.99.99')).toBeGreaterThan(0)
    expect(compareReleaseNumbers('0.36.1', '0.36.1')).toBe(0)
  })
})

describe('sortReleaseNumbers', () => {
  test('keeps the release numbers only, oldest first', () => {
    expect(sortReleaseNumbers(['0.36.10', '.0.36.1.lock', '0.36.9', '0.34.0', 'latest'])).toEqual([
      '0.34.0',
      '0.36.9',
      '0.36.10',
    ])
  })
})

describe('raisesEngine', () => {
  test('is true for a newer engine or a current release with no link', () => {
    expect(raisesEngine('0.36.9', '0.36.10')).toBe(true)
    expect(raisesEngine(undefined, '0.36.1')).toBe(true)
  })

  test('is false for the same or an older engine', () => {
    expect(raisesEngine('0.36.10', '0.36.10')).toBe(false)
    expect(raisesEngine('0.36.10', '0.36.9')).toBe(false)
  })
})

describe('reservedEngineEntry', () => {
  test('finds .engine and anything under it', () => {
    expect(reservedEngineEntry(['project/app.json', '.engine'])).toBe('.engine')
    expect(reservedEngineEntry(['./.engine/sovrium'])).toBe('./.engine/sovrium')
  })

  test('lets every other entry through', () => {
    expect(reservedEngineEntry(['project/app.json', 'public/.engine', '.engines'])).toBeUndefined()
  })
})

describe('chooseReleaseEngine', () => {
  test('links the named engine of a new revision', () => {
    expect(chooseReleaseEngine({ isCurrent: false, named: '0.36.2', current: '0.36.1' })).toEqual({
      _tag: 'Link',
      engine: '0.36.2',
    })
  })

  test('keeps the current revision on its own engine, and refuses another one', () => {
    expect(chooseReleaseEngine({ isCurrent: true, named: undefined, current: '0.36.1' })).toEqual({
      _tag: 'Link',
      engine: '0.36.1',
    })
    expect(chooseReleaseEngine({ isCurrent: true, named: '0.36.1', current: '0.36.1' })).toEqual({
      _tag: 'Link',
      engine: '0.36.1',
    })
    expect(chooseReleaseEngine({ isCurrent: true, named: '0.36.2', current: '0.36.1' })).toEqual({
      _tag: 'Conflict',
    })
    expect(chooseReleaseEngine({ isCurrent: true, named: '0.36.2', current: undefined })).toEqual({
      _tag: 'Conflict',
    })
  })

  test('falls back to the running engine when nothing is named or linked', () => {
    expect(chooseReleaseEngine({ isCurrent: false, named: undefined, current: '0.36.1' })).toEqual({
      _tag: 'Running',
    })
    expect(chooseReleaseEngine({ isCurrent: true, named: undefined, current: undefined })).toEqual({
      _tag: 'Running',
    })
  })
})
