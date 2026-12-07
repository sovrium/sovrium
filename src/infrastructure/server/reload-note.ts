/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The note `sovrium reload --message` leaves for the server, beside the lock.
 *
 * A signal carries no payload, so the note travels as a small file in the
 * directory the command found the lock in. It is private to one signal: the
 * command writes it with an exclusive create to a temporary name and renames
 * it into place, carrying the pid of the server it signals and the instant it
 * was written. The server takes it (reads and removes it) when it runs the
 * reload the signal asked for, believes it only when the pid is its own and it
 * is at most 120 seconds old (the command's own wait), and ignores a note it
 * cannot read. It uses the note for one thing: the label of the version that
 * reload records.
 */

import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { parseJsonRecord } from '@/domain/kernel/format/json-text'
import { getLockFilePath } from './lock-file'

/** How old a note may be and still be believed: the reload command's own wait. */
const NOTE_MAX_AGE_MS = 120_000

/** Where the note sits: beside the lock file. */
const notePath = (): string => join(dirname(getLockFilePath()), 'reload-request.json')

/**
 * Leave the reload's note for the server with process id `pid`; no note
 * removes any stale one.
 *
 * @public
 */
export const writeReloadNote = async (message: string | null, pid: number): Promise<void> => {
  const target = notePath()
  if (message === null) {
    await rm(target, { force: true })
    return
  }
  const temporary = `${target}.${String(process.pid)}.${Date.now().toString(36)}.tmp`
  await writeFile(temporary, JSON.stringify({ message, pid, at: Date.now() }), {
    encoding: 'utf-8',
    mode: 0o600,
    flag: 'wx',
  })
  await rename(temporary, target)
}

/**
 * The message a note carries for the server `pid` at `now`, or `null`: another
 * server's note, one older than 120 seconds, or one that cannot be read.
 *
 * @public
 */
export const parseReloadNote = (content: string, pid: number, now: number): string | null => {
  const note: { readonly message?: unknown; readonly pid?: unknown; readonly at?: unknown } =
    parseJsonRecord(content) ?? {}
  if (note.pid !== pid || typeof note.at !== 'number' || typeof note.message !== 'string') {
    return null
  }
  const age = now - note.at
  return age >= 0 && age <= NOTE_MAX_AGE_MS ? note.message : null
}

/**
 * Take the note a reload left for this process, removing it either way;
 * `null` when there is none this server may believe.
 *
 * @public
 */
export const takeReloadNote = async (): Promise<string | null> => {
  const path = notePath()
  const content = await readFile(path, 'utf-8').catch(() => undefined)
  if (content === undefined) return null
  await rm(path, { force: true })
  return parseReloadNote(content, process.pid, Date.now())
}
