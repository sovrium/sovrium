/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  cgroupMemoryLeft,
  heapSnapshotRefusalMessage,
  heapSnapshotVerdict,
  memoryLeftFor,
  parseMemorySize,
  vmStatAvailableBytes,
} from './heap-snapshot'

const MIB = 1024 * 1024

describe('heapSnapshotVerdict', () => {
  test('takes it when the memory left covers the heap', () => {
    expect(
      heapSnapshotVerdict({
        heapBytes: 80 * MIB,
        rssBytes: 200 * MIB,
        readLeftBytes: 80 * MIB,
        force: false,
      })
    ).toEqual({ take: true })
  })

  test('refuses when the memory left is smaller than the heap, with both figures', () => {
    expect(
      heapSnapshotVerdict({
        heapBytes: 80 * MIB,
        rssBytes: 200 * MIB,
        readLeftBytes: 79 * MIB,
        force: false,
      })
    ).toEqual({ take: false, heapBytes: 80 * MIB, leftBytes: 79 * MIB })
  })

  test('--force takes it whatever is left', () => {
    expect(
      heapSnapshotVerdict({
        heapBytes: 80 * MIB,
        rssBytes: 200 * MIB,
        readLeftBytes: 0,
        force: true,
      })
    ).toEqual({ take: true })
  })

  test('a stated limit below the resident memory leaves nothing, and refuses', () => {
    expect(
      heapSnapshotVerdict({
        heapBytes: 40 * MIB,
        rssBytes: 120 * MIB,
        readLeftBytes: 8000 * MIB,
        statedLimitBytes: 32 * MIB,
        force: false,
      })
    ).toEqual({ take: false, heapBytes: 40 * MIB, leftBytes: 0 })
  })

  test('takes it when no limit is known at all', () => {
    expect(
      heapSnapshotVerdict({
        heapBytes: 40 * MIB,
        rssBytes: 120 * MIB,
        readLeftBytes: undefined,
        force: false,
      })
    ).toEqual({ take: true })
  })
})

describe('memoryLeftFor', () => {
  test('the lower of what was read and what the stated limit leaves', () => {
    const base = { heapBytes: 1, rssBytes: 100 * MIB, force: false }
    expect(memoryLeftFor({ ...base, readLeftBytes: 50 * MIB, statedLimitBytes: 1000 * MIB })).toBe(
      50 * MIB
    )
    expect(memoryLeftFor({ ...base, readLeftBytes: 500 * MIB, statedLimitBytes: 200 * MIB })).toBe(
      100 * MIB
    )
    expect(memoryLeftFor({ ...base, readLeftBytes: undefined, statedLimitBytes: 150 * MIB })).toBe(
      50 * MIB
    )
  })
})

describe('heapSnapshotRefusalMessage', () => {
  test('names the heap, the memory left, the stated limit and --force', () => {
    const message = heapSnapshotRefusalMessage(
      { take: false, heapBytes: 84 * MIB, leftBytes: 0 },
      32 * MIB
    )
    expect(message).toContain('84 MB')
    expect(message).toContain('0 B')
    expect(message).toContain('32 MB')
    expect(message).toContain('--force')
  })
})

describe('cgroupMemoryLeft', () => {
  test('the lowest of memory.high and memory.max, less what the cgroup uses', () => {
    expect(cgroupMemoryLeft(['max', String(512 * MIB), String(400 * MIB)], String(300 * MIB))).toBe(
      100 * MIB
    )
  })

  test('no limit, or no usage, is no figure; a cgroup over its limit has nothing left', () => {
    expect(cgroupMemoryLeft(['max', undefined], String(MIB))).toBeUndefined()
    expect(cgroupMemoryLeft([String(MIB)], undefined)).toBeUndefined()
    expect(cgroupMemoryLeft([String(MIB)], String(2 * MIB))).toBe(0)
  })
})

describe('vmStatAvailableBytes', () => {
  test('free, speculative, inactive and purgeable pages times the page size', () => {
    const output = [
      'Mach Virtual Memory Statistics: (page size of 16384 bytes)',
      'Pages free:                                    100.',
      'Pages active:                                 9999.',
      'Pages inactive:                                200.',
      'Pages speculative:                              10.',
      'Pages purgeable:                                 5.',
    ].join('\n')
    expect(vmStatAvailableBytes(output)).toBe(315 * 16_384)
  })

  test('anything else is no figure', () => {
    expect(vmStatAvailableBytes('command not found')).toBeUndefined()
  })
})

describe('parseMemorySize', () => {
  test('reads binary units and plain bytes', () => {
    expect(parseMemorySize('32M')).toBe(32 * MIB)
    expect(parseMemorySize('2G')).toBe(2 * 1024 * MIB)
    expect(parseMemorySize('512MiB')).toBe(512 * MIB)
    expect(parseMemorySize('1.5g')).toBe(1536 * MIB)
    expect(parseMemorySize('1048576')).toBe(MIB)
  })

  test('refuses anything else', () => {
    expect(parseMemorySize('')).toBeUndefined()
    expect(parseMemorySize('lots')).toBeUndefined()
    expect(parseMemorySize('12X')).toBeUndefined()
    expect(parseMemorySize('0')).toBeUndefined()
    expect(parseMemorySize('-4M')).toBeUndefined()
  })
})
