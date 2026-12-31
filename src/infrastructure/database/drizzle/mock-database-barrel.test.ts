/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DatabaseError as LeafDatabaseError } from '@/domain/errors/database-error'
import * as barrel from '@/infrastructure/database'
import { installDatabaseBarrelMock, mockDatabaseBarrel } from './mock-database-barrel'

/** Captured before anything below mocks the barrel. */
const realLayer = barrel.DatabaseLive
const GenuineDatabaseError = barrel.DatabaseError
const realActivityLogs = barrel.activityLogs

const expectGenuineBarrel = (): void => {
  expect(barrel.DatabaseLive).toBe(realLayer)
  expect(barrel.DatabaseError).toBe(GenuineDatabaseError)
  expect(new barrel.DatabaseError('x')._tag).toBe('DatabaseError')
  expect(new LeafDatabaseError('x')._tag).toBe('DatabaseError')
}

/**
 * Ordering matters: `mockDatabaseBarrel` installs at COLLECTION time, so its
 * block runs first — any earlier test's restore would otherwise have undone it
 * before its own test ran.
 */
describe('mockDatabaseBarrel — the afterAll restore', () => {
  describe('while mocked', () => {
    const fakeDb = { scoped: true }
    mockDatabaseBarrel({ DatabaseLive: fakeDb })
    test('the override is installed', () => {
      expect(barrel.DatabaseLive as unknown).toBe(fakeDb)
    })
  })

  test('after the scope closes, DatabaseLive and DatabaseError are genuine again', () => {
    expectGenuineBarrel()
  })
})

describe('installDatabaseBarrelMock', () => {
  test('an override is visible through the barrel, and the genuine classes survive it', () => {
    const fakeDb = { fake: true }
    const restore = installDatabaseBarrelMock({ DatabaseLive: fakeDb })
    expect(barrel.DatabaseLive as unknown).toBe(fakeDb)
    expect(barrel.DatabaseError).toBe(GenuineDatabaseError)
    restore()
    expectGenuineBarrel()
  })

  test('a replaced class reaches the leaf while mocked and is handed back on restore', () => {
    class StandIn extends Error {}
    const restore = installDatabaseBarrelMock({ DatabaseError: StandIn })
    expect(barrel.DatabaseError as unknown).toBe(StandIn)
    // The write-through reaches the LEAF module too, so the restore has to undo
    // it there.
    expect(LeafDatabaseError as unknown).toBe(StandIn)
    restore()
    expectGenuineBarrel()
  })

  test('two sequential uses do not compound', () => {
    const first = { first: true }
    const restoreFirst = installDatabaseBarrelMock({ DatabaseLive: first })
    restoreFirst()
    const restoreSecond = installDatabaseBarrelMock({ activityLogs: {} })
    expect(barrel.DatabaseLive).toBe(realLayer)
    expect(barrel.activityLogs as unknown).toEqual({})
    restoreSecond()
    restoreSecond()
    expectGenuineBarrel()
    expect(barrel.activityLogs).toBe(realActivityLogs)
  })
})
