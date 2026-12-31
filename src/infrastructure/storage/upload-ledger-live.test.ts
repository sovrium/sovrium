/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { makeUploadLedger, MAX_UPLOADS_PER_ADDRESS } from './upload-ledger-live'
import type { UploadHolding } from '@/application/ports/services/upload-ledger'

const KiB = 1024

const opened = (holding: ReturnType<ReturnType<typeof makeUploadLedger>['open']>) => {
  if (typeof holding === 'string') throw new TypeError(`refused: ${holding}`)
  return holding as UploadHolding
}

describe('the ledger of uploads in progress', () => {
  test('each upload sees what the others reserved, and a release gives it back', () => {
    const ledger = makeUploadLedger(() => 10 * 1024 * KiB)
    const first = opened(ledger.open({ address: '203.0.113.7' }))
    const second = opened(ledger.open({ address: '203.0.113.8' }))
    expect(first.reserve(512 * KiB)).toBe('reserved')
    expect(second.othersReserved()).toBe(512 * KiB)
    expect(first.othersReserved()).toBe(0)
    first.release()
    expect(second.othersReserved()).toBe(0)
    expect(ledger.reserved()).toBe(0)
  })

  test('a release counts once, and a released holding reserves nothing', () => {
    const ledger = makeUploadLedger(() => 1024 * KiB)
    const holding = opened(ledger.open({ address: undefined }))
    holding.reserve(100)
    holding.release()
    holding.release()
    expect(holding.reserve(100)).toBe('reserved')
    expect(ledger.reserved()).toBe(0)
  })

  test('an upload arriving alone is never refused by the spool cap', () => {
    const ledger = makeUploadLedger(() => 1024 * KiB)
    const video = opened(ledger.open({ address: '203.0.113.7', declared: 1536 * KiB }))
    expect(video.reserve(1280 * KiB)).toBe('reserved')
    expect(video.reserve(256 * KiB)).toBe('reserved')
  })

  test('past the cap a new upload is refused before its body, and the oldest keeps going', () => {
    const ledger = makeUploadLedger(() => 1024 * KiB)
    const video = opened(ledger.open({ address: '203.0.113.7' }))
    video.reserve(1280 * KiB)
    expect(ledger.open({ address: '203.0.113.8' })).toBe('spool-full')
    video.release()
    expect(typeof ledger.open({ address: '203.0.113.8' })).toBe('object')
  })

  test('a declared length that would pass the cap with the others is refused before its body', () => {
    const ledger = makeUploadLedger(() => 1024 * KiB)
    opened(ledger.open({ address: 'a' })).reserve(800 * KiB)
    expect(ledger.open({ address: 'b', declared: 300 * KiB })).toBe('spool-full')
    expect(typeof ledger.open({ address: 'b', declared: 200 * KiB })).toBe('object')
  })

  test('a newer upload whose slice would pass the cap is refused while it arrives', () => {
    const ledger = makeUploadLedger(() => 1024 * KiB)
    const older = opened(ledger.open({ address: 'a' }))
    const newer = opened(ledger.open({ address: 'b' }))
    older.reserve(900 * KiB)
    expect(newer.reserve(64 * KiB)).toBe('reserved')
    expect(newer.reserve(64 * KiB)).toBe('spool-full')
    // The oldest is never the one refused.
    expect(older.reserve(200 * KiB)).toBe('reserved')
  })

  test('one address holds at most eight uploads in progress; the ninth is refused, another address is not', () => {
    const ledger = makeUploadLedger(() => 1024 * 1024 * KiB)
    const eight = Array.from({ length: MAX_UPLOADS_PER_ADDRESS }, () =>
      opened(ledger.open({ address: '203.0.113.7' }))
    )
    expect(MAX_UPLOADS_PER_ADDRESS).toBe(8)
    expect(ledger.open({ address: '203.0.113.7' })).toBe('too-many')
    expect(typeof ledger.open({ address: '203.0.113.8' })).toBe('object')
    eight[0]?.release()
    expect(typeof ledger.open({ address: '203.0.113.7' })).toBe('object')
  })

  test('the per-address bound is judged before the spool cap (429 before 503)', () => {
    const ledger = makeUploadLedger(() => 1024 * KiB)
    const held = Array.from({ length: MAX_UPLOADS_PER_ADDRESS }, () =>
      opened(ledger.open({ address: 'a' }))
    )
    held[0]?.reserve(2048 * KiB)
    expect(ledger.open({ address: 'a' })).toBe('too-many')
    expect(ledger.open({ address: 'b' })).toBe('spool-full')
  })
})
