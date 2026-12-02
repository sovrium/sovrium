/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { refreshDrawn } from './apply-write-drawn'
import { followRun } from './apply-write-follow'
import {
  asksBy,
  fillShortLists,
  idOf,
  plannedOf,
  removeEverywhere,
  removeGone,
  rowsOf,
  same,
  shapeOf,
  type Gone,
} from './apply-write-rows'
import { parseReceipt, writeWord, type Receipt } from './apply-write-words'
import {
  derivedReads,
  isOwnMutation,
  ownWrites,
  pageReads,
  rememberOwnMutation,
  type ReadAddress,
} from './page-write-state'
import { getPageQueryClient } from './query-client'
import { renderToast } from './toast'
import type { CrudSuccessDetail } from './event-bus'
import type { Query, QueryClient, QueryKey } from '@tanstack/react-query'

/**
 * The refresh half of the page's write entry point (`apply-write.ts`): once a
 * write is answered, every element of the page it concerns is read again, each
 * once, from what that element declared it reads (`planned-query.ts`); a run
 * that answered before it ended is listened to for 30 seconds; and the page's
 * own change events are told apart from everyone else's, whichever arrives
 * first, the answer or the echo.
 */

/** How long a run that answered before it ended is listened to. */
export const PENDING_WINDOW_MS = 30_000

/** How long a write applied here keeps its own announcement from being applied again. */
const ANNOUNCED_MS = 5000

// ---------------------------------------------------------------------------
// The refresh
// ---------------------------------------------------------------------------

/** A write the page knows the outcome of. */
export interface AppliedWrite {
  readonly receipt: Receipt
  readonly mutationId?: string | undefined
  /** The records this page already changed in every row list holding them. */
  readonly patched?: { readonly table: string; readonly ids: readonly string[] } | undefined
  /**
   * The list the write was made in, and the record it made or edited there:
   * when that list, read again, no longer shows it, a notice says it was saved.
   */
  readonly opener?: QueryKey
  readonly createdId?: string
  /** An edit: the fields whose saved value differs from what the page held. */
  readonly moved?: readonly string[]
  /** A delete: a paged list it left short reads again once the deletes pause. */
  readonly deleted?: boolean
  /** Announced on the bus, where the page's navigation heard it (`apply-write-drawn.ts`). */
  readonly announced?: boolean
}

/** The tables an answer named as what it read (`reads`), or `undefined` when it named none. */
const answerReads = (data: unknown): readonly string[] | undefined => {
  const reads = (data as { readonly reads?: unknown } | null | undefined)?.reads
  return Array.isArray(reads) ? (reads as readonly string[]) : undefined
}

/** The entries of a receipt among `reads`; every one when `reads` is unknown or the receipt incomplete. */
const writtenAmong = (reads: readonly string[] | undefined, receipt: Receipt) =>
  reads === undefined || receipt.incomplete === true
    ? undefined
    : receipt.tables.filter((entry) => reads.some((table) => same(table, entry.table)))

/** Whether `query` must be read again after `write`; `false` for a query declaring nothing. */
export function concerns(query: Query, write: AppliedWrite): boolean {
  const meta = plannedOf(query)
  if (meta === undefined) return false
  const { receipt } = write
  const written = writtenAmong(
    meta.reads === 'answer' ? answerReads(query.state.data) : meta.reads,
    receipt
  )
  if (written === undefined) return true
  if (written.length === 0) return false
  // A read still in flight may have been answered before the write: it brings back a row as it
  // stood (a value patched over, a record taken from her reach), so it is asked again.
  if (meta.class === 'derived' || query.state.fetchStatus === 'fetching') return true
  const own = meta.rows?.table
  const { patched } = write
  return written.some((entry) => {
    if (own === undefined || !same(own, entry.table)) return true
    // The records this page already changed in place need no read, unless
    // the list's question names a field the edit moved; any other record does.
    return (
      entry.ids === undefined ||
      patched === undefined ||
      !same(patched.table, entry.table) ||
      entry.ids.some((id) => !patched.ids.includes(id)) ||
      asksBy(query, write.moved)
    )
  })
}

/** A figure's read on a page whose figures do not batch: its credentialed GET. */
const readAlone: ReadAddress = (address) => fetch(address, { credentials: 'include' })

/**
 * Read again every figure registered outside the query cache that `write`
 * concerns (`page-write-state.ts`), in the same pass as the cached ones, so
 * their reads join the same batch (the page's batched read, when a figure that
 * batches loaded it); an address two figures read is read once.
 */
export function refreshDerivedReads(
  write: AppliedWrite,
  read: ReadAddress = pageReads.batched ?? readAlone
): Promise<void>[] {
  const once = new Map<string, Promise<Response>>()
  const shared = (address: string): Promise<Response> => {
    const answer = once.get(address) ?? read(address)
    once.set(address, answer)
    return answer.then((response) => response.clone())
  }
  return [...derivedReads]
    .filter((figure) => writtenAmong(figure.reads, write.receipt)?.length !== 0)
    .map((figure) => figure.refresh(shared))
}

/** Writes applied here lately, so their own announcement on the bus is not applied twice. */
const applied = new Map<string, number>()

const appliedKey = (table: string, id: string | undefined): string =>
  `${table.toLowerCase()}\u0000${id ?? ''}`

/** Mark what a write names as applied here, so its own announcement is not applied again. */
const markApplied = (write: AppliedWrite): void => {
  const now = Date.now()
  write.receipt.tables.forEach(({ table, ids }) =>
    [undefined, ...(ids ?? [])].forEach((id) => applied.set(appliedKey(table, id), now))
  )
}

/** The list the write was made in, among the ones read again; `undefined` when it is not. */
const openerAmong = (
  client: QueryClient,
  write: AppliedWrite,
  concerned: readonly Query[]
): Query | undefined => {
  if (write.opener === undefined) return undefined
  const hash = client.getQueryCache().find({ queryKey: write.opener, exact: true })?.queryHash
  return concerned.find((query) => query.queryHash === hash)
}

/**
 * The record the write made or edited in its list is no longer there (taken
 * from the writer's reach, or read again and not shown): say it was saved.
 */
function sayWhenLeft(write: AppliedWrite, gone: Gone, opener: Query | undefined): void {
  const { createdId } = write
  if (createdId === undefined || write.opener === undefined) return
  const left = gone.some(({ ids }) => ids.includes(createdId))
  const hidden =
    opener !== undefined &&
    !rowsOf(opener.state.data, shapeOf(opener)).some(
      (row) => idOf(row, shapeOf(opener)) === createdId
    )
  if (left || hidden) renderToast(writeWord('write.hiddenByFilter'), 'success')
}

/** Draws again what a write naming no table left drawn, loaded only then; a failed load leaves it as it is. */
export const redrawUnnamed = (
  load: () => Promise<{
    readonly redrawAnswerDrawn: (r: undefined, n: boolean, w?: AppliedWrite) => Promise<void>
  }> = () => import('./apply-write-answer-drawn'),
  write?: AppliedWrite
): Promise<void> =>
  load()
    .then((drawn) => drawn.redrawAnswerDrawn(undefined, false, write))
    .catch(() => undefined)

/**
 * Refresh every element of the page a write concerns, each once: the row lists
 * and figures it declared it reads are read again together (the figures in one
 * batched read). Resolves once they have answered. A receipt whose run is still
 * going listens for that run's changes for {@link PENDING_WINDOW_MS}.
 */
export async function applyWrite(
  write: AppliedWrite,
  client = getPageQueryClient()
): Promise<void> {
  markApplied(write)
  // Every read below must postdate the write: none joins a read still in flight from before it.
  pageReads.forget?.()
  // The pages the tab's navigation keeps were read before it: all are forgotten
  // (`navigation/spa-nav-engine.ts`). Then what the server drew of the written
  // tables is drawn again in place (`apply-write-drawn.ts`).
  if (typeof document !== 'undefined') document.dispatchEvent(new Event('sovrium:wrote'))
  refreshDrawn(write)
  const gone = removeGone(write.receipt, client)
  const concerned = client
    .getQueryCache()
    .findAll()
    .filter((query) => concerns(query, write))
  // A page read ahead, or a read in flight, not shown yet is dropped: its turn reads it after the write.
  concerned
    .filter(
      (query) =>
        query.getObserversCount() === 0 &&
        (plannedOf(query)?.ahead === true || query.state.fetchStatus === 'fetching')
    )
    .forEach((query) => client.removeQueries({ queryKey: query.queryKey, exact: true }))
  const reads = [
    ...concerned.map((query) =>
      client.invalidateQueries({ queryKey: query.queryKey, exact: true })
    ),
    ...refreshDerivedReads(write),
    // A write naming no table: what the server drew is drawn again, from one read of the page.
    ...(write.receipt.tables.length === 0 ? [redrawUnnamed(undefined, write)] : []),
  ]
  if (write.receipt.pending === true && write.mutationId !== undefined) {
    openPendingWindow(write.mutationId, write.receipt, client)
  }
  // A delete, or rows the writer can no longer read, leave a paged list short.
  fillShortLists(client, [
    ...(write.deleted === true && write.patched !== undefined ? [write.patched.table] : []),
    ...gone.map(({ table }) => table),
  ])
  const opener = openerAmong(client, write, concerned)
  await Promise.all(reads)
  sayWhenLeft(write, gone, opener)
}

/** Whether this page applied a write of the record `id` of `table` a moment ago. */
const appliedLately = (table: string, id: string | undefined): boolean => {
  const at = applied.get(appliedKey(table, id))
  return at !== undefined && Date.now() - at < ANNOUNCED_MS
}

/**
 * The receipt an announcement carries. An accepted write that said nothing of
 * what it changed (an answer with no receipt, handed over as one that names
 * nothing, `write-sent.ts`) names no table: what only an answer can name the
 * reads of is read again, and nothing bound to a table.
 */
const announcedReceipt = (header: string | undefined): Receipt | undefined =>
  parseReceipt(header) ?? (header === undefined ? undefined : { tables: [] })

/**
 * A write announced on the bus (`sovrium:crud-success`) by an element that
 * did not go through {@link beginWrite}: what it changed is read again. One
 * this page already applied is not applied twice.
 */
export function applyAnnouncedWrite(detail: CrudSuccessDetail, client = getPageQueryClient()) {
  // A page action's write: applied with its own receipt and mutation id.
  const receipt = announcedReceipt(detail.receipt)
  if (receipt !== undefined) {
    if (detail.mutationId !== undefined) rememberOwnMutation(detail.mutationId)
    return applyWrite({ receipt, mutationId: detail.mutationId, announced: true }, client)
  }
  const table = detail.table ?? ''
  if (appliedLately(table, detail.recordId)) return Promise.resolve()
  if (detail.operation === 'delete' && detail.recordId !== undefined) {
    removeEverywhere(client, table, [detail.recordId])
  }
  return applyWrite({ receipt: { tables: [{ table }] }, announced: true }, client)
}

// ---------------------------------------------------------------------------
// A run still going: its changes, for 30 seconds
// ---------------------------------------------------------------------------

/**
 * The answer and the writer's own change event can arrive in either order: an
 * echo that comes before its answer is kept with its mutation id
 * (`page-write-state.ts`), never applied as someone else's write, and the
 * answer decides what it means (a finished write: nothing more to do; a run
 * still going: its first changes; no answer at all: the write committed, since
 * its change was seen).
 */

/** The tables the change events of each unanswered write named before its answer. */
const earlyTables = new Map<string, Set<string>>()

/** A write left the page (at `sentAt`): its change events are its own from now on. */
export const markUnanswered = (mutationId: string, sentAt = Date.now()): void => {
  ownWrites.set(mutationId, sentAt)
}

/** The write was answered: when it was sent, and the tables its early change events named, now forgotten. */
export const takeEarlyChanges = (
  mutationId: string
): { readonly sentAt: number | undefined; readonly tables: readonly string[] } => {
  const sentAt = ownWrites.get(mutationId)
  const tables = earlyTables.get(mutationId)
  ownWrites.set(mutationId, undefined)
  earlyTables.delete(mutationId)
  return { sentAt, tables: [...(tables ?? [])] }
}

/** Every table the elements of the page read. */
const pageTables = (client: QueryClient): readonly string[] => [
  ...new Set(
    client
      .getQueryCache()
      .findAll()
      .flatMap((query) => {
        const meta = plannedOf(query)
        return meta === undefined
          ? []
          : [meta.rows?.table, ...(meta.reads === 'answer' ? [] : meta.reads)]
      })
      .filter((table): table is string => typeof table === 'string')
  ),
]

/** The runs listened to, by mutation id: what to read once if none of their changes arrives. */
const pendingRuns = new Map<string, { readonly receipt: Receipt; heard: boolean }>()

/**
 * Listen for the changes of a run that answered before it ended. The window
 * opened when the write was SENT: each change carrying its mutation id is
 * applied as it arrives (`noteChangeEvent`), the ones that arrived before the
 * answer at once; if none has arrived {@link PENDING_WINDOW_MS} after the
 * write was sent, every element the receipt concerns is read once, and the
 * window closes. Under several server processes the writer's own
 * connection may hear nothing at all: that read is the fallback, never an error.
 */
export function openPendingWindow(
  mutationId: string,
  receipt: Receipt,
  client = getPageQueryClient(),
  wait: (run: () => void, ms: number) => void = (run, ms) => void setTimeout(run, ms)
): void {
  const { sentAt, tables: early } = takeEarlyChanges(mutationId)
  const entry = { receipt, heard: early.length > 0 }
  pendingRuns.set(mutationId, entry)
  if (early.length > 0) {
    void applyWrite({ receipt: { tables: early.map((table) => ({ table })) } }, client)
  }
  const elapsed = sentAt === undefined ? 0 : Math.max(0, Date.now() - sentAt)
  // What the run writes after its answer is heard on the tables the page
  // reads, the ones the answer named first: a list with no live connection of
  // its own still shows each write as the run makes it. A table past the
  // bound of feeds is read once, as the window closes.
  const named = receipt.tables.map(({ table }) => table)
  const unfollowed = followRun(
    mutationId,
    [...named, ...pageTables(client)],
    (table) => {
      entry.heard = true
      void applyWrite({ receipt: { tables: [{ table }] } }, client)
    },
    Math.max(0, PENDING_WINDOW_MS - elapsed)
  )
  wait(
    () => {
      pendingRuns.delete(mutationId)
      const last = [...new Set([...(entry.heard ? [] : named), ...unfollowed])]
      if (last.length === 0) return
      void applyWrite({ receipt: { tables: last.map((table) => ({ table })) } }, client)
    },
    Math.max(0, PENDING_WINDOW_MS - elapsed)
  )
}

/**
 * A change event arrived carrying one of this page's mutation ids. Inside a
 * run's window it is applied (the run wrote it after the answer); before the
 * answer it is kept for the answer to decide; after a finished write it is the
 * echo of a write already applied, and changes nothing.
 */
export function noteChangeEvent(
  mutationId: string,
  table: string,
  client = getPageQueryClient()
): Promise<void> {
  if (!isOwnMutation(mutationId)) return Promise.resolve()
  const run = pendingRuns.get(mutationId)
  if (run === undefined) {
    if (ownWrites.get(mutationId) !== undefined) {
      earlyTables.set(mutationId, (earlyTables.get(mutationId) ?? new Set()).add(table))
    }
    return Promise.resolve()
  }
  run.heard = true
  return applyWrite({ receipt: { tables: [{ table }] } }, client)
}
