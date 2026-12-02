/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The batches that wait for the spreadsheet editor's engine chunk: a batch
 * that needs the layout engine before it has loaded is queued, never refused
 * nor lost, and every later batch waits behind it so the order the person made
 * them in is kept. Once the chunk loads they are given back in order; when the
 * load fails they stay queued, and the next batch (or `retry`) loads again.
 * No React: the document hook holds one. Also when the island loads the chunk
 * ahead of a gesture: a writer's laid-out sheet, a header or the Format button.
 */

import {
  isInside,
  positionOf,
  rectangleOf,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-address-service'
import {
  holdsLayout,
  storedLayoutOf,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-layout-copy-service'
import type { SheetDocument } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-field-document'
import type { SheetOperation } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-field-operations'

/**
 * Whether the island loads the engine chunk as soon as it mounts: when the
 * reader may write and a sheet of the document is laid out, so a change to it
 * rarely waits. A reader who may not write never loads it for a change.
 */
export const loadsEngineOnMount = (document: SheetDocument, writable: boolean): boolean =>
  writable && document.sheets.some((sheet) => holdsLayout(storedLayoutOf(sheet)))

/** Whether a pointer goes down on a row or column header, or on the Format button: a layout gesture begins. */
export const isLayoutGesture = (target: EventTarget | null): boolean =>
  target !== null &&
  'closest' in target &&
  typeof target.closest === 'function' &&
  (target as Element).closest(
    '[role="columnheader"], [role="rowheader"], [data-slot="spreadsheet-format-menu"]'
  ) !== null

/** What a waiting queue is given: the load, what to do with each batch once loaded, and a failed load. */
export interface EngineQueueHandlers<T> {
  readonly load: () => Promise<unknown>
  readonly replay: (item: T) => void
  readonly failed: () => void
}

/** A queue of what waits for the engine chunk. */
export interface EngineQueue<T> {
  /** Whether anything waits: then every new batch joins the queue. */
  readonly holds: () => boolean
  /** What waits, in the order it was made. */
  readonly pending: () => readonly T[]
  /** Queues `item` and starts the load unless one is in flight. */
  readonly add: (item: T) => void
  /** Loads again when something waits and no load is in flight. */
  readonly retry: () => void
}

/** A queue of what waits for the engine chunk, kept in order. */
export const engineQueueOf = <T>(handlers: EngineQueueHandlers<T>): EngineQueue<T> => {
  let waiting: readonly T[] = []
  let loading = false
  const start = (): void => {
    if (loading || waiting.length === 0) return
    loading = true
    handlers.load().then(
      () => {
        loading = false
        const ready = waiting
        waiting = []
        ready.forEach((item) => handlers.replay(item))
      },
      () => {
        loading = false
        handlers.failed()
      }
    )
  }
  return {
    holds: () => waiting.length > 0,
    pending: () => waiting,
    add: (item) => {
      waiting = [...waiting, item]
      start()
    },
    retry: start,
  }
}

/**
 * Whether a change writes a cell inside a merge still waiting for the engine:
 * then it is a change to that merge, not drawn at once but kept behind it.
 * A value written anywhere else is drawn as typed while it waits its turn.
 */
export const writesIntoWaitingMerge = (
  waiting: readonly (readonly SheetOperation[])[],
  operations: readonly SheetOperation[]
): boolean => {
  const merges = waiting.flatMap((batch) =>
    batch.flatMap((op) =>
      op.op === 'mergeCells' ? [{ sheet: op.sheet, box: rectangleOf(op.range) }] : []
    )
  )
  if (merges.length === 0) return false
  return operations.some(
    (op) =>
      op.op === 'setCells' &&
      Object.keys(op.cells).some((address) => {
        const at = positionOf(address)
        return (
          at !== undefined &&
          merges.some(
            (merge) =>
              merge.sheet === op.sheet && merge.box !== undefined && isInside(at, merge.box)
          )
        )
      })
  )
}
