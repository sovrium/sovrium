/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { moveCounts, settleCounts, type CountsMoved } from './apply-write-counts'
import { isSaved, sendPart } from './apply-write-parts'
import { applyWrite, markUnanswered, takeEarlyChanges } from './apply-write-refresh'
import { reportRefusal } from './apply-write-refusal'
import {
  closePatch,
  flattenRecord,
  idOf,
  movedFields,
  openPatch,
  pick,
  putBack,
  removeEverywhere,
  removeGone,
  same,
  setRows,
  withLabelsOf,
  type RemovedRow,
  type Row,
} from './apply-write-rows'
import {
  MUTATION_ID_HEADER,
  WRITE_RECEIPT_HEADER,
  parseReceipt,
  refusalWord,
  writeWord,
  type WriteAnswer,
} from './apply-write-words'
import { rememberOwnMutation } from './page-write-state'
import { PENDING_ID_PREFIX, setFieldRefusal, setPendingRecord } from './planned-query'
import { getPageQueryClient } from './query-client'
import { renderToast } from './toast'
import { showUndoNotice } from './undo-notice'
import type { QueryClient, QueryKey } from '@tanstack/react-query'

/** How a write's answer is read, for the writes sent by script (`write-through.ts`), loaded with this runtime. */
export { answerOf } from './apply-write-words'
export { combinedAnswer, sendPart } from './apply-write-parts'

/**
 * The one entry point every write of a page ends in. {@link beginWrite} names
 * the write with a fresh mutation id (`X-Sovrium-Mutation-Id`) and changes at
 * once what the browser holds (edited or deleted records in every row list,
 * the counts by group they move, a create in the element it was started from),
 * putting it back if the server refuses or never answers. Once answered,
 * {@link applyWrite} reads the receipt (`X-Sovrium-Wrote`) and refreshes every
 * element it concerns, each once, from what it declared it reads
 * (`planned-query.ts`), the figures in one batched read; a comment write
 * refreshes the figures of its thread. Nothing here is configured.
 */

// ---------------------------------------------------------------------------
// The write
// ---------------------------------------------------------------------------

/** A fresh mutation id: 32 hexadecimal digits, from the page's random source. */
export const newMutationId = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('')

/** What a page is about to write. */
export interface WriteIntent {
  readonly table: string
  readonly kind: 'create' | 'update' | 'delete' | 'comment'
  /** The record written, for an update or a delete; for a comment, the record of its thread. */
  readonly ids?: readonly string[]
  /** The values written, for an update or a create. */
  readonly values?: Row
  /**
   * The query of the list the write was started from: a create shows there
   * while unanswered; an edited record it no longer shows once read again
   * leaves it with a notice that it was saved.
   */
  readonly opener?: QueryKey | undefined
  /** A create: where it shows in its opener, at the end (a grid's new row) or the start. */
  readonly at?: 'start' | 'end'
  /** A delete: an erasure (`permanent`, `purge`) cannot be undone, so it offers no Undo. */
  readonly erasure?: boolean
  /** A delete: whether to say so, with its Undo (default yes). */
  readonly announce?: boolean
  /** A field the person is looking at, whose refusal is shown there rather than in a toast. */
  readonly field?: string
  /** The caller shows a value refusal (`400`) itself, where the person typed it. */
  readonly inline?: boolean
  /** The caller says every refusal itself, in the author's words. */
  readonly quiet?: boolean
  /** The page-language engine words an element carries (`rateLimit.retryIn`). */
  readonly strings?: Readonly<Record<string, string>> | undefined
}

/** A write under way: its id and headers, and the call that ends it. */
export interface WriteHandle {
  readonly mutationId: string
  readonly headers: Readonly<Record<string, string>>
  /** The record a create shows as while unanswered. */
  readonly pendingId: string | undefined
  /** The server answered (or did not): apply it, or put everything back. Resolves `true` on success. */
  readonly settle: (answer: WriteAnswer) => Promise<boolean>
}

/** The records an update changes in place, each with its open change. */
const openUpdates = (intent: WriteIntent, ids: readonly string[], client: QueryClient) =>
  intent.kind !== 'update' || Object.keys(intent.values ?? {}).length === 0
    ? []
    : ids.map((id) => {
        if (intent.field !== undefined) setFieldRefusal(intent.table, id, intent.field, undefined)
        setPendingRecord(intent.table, id, true)
        return { id, patch: openPatch(client, intent.table, id, intent.values ?? {}) }
      })

/** A create shows in the list it was started from, at its place, until the answer. */
function showPending(intent: WriteIntent, mutationId: string, client: QueryClient) {
  const opener =
    intent.kind === 'create' && intent.opener !== undefined
      ? client.getQueryCache().find({ queryKey: intent.opener, exact: true })
      : undefined
  const pendingId = opener === undefined ? undefined : `${PENDING_ID_PREFIX}${mutationId}`
  if (opener !== undefined && pendingId !== undefined) {
    const pendingRow: Row = { ...intent.values, id: pendingId }
    setRows(client, opener, (rows) =>
      intent.at === 'start' ? [pendingRow, ...rows] : [...rows, pendingRow]
    )
  }
  const drop = (): void => {
    if (opener !== undefined) {
      setRows(client, opener, (rows) => rows.filter((row) => idOf(row, 'records') !== pendingId))
    }
  }
  return { opener, pendingId, drop }
}

/** A write started by {@link beginWrite}, as its answer needs it. */
interface StartedWrite {
  readonly intent: WriteIntent
  readonly mutationId: string
  readonly ids: readonly string[]
  readonly patches: ReturnType<typeof openUpdates>
  readonly removed: readonly RemovedRow[]
  /** The counts by group it moved with its cards, and those to read again once answered. */
  readonly counts: CountsMoved
  readonly pending: ReturnType<typeof showPending>
  /** The fields an edit's answer saved with a value other than the one the page held. */
  readonly moved: Set<string>
}

/** The comment thread a comment write changed; `undefined` for any other write. */
const threadOf = ({ intent, ids }: Pick<StartedWrite, 'intent' | 'ids'>) =>
  intent.kind === 'comment' && ids[0] !== undefined
    ? { table: intent.table, recordId: ids[0] }
    : undefined

/** The server refused, or never answered: put everything back and say why. */
async function refuse(started: StartedWrite, answer: WriteAnswer, client: QueryClient) {
  const { intent } = started
  started.pending.drop()
  putBack(client, started.removed)
  // A refusal the server answered reads the table again below.
  settleCounts(client, started.counts, true, answer.status !== undefined)
  // An answer with no words is one the page has said itself: it was drawn in another
  // organisation than its reader works in now, whose records its lists do not show.
  if ((answer.body as { readonly message?: unknown } | undefined)?.message === '') return false
  reportRefusal(intent, answer, started.ids)
  // The server answered no: the record may have moved meanwhile, so the
  // lists holding it read it again, and show it where it now is.
  if (answer.status !== undefined && intent.kind !== 'create' && intent.kind !== 'comment') {
    await applyWrite({ receipt: { tables: [{ table: intent.table }] } }, client)
  }
  return false
}

/** The id a create's answer gave the new record. */
const createdIdOf = (intent: WriteIntent, answer: WriteAnswer): string | undefined => {
  const id = flattenRecord(answer.body)?.['id']
  return intent.kind === 'create' && id !== undefined ? String(id) : undefined
}

/** The author's own toasts speak instead of the engine's: on success, on a refusal. */
export const authorWords = (action: {
  readonly onSuccess?: { readonly toast?: { readonly message?: string } }
  readonly onError?: { readonly toast?: { readonly message?: string } }
}): Pick<WriteIntent, 'announce' | 'quiet'> => ({
  ...(action.onSuccess?.toast?.message !== undefined && { announce: false }),
  ...(action.onError?.toast?.message !== undefined && { quiet: true }),
})

/** The list the write was made in, and the record it must still show there once read again. */
const madeIn = (started: StartedWrite, createdId: string | undefined) => {
  const { intent, pending } = started
  if (pending.opener !== undefined && createdId !== undefined) {
    return { opener: pending.opener.queryKey, createdId }
  }
  const edited = intent.kind === 'update' ? started.ids[0] : undefined
  return intent.opener !== undefined && edited !== undefined
    ? { opener: intent.opener, createdId: edited }
    : {}
}

/** The server saved the write: apply its receipt, and say a delete was made. */
async function accept(started: StartedWrite, answer: WriteAnswer, client: QueryClient) {
  const { intent, ids, pending } = started
  const createdId = createdIdOf(intent, answer)
  const thread = threadOf(started)
  // A comment changes its thread, no record of the table: with no receipt, it names no table.
  const receipt = parseReceipt(answer.receipt) ?? {
    tables:
      thread === undefined
        ? [{ table: intent.table, ids: createdId === undefined ? ids : [createdId] }]
        : [],
  }
  // Only what was changed in place needs no read: a delete, or an update whose values are known.
  const inPlace = intent.kind === 'delete' || started.patches.length > 0
  const refreshed = applyWrite(
    {
      receipt,
      mutationId: started.mutationId,
      ...(inPlace && { patched: { table: intent.table, ids } }),
      ...(intent.kind === 'delete' && { deleted: true }),
      ...(started.moved.size > 0 && { moved: [...started.moved] }),
      ...madeIn(started, createdId),
      thread,
    },
    client
  )
  settleCounts(client, started.counts, false)
  if (intent.kind === 'delete' && intent.announce !== false) announceDelete(intent, ids, client)
  await refreshed.finally(pending.drop)
  return true
}

/**
 * No answer came, but the write's own change event did, which proves it committed.
 * Nothing is put back; every element of the tables it and its echo named is read
 * again, since only the server knows what it saved.
 */
async function confirmByEcho(
  started: StartedWrite,
  echoed: readonly string[],
  client: QueryClient
) {
  const thread = threadOf(started)
  const tables = [...new Set([...(thread === undefined ? [started.intent.table] : []), ...echoed])]
  await applyWrite(
    {
      receipt: { tables: tables.map((table) => ({ table })) },
      mutationId: started.mutationId,
      thread,
    },
    client
  ).finally(started.pending.drop)
  return true
}

/** End a write on its answer. */
async function settleWrite(started: StartedWrite, answer: WriteAnswer, client: QueryClient) {
  const ok = isSaved(answer)
  const receipt = ok ? parseReceipt(answer.receipt) : undefined
  // A run still going takes its early changes when its window opens; any other write takes them now.
  const early = receipt?.pending === true ? [] : takeEarlyChanges(started.mutationId).tables
  const committed = ok || (answer.status === undefined && early.length > 0)
  const saved = ok ? flattenRecord(answer.body) : undefined
  // A record the write took from the writer's reach leaves before the answer's values are laid.
  const gone = receipt === undefined ? [] : removeGone(receipt, client)
  // Nothing of the answer is drawn for a record the write took from her reach.
  const lost = (id: string): boolean =>
    gone.some(({ table, ids }) => same(table, started.intent.table) && ids.includes(id))
  started.patches.forEach(({ id, patch }) => {
    setPendingRecord(started.intent.table, id, false)
    // The answer speaks for this record only when it IS this record: a bulk
    // change or an action answers a count or its own body, which names no value.
    const record =
      saved !== undefined && String(saved['id']) === id && !lost(id) ? saved : undefined
    // The saved record, whole: what the server computed shows from the answer, with no read.
    if (record !== undefined) movedFields(patch.held, record).forEach((f) => started.moved.add(f))
    // A written key shows by the label the answer gave it, never by the one it held before.
    const own = record && withLabelsOf(record, Object.keys(patch.values))
    closePatch(client, {
      table: started.intent.table,
      id,
      patch,
      // No record of its own in the answer: the values sent stand until the re-read.
      // A value it sent that the answer leaves out is one the reader may not read: not shown.
      saved: committed
        ? { ...patch.values, ...(own && { ...own, ...pick(own, Object.keys(patch.values)) }) }
        : undefined,
    })
  })
  if (ok) return accept(started, answer, client)
  return committed ? confirmByEcho(started, early, client) : refuse(started, answer, client)
}

/** Start a write: name it, and change at once what the page already holds. */
export function beginWrite(intent: WriteIntent, client = getPageQueryClient()): WriteHandle {
  const mutationId = newMutationId()
  rememberOwnMutation(mutationId)
  markUnanswered(mutationId)
  const ids = intent.ids ?? []
  const started: StartedWrite = {
    intent,
    mutationId,
    ids,
    // The counts by group move with the cards, from where each record stood before the write;
    // a create names no record, so it moves none before its answer.
    counts: moveCounts(
      client,
      intent.table,
      intent.kind === 'comment' ? [] : ids,
      intent.kind === 'update' ? (intent.values ?? {}) : undefined
    ),
    patches: openUpdates(intent, ids, client),
    removed: intent.kind === 'delete' ? removeEverywhere(client, intent.table, ids) : [],
    pending: showPending(intent, mutationId, client),
    moved: new Set(),
  }
  return {
    mutationId,
    headers: { [MUTATION_ID_HEADER]: mutationId },
    pendingId: started.pending.pendingId,
    settle: (answer) => settleWrite(started, answer, client),
  }
}

/** Update one record as a write of the page (an event moved, a bar resized); resolves if saved. */
export async function updateRecord(table: string, id: string, values: Row): Promise<boolean> {
  const write = beginWrite({ table, kind: 'update', ids: [id], values })
  const address = `/api/tables/${encodeURIComponent(table)}/records/${encodeURIComponent(id)}`
  return write.settle(await sendPart(address, values, write, 'PATCH'))
}

/** What a delete says: « Deleted. » (or the count), and whether it offers Undo; never after an erasure. */
export function deleteNotice(
  intent: Pick<WriteIntent, 'erasure'>,
  ids: readonly string[]
): { readonly words: string; readonly undo: boolean } {
  return {
    words:
      ids.length > 1
        ? writeWord('write.deletedCount', { count: ids.length })
        : writeWord('write.deleted'),
    undo: intent.erasure !== true && ids.length > 0,
  }
}

/** « Deleted. », with an Undo that restores the records, unless they were erased. */
function announceDelete(intent: WriteIntent, ids: readonly string[], client: QueryClient): void {
  const { words, undo } = deleteNotice(intent, ids)
  if (!undo) {
    renderToast(words, 'success')
    return
  }
  // No timer: it stays until closed, pressed, replaced or left (`undo-notice.ts`).
  showUndoNotice(words, () => void undoDelete(intent.table, ids, client))
}

/** Restore deleted records through the restore route, and show them again everywhere. */
export async function undoDelete(
  table: string,
  ids: readonly string[],
  client = getPageQueryClient()
): Promise<boolean> {
  const mutationId = newMutationId()
  rememberOwnMutation(mutationId)
  const single = ids.length === 1
  const records = `/api/tables/${encodeURIComponent(table)}/records`
  const response = await fetch(
    single ? `${records}/${encodeURIComponent(ids[0] ?? '')}/restore` : `${records}/batch/restore`,
    {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', [MUTATION_ID_HEADER]: mutationId },
      ...(!single && { body: JSON.stringify({ ids }) }),
    }
  ).catch(() => undefined)
  if (response?.ok !== true) {
    renderToast(refusalWord(response?.status), 'error')
    return false
  }
  const receipt = parseReceipt(response.headers.get(WRITE_RECEIPT_HEADER)) ?? {
    tables: [{ table }],
  }
  renderToast(writeWord('write.restored'), 'success')
  await applyWrite(
    {
      receipt: { ...receipt, tables: receipt.tables.map(({ table: t }) => ({ table: t })) },
      mutationId,
    },
    client
  )
  return true
}
