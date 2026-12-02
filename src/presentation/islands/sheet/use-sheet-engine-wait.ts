/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The batches a sheet's document hook holds while the editor's engine chunk
 * loads (`use-sheet-document.ts`): queued in order under `Saving…`, given back
 * to `submit` once it has loaded, kept when the load fails; and those of them
 * drawn as typed meanwhile.
 */

import { useState } from 'react'
import { loadSheetEngine, type Batch } from './sheet-edits'
import { engineQueueOf, writesIntoWaitingMerge } from './sheet-engine-queue'
import { saveStatusAfter, type SaveStatus } from './sheet-save-status'
import type { SheetWords } from './sheet-words'
import type { Answered } from './use-sheet-document'

/** A batch waiting for the engine chunk, with who hears its answer. */
export interface Waiting {
  readonly operations: Batch
  readonly answered?: Answered | undefined
}

/** What the document hook keeps of the batches waiting for the engine chunk. */
export interface EngineWait {
  readonly holds: () => boolean
  /** The batches waiting, in the order they were made. */
  readonly pendingBatches: () => readonly Batch[]
  /** Queues a batch under `Saving…`: it is accepted, and sent once the chunk has loaded. */
  readonly wait: (waiting: Waiting) => true
  /** Where the batches go once the chunk has loaded: the hook's own `submit`. */
  submit: (operations: Batch, answered?: Answered) => boolean
}

/** The batches waiting for the engine chunk: a failed load says the save failed and keeps them. */
export function useEngineWait(
  setNotice: (notice: string | undefined) => void,
  setStatus: (status: SaveStatus) => void,
  words: SheetWords
): EngineWait {
  const [wait] = useState<EngineWait>(() => {
    const queue = engineQueueOf<Waiting>({
      load: loadSheetEngine,
      replay: (item) => held.submit(item.operations, item.answered),
      failed: () => setNotice(words('spreadsheet.saveFailed')),
    })
    const held: EngineWait = {
      holds: queue.holds,
      pendingBatches: () => queue.pending().map((item) => item.operations),
      wait: (item) => {
        queue.add(item)
        setStatus(saveStatusAfter('queued', 1))
        return true
      },
      submit: () => false,
    }
    return held
  })
  return wait
}

/** The waiting batches drawn as typed: all but those writing inside a merge that waits before them. */
export const drawnWhileWaiting = (waiting: EngineWait): readonly Batch[] => {
  const pending = waiting.pendingBatches()
  return pending.filter((batch, at) => !writesIntoWaitingMerge(pending.slice(0, at), batch))
}
