/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the page's write runtime (`apply-write.ts`) shares with the islands
 * without being loaded: one small module importing nothing, because the
 * islands that read it (every one following a change feed, every figure, the
 * sidebar badge) must not pay for the runtime, nor for the query cache.
 *
 * - The mutation ids this page sent with its writes, so a change event
 *   carrying one is known as the page's own: its echo, or a change of a run it
 *   started. Shared with the client runtime's own copy of this module.
 * - The figures that read outside the query cache (a sidebar badge, drawn on
 *   nearly every page, must not load the query observer for one number), with
 *   what each reads and how to read it again. After a write the runtime reads
 *   every one the write concerns again, in the same pass as the figures of the
 *   query cache, each address once (`apply-write-refresh.ts`). A figure is never
 *   changed before the server answers (the derived class of `planned-query.ts`).
 * - The page's batched read, once a figure that batches has loaded it
 *   (`batched-read.ts`), so those reads join the same `POST /api/reads`, and
 *   none joins a read sent before the write.
 */

// ---------------------------------------------------------------------------
// The page's own mutation ids
// ---------------------------------------------------------------------------

/** A mutation id's state: while unanswered, when it was sent (`Date.now()`); none once answered. */
export type OwnWrite = number | undefined

/**
 * The mutation ids this page sent, each with its state while the server has
 * not answered it (`apply-write-refresh.ts` reads and settles it). Held on the
 * page's global object under one key, because the client runtime and the
 * islands are two bundles, each with its own copy of this module: a write the
 * runtime sends (a page action, an automation press, `write-sent.ts`, which
 * spells the key too) is then the page's own for the islands following a
 * change feed, from the moment it is sent.
 */
export const ownWrites: Map<string, OwnWrite> = ((
  globalThis as typeof globalThis & Record<symbol, Map<string, OwnWrite> | undefined>
)[Symbol.for('sovrium-own-writes')] ??= new Map())

/** Remember a mutation id this page sent with a write. */
export const rememberOwnMutation = (mutationId: string): void => {
  ownWrites.set(mutationId, ownWrites.get(mutationId))
}

/** Whether a change event's mutation id is one this page sent. */
export const isOwnMutation = (mutationId: unknown): boolean =>
  typeof mutationId === 'string' && ownWrites.has(mutationId)

// ---------------------------------------------------------------------------
// The figures read outside the query cache
// ---------------------------------------------------------------------------

/** How a figure reads an address: a credentialed GET, or its place in a batch. */
export type ReadAddress = (address: string, signal?: AbortSignal) => Promise<Response>

/** A figure read outside the query cache. */
export interface DerivedRead {
  /** The tables its answer depends on; `undefined` when it cannot name them, so any write concerns it. */
  readonly reads: readonly string[] | undefined
  /** The comment thread it counts: any write to that thread concerns it. */
  readonly thread?: { readonly table: string; readonly recordId: string }
  /** It is read in the page's batched read, loaded for it on its first refresh when not yet loaded. */
  readonly batches?: true
  /** Read it again through `read`, the page's read for this write. */
  readonly refresh: (read: ReadAddress) => Promise<void>
}

/**
 * The figures registered now: a figure adds itself on mount and deletes itself
 * on unmount; the write runtime only reads the set.
 */
export const derivedReads = new Set<DerivedRead>()

/**
 * The page's batched read, set by `batched-read.ts` when a figure that batches
 * loads it (unset on a page whose figures do not batch): `batched` reads an
 * address in the batch, `forget` stops sharing the reads in flight, so a
 * re-read a write asks for never joins a read sent before the write, and
 * `flush` sends the reads waiting at once (the page read all it shows in one turn).
 */
export const pageReads: { batched?: ReadAddress; forget?: () => void; flush?: () => void } = {}

/**
 * The page's batched read, on the page's global object for the turn in which
 * the page reads again everything it shows (its connection came back,
 * `apply-write-remote.ts`): a list's read then joins the batch too
 * (`records-api.ts`, the grid's own read), so the page is read in one request.
 * A global, not a field of {@link pageReads}: the list reads do not load this
 * module, and must not pay for it. Held under `Symbol.for('sovrium-join')`,
 * spelled by each reader, like the mutation ids: a named property of the
 * window would be stood in for by any element of the page with that `id`,
 * which a record's rich text may carry.
 */
export type JoinedReads = Record<symbol, ReadAddress | undefined>
