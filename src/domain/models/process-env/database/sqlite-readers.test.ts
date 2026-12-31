/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  defaultSqliteReaders,
  parseSqliteReaders,
  SQLITE_READERS_VARIABLE,
  sqliteReadersRefusal,
} from './sqlite-readers'

describe('defaultSqliteReaders', () => {
  test('is the cores less one, at least 2 and at most 4', () => {
    expect(defaultSqliteReaders(1)).toBe(2)
    expect(defaultSqliteReaders(2)).toBe(2)
    expect(defaultSqliteReaders(4)).toBe(3)
    expect(defaultSqliteReaders(5)).toBe(4)
    expect(defaultSqliteReaders(64)).toBe(4)
  })
})

describe('parseSqliteReaders', () => {
  test('unset or blank takes the default of the machine', () => {
    expect(parseSqliteReaders({}, 4)).toEqual({ ok: true, readers: 3 })
    expect(parseSqliteReaders({ [SQLITE_READERS_VARIABLE]: '  ' }, 16)).toEqual({
      ok: true,
      readers: 4,
    })
  })

  test('a whole number from 1 to 64 is taken as written', () => {
    expect(parseSqliteReaders({ [SQLITE_READERS_VARIABLE]: '1' }, 4)).toEqual({
      ok: true,
      readers: 1,
    })
    expect(parseSqliteReaders({ [SQLITE_READERS_VARIABLE]: ' 64 ' }, 4)).toEqual({
      ok: true,
      readers: 64,
    })
  })

  test('anything else is refused, naming the variable', () => {
    for (const value of ['0', 'four', '2.5', '65', '-3', '1e1']) {
      const parsed = parseSqliteReaders({ [SQLITE_READERS_VARIABLE]: value }, 4)
      expect(parsed.ok).toBe(false)
      if (!parsed.ok) expect(parsed.message).toContain(SQLITE_READERS_VARIABLE)
    }
  })
})

describe('sqliteReadersRefusal', () => {
  test('says nothing for the default or a valid count, and names the variable otherwise', () => {
    expect(sqliteReadersRefusal({})).toBeUndefined()
    expect(sqliteReadersRefusal({ [SQLITE_READERS_VARIABLE]: '3' })).toBeUndefined()
    expect(sqliteReadersRefusal({ [SQLITE_READERS_VARIABLE]: '65' })).toContain(
      SQLITE_READERS_VARIABLE
    )
  })
})
