/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The checkpoints made before each request, kept beside the app's transcript
 * (`assist-transcript.ts`) so they outlive the builder: History lists them
 * again once the window opens again, and a replayed change card goes back to
 * the one made before its request.
 *
 * One file per checkpoint, in the transcript's folder, never the app's,
 * readable by the person alone. A checkpoint is kept as long as a change entry
 * of the conversation names it: when the builder starts, every other one is
 * dropped.
 */

import { chmod, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseJsonText } from '@/domain/kernel/format/json-text'

/** One checkpoint as it is kept: how the app was before a request, and its records counted. */
export interface SavedCheckpoint {
  readonly id: string
  readonly at: string
  readonly text: string
  readonly configText: string
  readonly counts: Readonly<Record<string, number | null>>
}

/** The checkpoints of one app's window, kept across launches. */
export interface CheckpointStore {
  readonly save: (checkpoint: SavedCheckpoint) => Promise<void>
  /** Every checkpoint kept, oldest first. */
  readonly load: () => Promise<readonly SavedCheckpoint[]>
  /** Drop every checkpoint whose id is not in `kept`. */
  readonly keepOnly: (kept: ReadonlySet<string>) => Promise<void>
}

/** How History lists a checkpoint an earlier window kept: it can still be gone back to. */
export const EARLIER_CHECKPOINT = {
  kind: 'checkpoint',
  touchedData: false,
  canGoBack: true,
} as const

const FOLDER = 'checkpoints'

/** An id the store names a file after: a UUID, nothing that could leave the folder. */
const SAFE_ID = /^[0-9a-f-]{36}$/

const isSaved = (value: unknown): value is SavedCheckpoint => {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Readonly<Record<string, unknown>>
  return (
    typeof record['id'] === 'string' &&
    SAFE_ID.test(record['id']) &&
    typeof record['at'] === 'string' &&
    typeof record['text'] === 'string' &&
    typeof record['configText'] === 'string' &&
    typeof record['counts'] === 'object' &&
    record['counts'] !== null
  )
}

/** The store in the transcript's folder `dir`, made readable by the person alone. */
export const openCheckpointStore = async (dir: string): Promise<CheckpointStore> => {
  const folder = join(dir, FOLDER)
  await mkdir(folder, { recursive: true, mode: 0o700 })
  await chmod(folder, 0o700)
  const names = async (): Promise<readonly string[]> =>
    (await readdir(folder).catch(() => [])).filter((name) => name.endsWith('.json'))
  return {
    save: async (checkpoint) => {
      if (!SAFE_ID.test(checkpoint.id)) return
      const path = join(folder, `${checkpoint.id}.json`)
      await writeFile(path, JSON.stringify(checkpoint), { encoding: 'utf-8', mode: 0o600 })
      await chmod(path, 0o600)
    },
    load: async () => {
      const read = await Promise.all(
        (await names()).map(async (name) =>
          parseJsonText(await readFile(join(folder, name), 'utf-8').catch(() => ''))
        )
      )
      return read.filter(isSaved).toSorted((a, b) => a.at.localeCompare(b.at))
    },
    keepOnly: async (kept) => {
      await Promise.all(
        (await names())
          .filter((name) => !kept.has(name.slice(0, -'.json'.length)))
          .map(async (name) => rm(join(folder, name), { force: true }))
      )
    },
  }
}
