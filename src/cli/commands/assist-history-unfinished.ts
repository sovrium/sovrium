/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a change is about to take is written down before it is taken: just
 * before the app's files, the way back to how the app was and the copy of the
 * values, under the id of the line the change will have. That line replaces
 * them once it is over, so whenever Sovrium ends in between, the next window
 * finds the way back.
 *
 * One found unfinished is compared with the app: files that are still what they
 * were mean that nothing was done, and it is dropped; else it is a line like
 * another, whose words say that it did not finish.
 */

import { logError } from '@/infrastructure/logging/logger'
import { stoppedOnTheWayWords, unfinishedChangeWords } from './assist-going-back-words'
import { readApp, rootFileOf, type AppPoint } from './assist-history-app'
import { pathsToPutBack, type AppFiles } from './assist-history-files'
import type { TakenByWrite } from './app-prelude-dropped-data'
import type { CheckpointStore, SavedCheckpoint } from './assist-checkpoints'
import type { BuilderLocale } from './assist-provider'
import type { ServedApp } from './mcp-apps-list'

/** A change or a going back about to write its files. */
export interface StartedLine {
  /** The id its line will have. */
  readonly id: string
  readonly kind: 'change' | 'restore'
  /** The line a going back goes back on; nothing for a change, whose words come after it. */
  readonly quoted: string
  readonly touchedData: boolean
  readonly before: AppPoint
}

/** Whether the app has every file it had, and no other. */
const sameFiles = (before: AppFiles, now: AppFiles): boolean =>
  pathsToPutBack(before, now).length === 0 && pathsToPutBack(now, before).length === 0

/** The app's files now; nothing when it cannot be read. */
const filesNow = async (app: ServedApp): Promise<AppFiles | undefined> =>
  (await readApp(app))?.files

/** Keep the way back of `started` and what it takes, before anything of it is written. */
export const keepStarted = async (
  app: ServedApp,
  store: CheckpointStore | undefined,
  { id, kind, quoted, touchedData, before }: StartedLine,
  { took, copies }: TakenByWrite
): Promise<void> => {
  const at = new Date().toISOString()
  const configText = before.files[rootFileOf(app)] ?? ''
  try {
    await store?.saveValues(id, copies)
    await store?.save({
      ...{ id, at, kind, text: quoted, touchedData, configText },
      ...before,
      took,
      unfinished: true,
    })
  } catch (cause) {
    // The change goes on: its line keeps its way back once it is made.
    logError('[assist] the way back could not be kept before the change', cause)
  }
}

/**
 * Drop what was kept for a change that has no line. When the app did not stay
 * as it was all the same, it is left for the next window to list.
 */
export const dropStarted = async (
  app: ServedApp,
  store: CheckpointStore | undefined,
  id: string,
  before: AppPoint
): Promise<void> => {
  const now = await filesNow(app)
  if (now === undefined || !sameFiles(before.files, now)) return
  try {
    await store?.drop(id)
  } catch (cause) {
    logError('[assist] the way back of a change that was not made could not be dropped', cause)
  }
}

const wordsOf = (locale: BuilderLocale, { kind, text, took }: SavedCheckpoint): string =>
  kind === 'restore'
    ? stoppedOnTheWayWords(locale, text)
    : unfinishedChangeWords(locale, took ?? [])

/**
 * The points of `saved` a window lists: each one left unfinished is dropped when
 * nothing of it was done, else kept as the line it now is, in the window's
 * language.
 */
export const settleUnfinished = async (
  app: ServedApp,
  store: CheckpointStore,
  locale: BuilderLocale,
  saved: readonly SavedCheckpoint[]
): Promise<readonly SavedCheckpoint[]> => {
  if (saved.every(({ unfinished }) => unfinished === undefined)) return saved
  const now = await filesNow(app)
  const settled = await Promise.all(
    saved.map(async (each): Promise<readonly SavedCheckpoint[]> => {
      const { unfinished, ...line } = each
      if (unfinished === undefined) return [each]
      if (now !== undefined && sameFiles(line.files ?? {}, now)) return []
      const listed = { ...line, text: wordsOf(locale, line) }
      // Kept as listed, or once gone back on it would be taken for one that did nothing.
      await store.save(listed).catch((cause: unknown) => {
        logError('[assist] a change that did not finish could not be kept as a line', cause)
      })
      return [listed]
    })
  )
  return settled.flat()
}
