/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the release checks found, kept under the running user's home
 * (`~/.sovrium/last-update-check`), so a server restarting in a loop asks once
 * a day and a restart knows what was found. A home that cannot be read or
 * written costs that memory across restarts, never the check.
 *
 * The file is one JSON object, every time in it epoch milliseconds:
 * - `checkedAt`: when the last check was made, answered or not;
 * - `current`: the engine version it was made for;
 * - `status` and `foundAt`: what stands and when it was found. `foundAt` is
 *   earlier than `checkedAt` when the last check did not answer. Both are
 *   absent when nothing stands, as while a first check is being made.
 *
 * Older shapes still read: `status` without `foundAt` was found by the check at
 * `checkedAt`, and a bare number is the time of the last check alone.
 */

import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { storedReleaseStatus } from '@/domain/kernel/identity/stored-release-status'
import type { ReleaseFinding } from '@/domain/kernel/identity/release-finding'

/**
 * The most of the kept check file read; a larger one is damaged or not ours,
 * and reads as no kept check. A kept check is a few kilobytes. The largest a
 * release host can cause (`ADVISORIES_MAX` advisories, every field at its
 * longest and escaped) is under 700 KB, so what was kept is always read back.
 */
const KEPT_CHECK_MAX_BYTES = 1024 * 1024

/** Where the last check is kept. Throws where the user has no home at all. */
export const keptReleaseCheckFile = (): string => join(homedir(), '.sovrium', 'last-update-check')

/** What the file holds: the last check's time, its version, and what stands. */
export interface KeptReleaseCheck {
  /** When the last check was made; undefined when the file holds no usable time. */
  readonly lastCheckAt: number | undefined
  readonly current: string | undefined
  /** What was found, dated from the check that found it, with no word on a later one. */
  readonly finding: ReleaseFinding | undefined
}

/**
 * The kept check file's text, or undefined when it is missing, unreadable, too
 * large or no ordinary file. A start waits on this read, so it is opened
 * without blocking: a named pipe in its place would otherwise hold the open
 * until something wrote to it.
 */
const readKeptText = async (checkFile: string): Promise<string | undefined> => {
  const flags = constants.O_RDONLY | constants.O_NONBLOCK
  const handle = await open(checkFile, flags).catch(() => undefined)
  if (handle === undefined) return undefined
  try {
    const stats = await handle.stat()
    if (!stats.isFile() || stats.size > KEPT_CHECK_MAX_BYTES) return undefined
    const buffer = Buffer.alloc(stats.size)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    return buffer.toString('utf8', 0, bytesRead)
  } catch {
    // A file that cannot be read (a permission refused, a disk error) is no kept check.
    return undefined
  } finally {
    await handle.close().catch(() => undefined)
  }
}

interface KeptFields {
  readonly checkedAt?: unknown
  readonly foundAt?: unknown
  readonly current?: unknown
  readonly status?: unknown
}

/** The fields of a kept check; a bare number is the time alone, as earlier releases kept it. */
const keptFieldsOf = (parsed: unknown): KeptFields => {
  if (typeof parsed === 'number') return { checkedAt: parsed }
  return typeof parsed === 'object' && parsed !== null ? (parsed as KeptFields) : {}
}

/**
 * A kept time when it is a past instant. A negative one, or one after `now`
 * (a damaged file, a clock set back), is no time at all: it would otherwise
 * hold the check off for as long as it stays in the future.
 */
const pastInstantOf = (value: unknown, now: number): number | undefined =>
  typeof value === 'number' && value >= 0 && value <= now ? value : undefined

/** The finding of a kept check, or undefined when it holds none that is well formed and dated. */
const keptFindingOf = (fields: KeptFields, now: number): ReleaseFinding | undefined => {
  const status = storedReleaseStatus(fields.status)
  const checkedAt = pastInstantOf(fields.foundAt ?? fields.checkedAt, now)
  return status === undefined || checkedAt === undefined ? undefined : { status, checkedAt }
}

/** The kept check, or undefined when there is none or it cannot be read. */
export const readKeptReleaseCheck = async (
  checkFile: string,
  now: number
): Promise<KeptReleaseCheck | undefined> => {
  const text = await readKeptText(checkFile)
  if (text === undefined) return undefined
  const fields = keptFieldsOf(parseJsonText(text))
  return {
    lastCheckAt: pastInstantOf(fields.checkedAt, now),
    current: typeof fields.current === 'string' ? fields.current : undefined,
    finding: keptFindingOf(fields, now),
  }
}

/**
 * Keep the last check's time and what stands. Written aside, then renamed over
 * the file, so a server stopped at any moment leaves the whole earlier file or
 * the whole new one. The file aside is always a new one under a name nobody can
 * guess: a link left in its place is never written through. Rejects when the
 * home cannot be written, leaving nothing behind.
 */
export const keepReleaseCheck = async (
  checkFile: string,
  kept: {
    readonly lastCheckAt: number
    readonly current: string
    readonly finding: ReleaseFinding | undefined
  }
): Promise<void> => {
  const { lastCheckAt, current, finding } = kept
  const standing =
    finding === undefined ? {} : { status: finding.status, foundAt: finding.checkedAt }
  await mkdir(dirname(checkFile), { recursive: true })
  const written = `${checkFile}.${randomUUID()}`
  try {
    const text = JSON.stringify({ checkedAt: lastCheckAt, current, ...standing })
    await writeFile(written, text, { flag: 'wx' })
    await rename(written, checkFile)
  } catch (cause) {
    await rm(written, { force: true }).catch(() => undefined)
    throw cause
  }
}
