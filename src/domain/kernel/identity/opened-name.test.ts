/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { openedName, opensAs } from './opened-name'

describe('openedName', () => {
  test('folds letter case and what a disk drops from a name', () => {
    expect(
      [
        '.SOVRIUM',
        '.sovrium.',
        '.sovrium ',
        '.sovrium::$DATA',
        '.sov\u200brium',
        '.sovrium\0.txt',
      ].map(openedName)
    ).toEqual(Array.from({ length: 6 }, () => '.sovrium'))
  })

  test('keeps two names a disk tells apart', () => {
    expect(openedName('.sovrium-version')).toBe('.sovrium-version')
    expect(openedName('sovrium')).not.toBe(openedName('.sovrium'))
    expect(openedName('')).toBe('')
  })
})

describe('opensAs', () => {
  test('reads the short name Windows gives a long or dotted one', () => {
    const pairs = [
      ['SOVRIU~1', '.sovrium'],
      ['git~1', '.git'],
      ['HG~12', '.hg'],
      ['databa~1.db-', 'database.db-wal'],
      ['desk~1.db-', 'desk.db-wal'],
    ] as const
    expect(pairs.filter(([name, reserved]) => !opensAs(name, reserved))).toEqual([])
  })

  test('gives none to a name that is short already, and tells near names apart', () => {
    const pairs = [
      ['lock~1', 'lock'],
      ['databa~1.db', 'database.db'],
      ['git~x', '.git'],
      ['git~1a', '.git'],
      ['digit~1', '.git'],
      ['.gitignore', '.git'],
      ['git', '.git'],
    ] as const
    expect(pairs.filter(([name, reserved]) => opensAs(name, reserved))).toEqual([])
  })
})
