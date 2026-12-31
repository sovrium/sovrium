/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The arithmetic of `instance/hostResources`: what a `statfs` answer, the
 * machine's memory and CPU figures and the cgroup v2 limits on the process's
 * own path become in the step's output. Pure: the reads happen in
 * infrastructure, and whatever they found is handed here as text and numbers.
 */

/** Whose limit a memory or CPU figure is. */
export type HostFigureScope = 'cgroup' | 'machine'

/** What one `statfs` answers, in blocks of `bsize` bytes. */
export interface FilesystemCounts {
  readonly blocks: number
  readonly bsize: number
  /** Free blocks, the ones only the superuser may write included. */
  readonly bfree: number
  /** Free blocks an ordinary process may write. */
  readonly bavail: number
}

export interface DiskFigures {
  readonly totalBytes: number
  readonly freeBytes: number
  readonly usedBytes: number
  readonly usedPercent: number
}

/**
 * The memory figures. `availableBytes`, `usedBytes` and `usedPercent` are `null`
 * when a limit applies but what this instance uses under it could not be read:
 * the machine's free memory says nothing about what is left under the limit.
 */
export interface MemoryFigures {
  readonly scope: HostFigureScope
  readonly totalBytes: number
  readonly availableBytes: number | null
  readonly usedBytes: number | null
  readonly usedPercent: number | null
}

export interface CpuFigures {
  readonly scope: HostFigureScope
  readonly count: number
}

/** `part / whole` as a percentage to one decimal; 0 when the whole is 0. */
export const percentOf = (part: number, whole: number): number =>
  whole <= 0 ? 0 : Math.round((part / whole) * 1000) / 10

/**
 * A filesystem's figures as `df` reports them: `freeBytes` is what an ordinary
 * process may still write, and `usedPercent` is used over used plus that, so a
 * disk whose reserved blocks are all that is left reads 100.
 */
export const diskFiguresOf = (counts: FilesystemCounts): DiskFigures => {
  const totalBytes = counts.blocks * counts.bsize
  const freeBytes = counts.bavail * counts.bsize
  const usedBytes = Math.max(0, (counts.blocks - counts.bfree) * counts.bsize)
  return {
    totalBytes,
    freeBytes,
    usedBytes,
    usedPercent: percentOf(usedBytes, usedBytes + freeBytes),
  }
}

/**
 * The process's cgroup v2 path, relative to the hierarchy's root, from the
 * text of `/proc/self/cgroup`: the `0::<path>` line. `undefined` when there is
 * none (cgroup v1 only, or no cgroup at all); `''` for the root cgroup.
 */
export const cgroupPathOf = (procSelfCgroup: string): string | undefined => {
  const line = procSelfCgroup.split('\n').find((entry) => entry.startsWith('0::'))
  return line === undefined ? undefined : line.slice(3).trim()
}

/**
 * The cgroup directories a limit may sit on, as paths below `root`: the
 * process's own leaf first, then each parent, then `root` itself. None when
 * the path climbs out of the visible hierarchy (`/../..`, a process outside its
 * cgroup namespace's root): no directory under `root` is then on its path, and
 * reading one would answer a limit that is not this instance's.
 */
export const cgroupDirsOf = (relativePath: string, root: string): readonly string[] => {
  const parts = relativePath.split('/').filter((part) => part !== '' && part !== '.')
  if (parts.includes('..')) return []
  return [
    ...parts.map((_, index) => [root, ...parts.slice(0, parts.length - index)].join('/')),
    root,
  ]
}

/** A `memory.max` value in bytes, or `undefined` for `max` (no limit) or anything unreadable. */
export const memoryMaxOf = (text: string | undefined): number | undefined => {
  const value = text?.trim() ?? ''
  return /^\d+$/.test(value) ? Number(value) : undefined
}

/** A `cpu.max` value (`<quota> <period>`) as a CPU count, or `undefined` when no quota is set. */
export const cpuMaxOf = (text: string | undefined): number | undefined => {
  const [quota, period] = (text?.trim() ?? '').split(/\s+/)
  if (quota === undefined || period === undefined) return undefined
  if (!/^\d+$/.test(quota) || !/^\d+$/.test(period) || Number(period) === 0) return undefined
  return Number(quota) / Number(period)
}

/** A `/proc/meminfo` line (`MemTotal`, `MemAvailable`) in bytes, or `undefined`. */
export const memInfoBytesOf = (memInfo: string, key: string): number | undefined => {
  const match = new RegExp(`^${key}:\\s+(\\d+) kB`, 'm').exec(memInfo)
  return match?.[1] === undefined ? undefined : Number(match[1]) * 1024
}

/** The smallest of `limits`, or `undefined` when there are none. */
const smallest = (limits: readonly (number | undefined)[]): number | undefined => {
  const numbers = limits.filter((limit): limit is number => limit !== undefined)
  return numbers.length === 0 ? undefined : Math.min(...numbers)
}

/** The memory one cgroup directory sets and the CPU quota it sets, as their files read. */
export interface CgroupLimitFiles {
  readonly memoryMax?: string | undefined
  readonly cpuMax?: string | undefined
}

/** A figure the report could not measure: `null` on the wire, never a dropped key. */
// eslint-disable-next-line unicorn/no-null -- the report's contract: an unmeasured figure is `null`, which JSON keeps and `undefined` would drop
const NOT_MEASURED = null

/** `total`, `available` and what they imply, with `scope`. */
const memoryOf = (scope: HostFigureScope, total: number, available: number): MemoryFigures => {
  const availableBytes = Math.min(total, Math.max(0, available))
  const usedBytes = total - availableBytes
  return {
    scope,
    totalBytes: total,
    availableBytes,
    usedBytes,
    usedPercent: percentOf(usedBytes, total),
  }
}

/**
 * This instance's memory: the smallest `memory.max` on its cgroup path when it
 * is below the machine's total, available being that limit less what the
 * process's own cgroup uses (`memory.current`) — or, when that cannot be read,
 * the limit alone, with the figures that depend on it `null`; the machine's
 * figures otherwise.
 */
export const memoryFiguresOf = (input: {
  readonly machineTotal: number
  readonly machineAvailable: number
  readonly cgroup?: readonly CgroupLimitFiles[]
  readonly leafMemoryCurrent?: string | undefined
}): MemoryFigures => {
  const limit = smallest((input.cgroup ?? []).map((dir) => memoryMaxOf(dir.memoryMax)))
  if (limit === undefined || limit >= input.machineTotal) {
    return memoryOf('machine', input.machineTotal, input.machineAvailable)
  }
  const current = memoryMaxOf(input.leafMemoryCurrent)
  return current === undefined
    ? {
        scope: 'cgroup',
        totalBytes: limit,
        availableBytes: NOT_MEASURED,
        usedBytes: NOT_MEASURED,
        usedPercent: NOT_MEASURED,
      }
    : memoryOf('cgroup', limit, limit - current)
}

/** Whether the memory figures lack what this instance uses (a limit whose usage could not be read). */
export const memoryUsageUnread = (memory: MemoryFigures): boolean => memory.usedBytes === null

/**
 * This instance's CPUs: the smallest `cpu.max` quota on its cgroup path when it
 * is below the CPUs the process may run on, which a quota can make fractional;
 * the machine's count otherwise.
 */
export const cpuFiguresOf = (input: {
  readonly machineCount: number
  readonly cgroup?: readonly CgroupLimitFiles[]
}): CpuFigures => {
  const limit = smallest((input.cgroup ?? []).map((dir) => cpuMaxOf(dir.cpuMax)))
  return limit !== undefined && limit < input.machineCount
    ? { scope: 'cgroup', count: limit }
    : { scope: 'machine', count: input.machineCount }
}
