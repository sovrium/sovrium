/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { formatByteCount } from '@/domain/kernel/format/byte-format'

/**
 * Whether a running server may take a heap snapshot now.
 *
 * Writing a snapshot can need as much memory again as the heap holds, so a
 * server with less memory left under its limit than its heap risks being
 * stopped by its supervisor halfway through. The rule: refuse when the memory
 * left is smaller than the heap, unless the operator forces it.
 *
 * The memory left is what the server read (the cgroup's limit less what the
 * cgroup uses on Linux, the machine's available memory elsewhere), lowered by
 * a limit the operator states (`--memory-limit`) when that one leaves less:
 * a stated limit leaves that limit less the server's resident memory, never
 * below zero.
 */

/** What the server measured, and what the operator asked for. */
export interface HeapSnapshotRequestFigures {
  /** The heap the snapshot would walk, in bytes. */
  readonly heapBytes: number
  /** The server's resident memory, in bytes. */
  readonly rssBytes: number
  /** The memory left under the limit the server read, in bytes; `undefined` when it read none. */
  readonly readLeftBytes: number | undefined
  /** The limit the operator stated, in bytes, if any. */
  readonly statedLimitBytes?: number | undefined
  /** Take it whatever is left. */
  readonly force: boolean
}

/** The verdict: take it, or refuse with the two figures that decided. */
export type HeapSnapshotVerdict =
  | { readonly take: true }
  | { readonly take: false; readonly heapBytes: number; readonly leftBytes: number }

/** The memory left for the snapshot, or `undefined` when no limit is known at all. */
export const memoryLeftFor = (figures: HeapSnapshotRequestFigures): number | undefined => {
  const stated =
    figures.statedLimitBytes === undefined
      ? undefined
      : Math.max(0, figures.statedLimitBytes - figures.rssBytes)
  const candidates = [figures.readLeftBytes, stated].filter(
    (left): left is number => left !== undefined
  )
  return candidates.length === 0 ? undefined : Math.max(0, Math.min(...candidates))
}

/** Take the snapshot, or refuse: refused when the memory left is smaller than the heap, unless forced. */
export const heapSnapshotVerdict = (figures: HeapSnapshotRequestFigures): HeapSnapshotVerdict => {
  const left = memoryLeftFor(figures)
  if (figures.force || left === undefined || left >= figures.heapBytes) return { take: true }
  return { take: false, heapBytes: figures.heapBytes, leftBytes: left }
}

/** The sentence a refusal prints and logs: both figures, and how to take it anyway. */
export const heapSnapshotRefusalMessage = (
  verdict: Extract<HeapSnapshotVerdict, { readonly take: false }>,
  statedLimitBytes?: number
): string => {
  const under =
    statedLimitBytes === undefined ? '' : ` under the ${formatByteCount(statedLimitBytes)} limit`
  return `No heap snapshot taken: the heap holds ${formatByteCount(verdict.heapBytes)} and only ${formatByteCount(verdict.leftBytes)} of memory is left${under}, so writing it could get the server stopped. Run it again with --force to take it anyway.`
}

/**
 * The memory left under a cgroup's limits: the lowest `memory.high` or
 * `memory.max` on the process's cgroup path, less the leaf's `memory.current`;
 * `undefined` when no limit is set or the usage cannot be read. `limits` are
 * the files' texts (`max` is no limit).
 */
export const cgroupMemoryLeft = (
  limits: readonly (string | undefined)[],
  current: string | undefined
): number | undefined => {
  const numbers = limits
    .map((text) => text?.trim() ?? '')
    .filter((text) => /^\d+$/.test(text))
    .map(Number)
  const used = /^\d+$/.test(current?.trim() ?? '') ? Number(current?.trim()) : undefined
  if (numbers.length === 0 || used === undefined) return undefined
  return Math.max(0, Math.min(...numbers) - used)
}

/**
 * The memory macOS can hand out without swapping, from `vm_stat`'s output:
 * free, speculative, inactive and purgeable pages, times the page size. The
 * free pages alone would read a few hundred megabytes on a machine with
 * gigabytes to reclaim. `undefined` when the output is not `vm_stat`'s.
 */
export const vmStatAvailableBytes = (output: string): number | undefined => {
  const pageSize = /page size of (\d+) bytes/.exec(output)?.[1]
  if (pageSize === undefined) return undefined
  const pages = ['free', 'speculative', 'inactive', 'purgeable']
    .map((kind) => new RegExp(`^Pages ${kind}:\\s+(\\d+)`, 'm').exec(output)?.[1])
    .map((count) => Number(count ?? 0))
    .reduce((sum, count) => sum + count, 0)
  return pages * Number(pageSize)
}

const SIZE_UNITS: Readonly<Record<string, number>> = {
  '': 1,
  b: 1,
  k: 1024,
  kb: 1024,
  kib: 1024,
  m: 1024 ** 2,
  mb: 1024 ** 2,
  mib: 1024 ** 2,
  g: 1024 ** 3,
  gb: 1024 ** 3,
  gib: 1024 ** 3,
  t: 1024 ** 4,
  tb: 1024 ** 4,
  tib: 1024 ** 4,
}

/**
 * A memory size as an operator writes it (`512M`, `2G`, `1.5GiB`, or a plain
 * byte count), in bytes; `undefined` when it is not one. Units are binary, as
 * systemd's `MemoryMax=` reads them.
 */
export const parseMemorySize = (text: string): number | undefined => {
  const match = /^\s*(\d+(?:\.\d+)?)\s*([a-z]*)\s*$/i.exec(text)
  if (match === null) return undefined
  const unit = SIZE_UNITS[(match[2] ?? '').toLowerCase()]
  if (unit === undefined) return undefined
  const bytes = Math.floor(Number(match[1]) * unit)
  return bytes > 0 ? bytes : undefined
}
