/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, Effect } from 'effect'

/**
 * The answers a server keeps between writes.
 *
 * A read's answer is kept in the memory of the process that computed it, under
 * a key that says everything it depends on: the read itself, who it was
 * computed for, the app's config, and the write generation of every table its
 * values can come from. Nothing is ever flushed: a write, a lost grant or a
 * config change makes the next key differ, and the old entry is simply never
 * asked for again. It leaves when the store needs its room, or at its ceiling.
 *
 * The store knows none of that. It holds text under a key, within a byte
 * budget, least recently used first out, and forgets every entry at its age
 * ceiling whatever happened. What a key holds, and when an answer may be kept
 * at all, is decided by the one program that consults it
 * (`application/use-cases/tables/kept-answer.ts`).
 *
 * The default keeps nothing: a process that installed no store (a CLI verb, a
 * static build, a unit test) reads everything live.
 */

/** A lookup or a store the store could not make. The caller reads live. */
export class ReadSetCacheError extends Data.TaggedError('ReadSetCacheError')<{
  readonly cause: unknown
}> {}

export interface ReadSetCacheShape {
  /** Whether this process keeps answers at all. */
  readonly keeps: boolean
  /**
   * A digest of the whole decoded app an answer was computed under: part of
   * every key. Taken of the app the read was asked of, never of the app the
   * store was built for, so a config applied to a running server asks for none
   * of the answers kept under the one before it.
   */
  readonly configChecksumOf: (app: object) => string
  /**
   * The write generation of a table as this process counts it now: the same
   * clock a write's receipt reads (`WriteGenerations`). Read through the store
   * so that keeping answers and trusting the clock they are kept under are one
   * decision: a context that holds the store always holds its clock.
   */
  readonly generationOf: (appId: string, table: string) => number
  /**
   * The value of that clock now: it rises with every write this process
   * counts, to any table. Two readings that are equal had no write between
   * them.
   */
  readonly moment: () => number
  /**
   * Whether an answer of `characters` could be kept at all: `false` past the
   * largest answer the store admits, so a caller that knows an answer's size
   * need not prepare it for a store that would not take it.
   */
  readonly fits: (characters: number) => boolean
  /**
   * The answer kept under `key`, or `undefined`. A hit counts as a use.
   * `label` names what was read (its table) to whoever may be told of a hit.
   */
  readonly lookup: (
    key: string,
    label: string
  ) => Effect.Effect<string | undefined, ReadSetCacheError>
  /**
   * Offer an answer for `key`. Admission is the store's: an answer larger
   * than a quarter of its budget is not kept, and keeping one may evict others.
   */
  readonly store: (key: string, answer: string) => Effect.Effect<void, ReadSetCacheError>
}

/** The store of a process that keeps nothing. */
export const NO_READ_SET_CACHE: ReadSetCacheShape = {
  keeps: false,
  configChecksumOf: () => '',
  generationOf: () => 0,
  moment: () => 0,
  fits: () => false,
  lookup: () => Effect.undefined,
  store: () => Effect.void,
}

/** The answers this process keeps. Without a Live, none. */
export const ReadSetCache = Context.Reference<ReadSetCacheShape>('sovrium/ReadSetCache', {
  defaultValue: () => NO_READ_SET_CACHE,
})

/**
 * The key, on the `env` a request handler is called with, under which a read
 * says it is one of a page's own reads (its drawing or its data plan): the
 * records reads a page makes are kept, the records API's own are not. Only
 * this process can set it: no header, query or body puts a symbol there.
 */
export const PAGE_READ_ENV_KEY: unique symbol = Symbol('sovrium.page-read')

/** Whether a request was dispatched by a page for its own reads. */
export const isPageReadEnv = (env: unknown): boolean =>
  env !== null &&
  typeof env === 'object' &&
  (env as { readonly [PAGE_READ_ENV_KEY]?: unknown })[PAGE_READ_ENV_KEY] === true

/** How a page read's rows are kept as text and read back, types intact. */
export interface KeptRowsCodec {
  readonly encode: (rows: unknown) => string
  readonly decode: (text: string) => unknown
}

/** One read a page's drawing makes of a table, through its data reader. */
export interface KeptPageRead {
  /** The app as decoded: its name, and the tables the read set is computed from. */
  readonly app: { readonly name: string; readonly tables?: readonly unknown[] | undefined }
  /** Who the page is drawn for, as its session says: part of the key. */
  readonly reader: readonly unknown[]
  /** The reader's method, the table and every argument that shapes the rows. */
  readonly method: string
  readonly tableName: string
  readonly args: readonly unknown[]
}

/**
 * A page's read of a table, answered from memory when nothing it read has
 * changed, else by `rows`. Handed to a page's drawing by the request that
 * draws it: the drawing itself holds no store.
 */
export type KeepPageRows = <A>(
  read: KeptPageRead,
  rows: () => Promise<A>,
  codec: KeptRowsCodec
) => Promise<A>
