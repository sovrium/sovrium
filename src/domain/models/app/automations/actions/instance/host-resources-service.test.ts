/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  cgroupDirsOf,
  cgroupPathOf,
  cpuFiguresOf,
  cpuMaxOf,
  diskFiguresOf,
  memInfoBytesOf,
  memoryFiguresOf,
  memoryUsageUnread,
  memoryMaxOf,
  percentOf,
} from './host-resources-service'

const GIB = 1024 * 1024 * 1024

describe('percentOf', () => {
  test('rounds to one decimal and answers 0 for an empty whole', () => {
    expect(percentOf(1, 3)).toBe(33.3)
    expect(percentOf(2, 3)).toBe(66.7)
    expect(percentOf(5, 0)).toBe(0)
  })
})

describe('diskFiguresOf', () => {
  test('computes the figures df reports, reserved blocks excluded from free space', () => {
    // 1000 blocks of 4 KiB; 400 free of which 350 an ordinary process may write
    expect(diskFiguresOf({ blocks: 1000, bsize: 4096, bfree: 400, bavail: 350 })).toEqual({
      totalBytes: 4_096_000,
      freeBytes: 1_433_600,
      usedBytes: 2_457_600,
      usedPercent: 63.2,
    })
  })

  test('an empty filesystem reads 0 percent', () => {
    expect(diskFiguresOf({ blocks: 0, bsize: 4096, bfree: 0, bavail: 0 }).usedPercent).toBe(0)
  })
})

describe('cgroupPathOf and cgroupDirsOf', () => {
  test('reads the cgroup v2 line and walks from the leaf to the root', () => {
    const path = cgroupPathOf('12:cpu:/legacy\n0::/system.slice/app.service\n')
    expect(path).toBe('/system.slice/app.service')
    expect(cgroupDirsOf(path ?? '', '/sys/fs/cgroup')).toEqual([
      '/sys/fs/cgroup/system.slice/app.service',
      '/sys/fs/cgroup/system.slice',
      '/sys/fs/cgroup',
    ])
  })

  test('cgroup v1 only has no v2 path, and the root cgroup is the root alone', () => {
    expect(cgroupPathOf('12:memory:/docker/abc\n')).toBeUndefined()
    expect(cgroupDirsOf(cgroupPathOf('0::/\n') ?? '', '/sys/fs/cgroup')).toEqual(['/sys/fs/cgroup'])
  })

  test('a path outside the visible hierarchy reads no directory, so the machine figures answer', () => {
    expect(cgroupDirsOf('/../../system.slice/other.service', '/sys/fs/cgroup')).toEqual([])
    expect(cgroupDirsOf('/./app.service', '/sys/fs/cgroup')).toEqual([
      '/sys/fs/cgroup/app.service',
      '/sys/fs/cgroup',
    ])
  })
})

describe('limit files', () => {
  test('memory.max reads bytes, and max or garbage as no limit', () => {
    expect(memoryMaxOf('536870912\n')).toBe(536_870_912)
    expect(memoryMaxOf('max')).toBeUndefined()
    expect(memoryMaxOf(undefined)).toBeUndefined()
  })

  test('cpu.max reads quota over period, and max as no quota', () => {
    expect(cpuMaxOf('150000 100000')).toBe(1.5)
    expect(cpuMaxOf('max 100000')).toBeUndefined()
    expect(cpuMaxOf('100000 0')).toBeUndefined()
    expect(cpuMaxOf(undefined)).toBeUndefined()
  })

  test('meminfo lines are read in bytes', () => {
    const memInfo = 'MemTotal:       16384000 kB\nMemFree: 1000 kB\nMemAvailable:    8192000 kB\n'
    expect(memInfoBytesOf(memInfo, 'MemTotal')).toBe(16_384_000 * 1024)
    expect(memInfoBytesOf(memInfo, 'MemAvailable')).toBe(8_192_000 * 1024)
    expect(memInfoBytesOf(memInfo, 'SwapTotal')).toBeUndefined()
  })
})

describe('memoryFiguresOf', () => {
  test('the smallest limit below the machine wins, less what the leaf uses', () => {
    expect(
      memoryFiguresOf({
        machineTotal: 16 * GIB,
        machineAvailable: 10 * GIB,
        cgroup: [
          { memoryMax: 'max' },
          { memoryMax: String(2 * GIB) },
          { memoryMax: String(4 * GIB) },
        ],
        leafMemoryCurrent: String(GIB / 2),
      })
    ).toEqual({
      scope: 'cgroup',
      totalBytes: 2 * GIB,
      availableBytes: 1.5 * GIB,
      usedBytes: GIB / 2,
      usedPercent: 25,
    })
  })

  test('a limit at or above the machine is the machine', () => {
    expect(
      memoryFiguresOf({
        machineTotal: 8 * GIB,
        machineAvailable: 6 * GIB,
        cgroup: [{ memoryMax: String(32 * GIB) }],
        leafMemoryCurrent: String(GIB),
      })
    ).toEqual({
      scope: 'machine',
      totalBytes: 8 * GIB,
      availableBytes: 6 * GIB,
      usedBytes: 2 * GIB,
      usedPercent: 25,
    })
  })

  test('available never goes below zero', () => {
    const over = memoryFiguresOf({
      machineTotal: 8 * GIB,
      machineAvailable: 6 * GIB,
      cgroup: [{ memoryMax: String(GIB) }],
      leafMemoryCurrent: String(2 * GIB),
    })
    expect(over.availableBytes).toBe(0)
    expect(over.usedPercent).toBe(100)
    expect(memoryUsageUnread(over)).toBe(false)
  })

  test('a limit whose usage cannot be read keeps the limit and leaves the rest null', () => {
    const unread = memoryFiguresOf({
      machineTotal: 32 * GIB,
      machineAvailable: 30 * GIB,
      cgroup: [{ memoryMax: String(2 * GIB) }],
      leafMemoryCurrent: 'unreadable',
    })
    expect(unread).toEqual({
      scope: 'cgroup',
      totalBytes: 2 * GIB,
      availableBytes: null,
      usedBytes: null,
      usedPercent: null,
    })
    expect(memoryUsageUnread(unread)).toBe(true)
    const absent = memoryFiguresOf({
      machineTotal: 32 * GIB,
      machineAvailable: 30 * GIB,
      cgroup: [{ memoryMax: String(2 * GIB) }],
    })
    expect(absent).toEqual(unread)
  })
})

describe('cpuFiguresOf', () => {
  test('the smallest quota below the machine wins, and may be fractional', () => {
    expect(
      cpuFiguresOf({
        machineCount: 8,
        cgroup: [{ cpuMax: 'max 100000' }, { cpuMax: '50000 100000' }],
      })
    ).toEqual({ scope: 'cgroup', count: 0.5 })
  })

  test('no quota, or a quota above the machine, is the machine', () => {
    expect(cpuFiguresOf({ machineCount: 4 })).toEqual({ scope: 'machine', count: 4 })
    expect(cpuFiguresOf({ machineCount: 4, cgroup: [{ cpuMax: '800000 100000' }] })).toEqual({
      scope: 'machine',
      count: 4,
    })
  })
})
