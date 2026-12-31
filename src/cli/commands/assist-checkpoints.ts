/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How the app was before each change, kept beside the app's transcript
 * (`assist-transcript.ts`) so it outlives the builder: History lists the change
 * again once the window opens again, with its way back.
 *
 * One file per change, in the transcript's folder, never the app's, readable by
 * the person alone; the values the change took from the app's records are kept
 * in a second one beside it. Both are written just before the app's files, marked
 * unfinished, and the change's line replaces them once it is over: a builder
 * that ends in between leaves the way back. When the builder starts, the files no line of
 * History goes back to are dropped, and so is every one older than the
 * conversation is kept.
 */

import { chmod, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { KEEP_MS } from './assist-transcript'
import type { TakenDetail, ValuesCopy } from './app-prelude-dropped-data'

/** How the app was before one change, as it is kept, with the line History lists it on. */
export interface SavedCheckpoint {
  /** The line's id: the change's own; in one an earlier version saved, a request's. */
  readonly id: string
  readonly at: string
  readonly text: string
  /** What the line is; absent from one an earlier version saved before a whole request. */
  readonly kind?: 'change' | 'restore' | undefined
  readonly touchedData?: boolean | undefined
  /** The root file's text: all that one of an earlier version holds. */
  readonly configText: string
  /** Every file of the app's own, by its path in the project. */
  readonly files?: Readonly<Record<string, string>> | undefined
  /** The files requests had created by then, by path; absent from one an earlier version saved. */
  readonly made?: Readonly<Record<string, string>> | undefined
  readonly counts: Readonly<Record<string, number | null>>
  /** What the change took from the app's records; absent from one an earlier version saved. */
  readonly took?: readonly TakenDetail[] | undefined
  /**
   * Set just before the files of the change are written, until its line replaces
   * this: `text` is then the line a going back goes back on, or nothing.
   */
  readonly unfinished?: true | undefined
}

/** The checkpoints of one app's window, kept across launches. */
export interface CheckpointStore {
  readonly save: (checkpoint: SavedCheckpoint) => Promise<void>
  /** Keep the values the change of the line `id` took, in place of those kept before. */
  readonly saveValues: (id: string, copies: readonly ValuesCopy[]) => Promise<void>
  /** The values kept beside the line `id`; none when there are none, or they cannot be read. */
  readonly values: (id: string) => Promise<readonly ValuesCopy[]>
  /** Drop the line `id`, and its values. */
  readonly drop: (id: string) => Promise<void>
  /** Every checkpoint kept and not too old, oldest first. */
  readonly load: () => Promise<readonly SavedCheckpoint[]>
  /** Drop every checkpoint whose id is not in `kept`, and its values. */
  readonly keepOnly: (kept: ReadonlySet<string>) => Promise<void>
}

const FOLDER = 'checkpoints'

/** An id the store names a file after: a UUID, nothing that could leave the folder. */
const SAFE_ID = /^[0-9a-f-]{36}$/

/** What the name of a checkpoint's own file ends with, and that of its values. */
const LINE_FILE = '.json'
const VALUES_FILE = '.values.json'

/** What the name of a file still being written ends with. */
const PART_FILE = '.part'

/** Whether `value` maps names to texts. */
const holdsTexts = (value: unknown): boolean =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every((text) => typeof text === 'string')

const isTaken = (value: unknown): value is TakenDetail => {
  if (!isRecord(value)) return false
  const { table, column, what, count, shape } = value
  return (
    [table, column, what].every((text) => typeof text === 'string') &&
    (count === null || typeof count === 'number') &&
    isRecord(shape)
  )
}

/** Whether `value` is what a change took: absent from a checkpoint an earlier version saved. */
const isTook = (value: unknown): boolean =>
  value === undefined || (Array.isArray(value) && value.every(isTaken))

const isCopy = (value: unknown): value is ValuesCopy =>
  isRecord(value) &&
  typeof value['table'] === 'string' &&
  typeof value['column'] === 'string' &&
  Array.isArray(value['rows']) &&
  value['rows'].every(isRecord)

/** Whether `value` is a checkpoint's files, or its created ones: absent from one an earlier version saved. */
const isFiles = (value: unknown): boolean => value === undefined || holdsTexts(value)

/** The parts of a checkpoint that are text. */
const TEXTS = ['id', 'at', 'text', 'configText'] as const

/** What a kept line may be; none in one an earlier version saved. */
const KINDS: ReadonlySet<unknown> = new Set([undefined, 'change', 'restore'])

/** What the mark of an unfinished one may be; none in every other. */
const MARKS: ReadonlySet<unknown> = new Set([undefined, true])

const isSaved = (value: unknown): value is SavedCheckpoint => {
  if (!isRecord(value)) return false
  const record = value
  return (
    TEXTS.every((key) => typeof record[key] === 'string') &&
    SAFE_ID.test(String(record['id'])) &&
    isFiles(record['files']) &&
    isFiles(record['made']) &&
    isTook(record['took']) &&
    KINDS.has(record['kind']) &&
    MARKS.has(record['unfinished']) &&
    typeof record['counts'] === 'object' &&
    record['counts'] !== null
  )
}

/** The files of the store's `folder`, readable by the person alone. */
const filesOf = (folder: string) => {
  const makeFolder = async (): Promise<void> => {
    await mkdir(folder, { recursive: true, mode: 0o700 })
    await chmod(folder, 0o700)
  }
  const names = async (): Promise<readonly string[]> => readdir(folder).catch(() => [])
  const write = async (name: string, content: unknown): Promise<void> => {
    // Made again when it went away since: a request is not lost for want of it.
    await makeFolder()
    // Renamed into place: ended here, the builder leaves what the file held before.
    const part = join(folder, `${name}${PART_FILE}`)
    await writeFile(part, JSON.stringify(content), { encoding: 'utf-8', mode: 0o600 })
    await chmod(part, 0o600)
    await rename(part, join(folder, name))
  }
  const remove = async (name: string): Promise<void> => rm(join(folder, name), { force: true })
  const read = async (name: string): Promise<unknown> =>
    parseJsonText(await readFile(join(folder, name), 'utf-8').catch(() => ''))
  return { makeFolder, names, write, remove, read }
}

/** The store in the transcript's folder `dir`, made readable by the person alone. */
export const openCheckpointStore = async (dir: string, now: number): Promise<CheckpointStore> => {
  const { makeFolder, names, write, remove, read } = filesOf(join(dir, FOLDER))
  await makeFolder()
  return {
    save: async (checkpoint) => {
      if (SAFE_ID.test(checkpoint.id)) await write(`${checkpoint.id}${LINE_FILE}`, checkpoint)
    },
    saveValues: async (id, copies) => {
      if (!SAFE_ID.test(id)) return
      const kept = copies.filter(({ rows }) => rows.length > 0)
      if (kept.length > 0) await write(`${id}${VALUES_FILE}`, kept)
      else await remove(`${id}${VALUES_FILE}`)
    },
    values: async (id) => {
      const copies = SAFE_ID.test(id) ? await read(`${id}${VALUES_FILE}`) : undefined
      return Array.isArray(copies) ? copies.filter(isCopy) : []
    },
    drop: async (id) => {
      if (!SAFE_ID.test(id)) return
      await remove(`${id}${LINE_FILE}`)
      await remove(`${id}${VALUES_FILE}`)
    },
    load: async () => {
      const lines = (await names()).filter(
        (name) => name.endsWith(LINE_FILE) && !name.endsWith(VALUES_FILE)
      )
      return (await Promise.all(lines.map(read)))
        .filter(isSaved)
        .filter(({ at }) => now - Date.parse(at) < KEEP_MS)
        .toSorted((a, b) => a.at.localeCompare(b.at))
    },
    keepOnly: async (kept) => {
      await Promise.all(
        (await names())
          .filter((name) => /\.(json|part)$/.test(name))
          .filter((name) => name.endsWith(PART_FILE) || !kept.has(name.slice(0, name.indexOf('.'))))
          .map(remove)
      )
    },
  }
}
