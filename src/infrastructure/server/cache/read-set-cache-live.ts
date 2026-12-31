/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import {
  NO_READ_SET_CACHE,
  ReadSetCache,
  ReadSetCacheError,
  type ReadSetCacheShape,
} from '@/application/ports/services/read-set-cache'
import { computeAppConfigChecksum } from '@/domain/models/app/app-config-checksum'
import { parseDatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'
import { parseDatabaseReplicaSettings } from '@/domain/models/process-env/database/database-replica-settings'
import { recordServerTimingCacheHit } from '@/infrastructure/telemetry/server-timing-tracer'
import { currentWriteGeneration, currentWriteMoment } from './write-generations'

/**
 * The answers a server keeps between writes, in the memory of its process.
 *
 * A map from key to text in order of last use, within a fixed byte budget:
 * keeping an answer evicts the least recently used ones until it fits, and an
 * answer larger than a quarter of the budget is not kept at all. Every entry
 * is forgotten at its age ceiling whatever happened: the backstop for a writer
 * nothing announces (an SQL client on PostgreSQL, a load with triggers off).
 *
 * The budget and the ceiling are constants on purpose: nothing about keeping
 * answers is configurable, in the schema or the environment.
 *
 * One store per server runtime, built with it and emptied with it, so a
 * config reload, a migration and a restart all start from nothing.
 */

/** The most bytes one process keeps: 32 MB. */
export const READ_SET_CACHE_BUDGET_BYTES = 32 * 1024 * 1024

/** The largest answer kept: a quarter of the budget. */
export const READ_SET_CACHE_MAX_ENTRY_BYTES = READ_SET_CACHE_BUDGET_BYTES / 4

/** How long an answer is kept at most, whatever happened: five minutes. */
export const READ_SET_CACHE_CEILING_MS = 5 * 60 * 1000

/** One kept answer: its text as bytes held, and when it was computed. */
interface Entry {
  readonly answer: string
  readonly bytes: number
  readonly storedAt: number
}

/** What a store is built with; the defaults are the engine's constants. */
export interface ReadSetStoreOptions {
  /** The digest of an app; the whole-config digest, kept per app, unless a test hands another. */
  readonly configChecksumOf?: (app: object) => string
  readonly budgetBytes?: number
  readonly ceilingMs?: number
  /** The write generation of a table; the process's own clock unless a test hands another. */
  readonly generationOf?: (appId: string, table: string) => number
  /** The clock's value now; the process's own clock unless a test hands another. */
  readonly moment?: () => number
  /** The clock entries age by, in milliseconds. */
  readonly now?: () => number
  /** Told of each hit, with what was read. */
  readonly onHit?: (label: string) => void
}

/**
 * The bytes a key and its answer hold. A JavaScript string keeps two bytes per
 * character as soon as it holds one outside Latin-1, so both are counted at
 * two: the budget bounds what the process holds, never less.
 */
const weightOf = (key: string, answer: string): number => 2 * (key.length + answer.length)

/** A store and the way to empty it. */
export interface ReadSetStore {
  readonly cache: ReadSetCacheShape
  /** The bytes held now. */
  readonly heldBytes: () => number
  /** The entries held now. */
  readonly size: () => number
  readonly clear: () => void
}

/** What a store holds: its entries in order of last use, and their bytes. */
interface Held {
  // Insertion order is recency: a hit moves its entry to the end.
  readonly entries: Map<string, Entry>
  bytes: number
}

const drop = (held: Held, key: string): void => {
  const entry = held.entries.get(key)
  if (entry === undefined) return
  held.entries.delete(key)
  held.bytes -= entry.bytes
}

/** Evict the least recently used entries until `incoming` bytes fit in `budget`. */
const evictUntilFits = (held: Held, incoming: number, budget: number): void => {
  for (const key of held.entries.keys()) {
    if (held.bytes + incoming <= budget) return
    drop(held, key)
  }
}

/** The entry under `key`, unless it is past its ceiling (it is then forgotten). */
const freshEntry = (held: Held, key: string, oldest: number): Entry | undefined => {
  const entry = held.entries.get(key)
  if (entry === undefined) return undefined
  if (entry.storedAt <= oldest) {
    drop(held, key)
    return undefined
  }
  // A use: the entry becomes the most recently used.
  held.entries.delete(key)
  held.entries.set(key, entry)
  return entry
}

/** Keep `entry` under `key` within `budget`, unless it is larger than a quarter of it. */
const keepEntry = (held: Held, key: string, entry: Entry, budget: number): void => {
  drop(held, key)
  if (entry.bytes > budget / 4) return
  evictUntilFits(held, entry.bytes, budget)
  held.entries.set(key, entry)
  held.bytes += entry.bytes
}

const failed = (cause: unknown) => new ReadSetCacheError({ cause })

/**
 * The whole-config digest of an app, computed once per decoded app: an app is
 * decoded once per config load and never changed, so its digest cannot change,
 * and a reload decodes a new one, which is digested afresh.
 */
const memoisedConfigChecksum = (): ((app: object) => string) => {
  const known = new WeakMap<object, string>()
  return (app) => {
    const digest = known.get(app) ?? computeAppConfigChecksum(app)
    known.set(app, digest)
    return digest
  }
}

/** A store over the given budget, ceiling and clock. */
export const makeReadSetStore = (options: ReadSetStoreOptions): ReadSetStore => {
  const budget = options.budgetBytes ?? READ_SET_CACHE_BUDGET_BYTES
  const ceiling = options.ceilingMs ?? READ_SET_CACHE_CEILING_MS
  const now = options.now ?? Date.now
  const held: Held = { entries: new Map(), bytes: 0 }
  const lookup = (key: string, label: string): string | undefined => {
    const entry = freshEntry(held, key, now() - ceiling)
    if (entry !== undefined) options.onHit?.(label)
    return entry?.answer
  }
  const store = (key: string, answer: string): void =>
    keepEntry(held, key, { answer, bytes: weightOf(key, answer), storedAt: now() }, budget)
  return {
    cache: {
      keeps: true,
      configChecksumOf: options.configChecksumOf ?? memoisedConfigChecksum(),
      generationOf: options.generationOf ?? currentWriteGeneration,
      moment: options.moment ?? currentWriteMoment,
      // The same measure the store admits by, for an answer alone (its key only adds to it).
      fits: (characters) => 2 * characters <= budget / 4,
      lookup: (key, label) => Effect.try({ try: () => lookup(key, label), catch: failed }),
      store: (key, answer) => Effect.try({ try: () => store(key, answer), catch: failed }),
    },
    heldBytes: () => held.bytes,
    size: () => held.entries.size,
    clear: () => {
      held.entries.clear()
      held.bytes = 0
    },
  }
}

/**
 * The store of one server runtime: empty when the runtime is built, emptied
 * when it is released. Each hit is named in the
 * request's page timings, which only a reader allowed the detail is shown.
 */
export const ReadSetCacheLive = Layer.effect(
  ReadSetCache,
  Effect.map(
    Effect.acquireRelease(
      Effect.sync(() => makeReadSetStore({ onHit: recordServerTimingCacheHit })),
      (store) => Effect.sync(() => store.clear())
    ),
    (store) => store.cache
  )
)

/**
 * Whether a server keeps answers at all. On: there is no setting for it, in
 * the config or in the environment. The one constant stays so that keeping
 * answers can be withdrawn in one line, and so that a test can build the
 * layer either way.
 */
export const READ_SET_CACHE_ENABLED: boolean = true

/**
 * Whether this process sends reads of the app's tables to a read replica
 * (`DATABASE_READ_REPLICA_URLS` on PostgreSQL, `replica-pool.ts`). A replica
 * answers a little behind the primary, while write generations are counted on
 * the primary's commits: an answer read there could be kept under a generation
 * its rows have not reached yet, and outlive the replica's delay by the whole
 * ceiling. Such a process keeps nothing.
 */
export const readsFromReplicas = (env: Readonly<Record<string, string | undefined>>): boolean => {
  const parsed = parseDatabaseReplicaSettings(env)
  return (
    parsed.ok &&
    parsed.settings.replicaUrls.length > 0 &&
    parseDatabaseDialectConfig(env).dialect === 'postgres'
  )
}

/**
 * The answers a runtime keeps: a store at a server's own boot, where the
 * process also learns of what other processes write (`foreign-writes-live.ts`);
 * nothing anywhere else (a CLI verb, a static build, a unit test), where no
 * mechanism vouches for the generations a kept answer would be trusted under,
 * nothing in a process that reads from replicas ({@link readsFromReplicas}),
 * and nothing at all when the store is switched off. Chosen when the runtime
 * is built, from the environment of that boot.
 */
export const readSetCacheLayerFor = (
  host: { readonly atServerBoot?: boolean },
  enabled: boolean = READ_SET_CACHE_ENABLED,
  env: Readonly<Record<string, string | undefined>> = process.env
) =>
  enabled && host.atServerBoot === true && !readsFromReplicas(env)
    ? ReadSetCacheLive
    : Layer.succeed(ReadSetCache, NO_READ_SET_CACHE)
