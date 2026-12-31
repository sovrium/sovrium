/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a window lists of the changes earlier windows made, when it opens.
 *
 * Each point kept since History has one line per change names its own line. A
 * version before that kept one point per request, under a name the
 * conversation's change cards carried: the first change of such a request takes
 * it as its way back, since nothing changed between the two; its other changes,
 * and a change whose point was lost, are listed with no way back. A point no
 * change is known for is not listed.
 */

import type { SavedCheckpoint } from './assist-checkpoints'
import type { HistoryEntry } from './assist-history'
import type { AppPoint } from './assist-history-app'
import type { StoredLine } from './assist-transcript'

/** The most lines of earlier windows a window lists: the newest. */
const EARLIER_LINES_MAX = 50

/** The lines earlier windows left, oldest first, and the way back of each that has one. */
interface EarlierHistory {
  readonly entries: readonly HistoryEntry[]
  readonly points: ReadonlyMap<string, AppPoint>
}

/** One line, with the point it goes back to when it has one. */
interface EarlierLine {
  readonly entry: Omit<HistoryEntry, 'canGoBack'>
  readonly point: SavedCheckpoint | undefined
}

/** A point as the app was then; one an older version saved holds the root file alone. */
const pointOf = (saved: SavedCheckpoint, rootFile: string): AppPoint => ({
  files: saved.files ?? { [rootFile]: saved.configText },
  made: saved.made ?? {},
  counts: saved.counts,
  took: saved.took,
})

/** The line of a point that names its own: its change, rename or going back. */
const ownLine = (saved: SavedCheckpoint): readonly EarlierLine[] =>
  saved.kind === undefined
    ? []
    : [
        {
          entry: {
            id: saved.id,
            at: saved.at,
            text: saved.text,
            kind: saved.kind,
            touchedData: saved.touchedData === true,
          },
          point: saved,
        },
      ]

const TEXT_MAX_LENGTH = 500

/** What an earlier window left: `saved` points, and the `conversation`'s change cards. */
export const earlierHistory = (
  saved: readonly SavedCheckpoint[],
  conversation: readonly StoredLine[],
  rootFile: string
): EarlierHistory => {
  const own = new Set(saved.filter(({ kind }) => kind !== undefined).map(({ id }) => id))
  const changes = conversation.filter(
    (line) =>
      line.type === 'change' &&
      typeof line.text === 'string' &&
      line.text.trim() !== '' &&
      !(line.changeId !== undefined && own.has(line.changeId))
  )
  const fromCards = changes.map((line, index): EarlierLine => {
    const isFirst =
      changes.findIndex(({ checkpointId }) => checkpointId === line.checkpointId) === index
    const point =
      line.checkpointId !== undefined && isFirst
        ? saved.find(({ id, kind }) => kind === undefined && id === line.checkpointId)
        : undefined
    return {
      entry: {
        id: point?.id ?? line.changeId ?? crypto.randomUUID(),
        at: line.at,
        text: (line.text ?? '').slice(0, TEXT_MAX_LENGTH),
        kind: 'change',
        touchedData: false,
      },
      point,
    }
  })
  const lines = [...saved.flatMap(ownLine), ...fromCards]
    .toSorted((a, b) => a.entry.at.localeCompare(b.entry.at))
    .slice(-EARLIER_LINES_MAX)
  return {
    entries: lines.map(({ entry, point }) => ({ ...entry, canGoBack: point !== undefined })),
    points: new Map(
      lines.flatMap(({ entry, point }) =>
        point === undefined ? [] : [[entry.id, pointOf(point, rootFile)] as const]
      )
    ),
  }
}
