/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  UNLOCK_SEAL_MAX_AGE_SECONDS,
  sealSharedPasswordUnlock,
  sharedPasswordMatches,
  unlockSealMatches,
} from './shared-password-seal'

/** Supplied so the derivation never provisions a key file into a data directory. */
const ROOT_SECRET_ENV = 'SOVRIUM_ENCRYPTION_KEY'
const savedRootSecret = process.env[ROOT_SECRET_ENV]

describe('shared password seal', () => {
  beforeAll(() => {
    process.env[ROOT_SECRET_ENV] = 'shared-password-seal-unit-test-root-secret-0123456789'
  })

  afterAll(() => {
    if (savedRootSecret === undefined) {
      delete process.env[ROOT_SECRET_ENV]
    } else {
      process.env[ROOT_SECRET_ENV] = savedRootSecret
    }
  })

  test('the right password matches; a wrong one and an unset variable do not', () => {
    expect(sharedPasswordMatches('tulip-harbour-42', 'tulip-harbour-42')).toBe(true)
    expect(sharedPasswordMatches('tulip-harbour-42', 'tulip-harbour-41')).toBe(false)
    expect(sharedPasswordMatches('', '')).toBe(false)
    expect(sharedPasswordMatches('tulip-harbour-42', undefined)).toBe(false)
  })

  test('a variable holding only white space refuses every password, that white space included', () => {
    expect(sharedPasswordMatches('   ', '   ')).toBe(false)
    expect(sharedPasswordMatches('\t\n', '\t\n')).toBe(false)
    const seal = sealSharedPasswordUnlock('form:board-survey', '   ')
    expect(unlockSealMatches('form:board-survey', '   ', seal)).toBe(false)
  })

  test('a seal opens its own door under the current password only', () => {
    const seal = sealSharedPasswordUnlock('form:board-survey', 'tulip-harbour-42')
    expect(seal).toMatch(/^\d+\.[0-9a-f]{64}$/)
    expect(seal).not.toContain('tulip')
    expect(unlockSealMatches('form:board-survey', 'tulip-harbour-42', seal)).toBe(true)
    expect(unlockSealMatches('form:audit-survey', 'tulip-harbour-42', seal)).toBe(false)
    expect(unlockSealMatches('form:board-survey', 'new-tide-88', seal)).toBe(false)
    expect(unlockSealMatches('form:board-survey', '', seal)).toBe(false)
    expect(unlockSealMatches('form:board-survey', 'tulip-harbour-42', undefined)).toBe(false)
  })

  test('a seal stops opening its door once it is older than the window, whatever its cookie says', () => {
    const issuedAt = 1_800_000_000
    const seal = sealSharedPasswordUnlock('page:press-kit', 'press-room-2026', issuedAt)
    const open = (now: number) => unlockSealMatches('page:press-kit', 'press-room-2026', seal, now)
    expect(open(issuedAt)).toBe(true)
    expect(open(issuedAt + UNLOCK_SEAL_MAX_AGE_SECONDS)).toBe(true)
    expect(open(issuedAt + UNLOCK_SEAL_MAX_AGE_SECONDS + 1)).toBe(false)
    expect(open(issuedAt - 3600)).toBe(false)
  })

  test('the issue time is covered by the MAC: a cookie moved forward in time opens nothing', () => {
    const seal = sealSharedPasswordUnlock('page:press-kit', 'press-room-2026', 1_800_000_000)
    const moved = seal.replace(/^\d+/, '1800600000')
    expect(unlockSealMatches('page:press-kit', 'press-room-2026', moved, 1_800_600_000)).toBe(false)
    expect(
      unlockSealMatches('page:press-kit', 'press-room-2026', 'not-a-seal', 1_800_000_000)
    ).toBe(false)
  })

  test('a door name and a password cannot trade characters across the separator', () => {
    const seal = sealSharedPasswordUnlock('page:a', 'b\u0000c', 1_800_000_000)
    expect(unlockSealMatches('page:a\u0000b', 'c', seal, 1_800_000_000)).toBe(false)
  })
})
