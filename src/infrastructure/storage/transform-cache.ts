/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * In-memory LRU cache for on-the-fly image transform results.
 *
 * The first request for a given (storage key + transform params + Accept)
 * combination runs the Sharp pipeline; the produced bytes, derived
 * Content-Type, and ETag are cached so subsequent identical requests are
 * served without re-running the transform.
 *
 * The cache is a process-global module singleton — it survives across
 * requests but is scoped to a single server process. It is intentionally not
 * an Effect `Layer` resource: the download route is plain `async/await` and a
 * module singleton keeps the lookup synchronous and cheap. This mirrors the
 * in-memory rate-limiter primitive (`infrastructure/process/sliding-window-limiter.ts`)
 * — correct for single-process deployments, which matches the E2E topology.
 *
 * **Eviction**: the total byte size of cached entries is capped by the
 * operator-controlled `STORAGE_TRANSFORM_CACHE_MAX_SIZE` env var (in
 * megabytes). When inserting an entry would exceed the cap, the
 * least-recently-used entries are evicted until it fits. A `get` promotes the
 * entry to most-recently-used.
 *
 * **Lifetime**: every entry is stamped with the time it was made, and a `get`
 * past `STORAGE_TRANSFORM_CACHE_TTL_SECONDS` (default 600) after that stamp is
 * a miss that drops the entry. The time counts from when the variant was made,
 * not from its last read, so a variant read every second still expires: this
 * bounds how long a server keeps answering a variant of bytes another server
 * replaced in a shared store, which no write on this server can forget.
 */

/** A cached transform result: the produced bytes plus response metadata. */
export interface CachedTransform {
  readonly bytes: Uint8Array
  readonly contentType: string
  readonly etag: string
}

/**
 * What a whole-cache clear dropped.
 *
 * A cache hit and a fresh transform are byte-identical over HTTP — same
 * status, same bytes, same `Content-Type`, and an `ETag` derived from the
 * cache KEY rather than from cached state — so nothing on the download route
 * can witness whether the cache holds an entry. This report is therefore the
 * only oracle the operator-facing clear has, and the only feedback the action
 * gives: "dropped 14 variants, 3.2 MB".
 */
export interface ClearedTransforms {
  /** Number of derived variants dropped by this call. */
  readonly entries: number
  /** Total bytes those variants occupied. */
  readonly bytes: number
}

/** A cached transform with the time (Unix milliseconds) it was made. */
interface StampedTransform {
  readonly value: CachedTransform
  readonly madeAt: number
}

/** When a lookup happens, and how long an entry lives (both in milliseconds). */
export interface TransformCacheClock {
  readonly now: number
  readonly ttlMs: number
}

/** Default lifetime (in seconds) of a cached variant when the env var is unset. */
const DEFAULT_CACHE_TTL_SECONDS = 600

/**
 * Resolve the lifetime of a cached variant in milliseconds from
 * `STORAGE_TRANSFORM_CACHE_TTL_SECONDS`. Falls back to
 * {@link DEFAULT_CACHE_TTL_SECONDS} when the value is unset, empty, zero,
 * negative or not a number.
 */
export const resolveTransformCacheTtlMs = (
  env: Readonly<Record<string, string | undefined>>
): number => {
  const raw = env['STORAGE_TRANSFORM_CACHE_TTL_SECONDS']
  const seconds = raw !== undefined && raw.trim() !== '' ? Number(raw) : DEFAULT_CACHE_TTL_SECONDS
  const effective = Number.isFinite(seconds) && seconds > 0 ? seconds : DEFAULT_CACHE_TTL_SECONDS
  return effective * 1000
}

/** Default cache cap (in megabytes) when the env var is unset. */
const DEFAULT_CACHE_MAX_MB = 256

/**
 * Resolve the cache size cap in bytes from `STORAGE_TRANSFORM_CACHE_MAX_SIZE`
 * (a megabyte value). Falls back to {@link DEFAULT_CACHE_MAX_MB} when the env
 * var is unset, empty, or not a positive number.
 */
const resolveMaxBytes = (): number => {
  const raw = process.env['STORAGE_TRANSFORM_CACHE_MAX_SIZE']
  const mb = raw !== undefined && raw !== '' ? Number(raw) : DEFAULT_CACHE_MAX_MB
  const effective = Number.isFinite(mb) && mb > 0 ? mb : DEFAULT_CACHE_MAX_MB
  return effective * 1024 * 1024
}

/** The primitive API returned by {@link createTransformCache}. */
interface TransformCache {
  /**
   * Look up a cached transform, promoting it to most-recently-used. An entry
   * older than `clock.ttlMs` is dropped and answered as a miss.
   */
  readonly get: (key: string, clock: TransformCacheClock) => CachedTransform | undefined
  /** Insert a transform result made at `madeAt`, evicting LRU entries to honour the cap. */
  readonly set: (key: string, value: CachedTransform, madeAt: number) => void
  /**
   * Drop every cached entry whose composite key belongs to the given storage
   * key. Used when a file is deleted so stale transformed bytes are not served.
   */
  readonly evictKey: (storageKey: string) => void
  /**
   * Drop every cached entry, whatever storage key it derives from, reporting
   * the entry count and byte total dropped by THIS call. A second call with
   * no insertion in between therefore reports zero.
   */
  readonly clear: () => ClearedTransforms
}

/**
 * Construct an LRU transform cache backed by a `Map`. `Map` preserves
 * insertion order, so the first key is always the least-recently-used; a
 * `get` re-inserts the key to promote it to the tail.
 *
 * The mutable `Map` operations are encapsulated inside this factory closure,
 * matching the `createSlidingWindowLimiter` pattern — the inline ESLint
 * disables mark the deliberate stateful-cache mutations.
 */
const createTransformCache = (): TransformCache => {
  const entries = new Map<string, StampedTransform>()

  /** Drop an entry from the map, returning its byte size (0 when absent). */
  const drop = (key: string): number => {
    const entry = entries.get(key)
    if (entry === undefined) return 0
    entries.delete(key)
    return entry.value.bytes.byteLength
  }

  /**
   * Evict least-recently-used entries until `freeNeeded` bytes are available
   * under `maxBytes`. Recursive — drops one LRU entry per step.
   */
  const evictUntilFits = (freeNeeded: number, maxBytes: number): void => {
    if (currentBytes(entries) + freeNeeded <= maxBytes || entries.size === 0) return
    const lruKey = entries.keys().next().value
    if (lruKey === undefined) return
    drop(lruKey)
    evictUntilFits(freeNeeded, maxBytes)
  }

  return {
    get: (key, clock) => {
      const entry = entries.get(key)
      if (entry === undefined) return undefined
      // Expired: counted from when the variant was made, never from its last read.
      if (clock.now - entry.madeAt >= clock.ttlMs) {
        drop(key)
        return undefined
      }
      // Promote to most-recently-used: re-insert moves the key to the tail.
      entries.delete(key)
      entries.set(key, entry)
      return entry.value
    },
    set: (key, value, madeAt) => {
      const maxBytes = resolveMaxBytes()
      const size = value.bytes.byteLength
      // Drop any prior entry for this key first so the size accounting is exact.
      drop(key)
      // An entry that cannot fit even an empty cache is never retained.
      if (size > maxBytes) return
      // Evict LRU entries until the new entry fits, then insert it.
      evictUntilFits(size, maxBytes)
      entries.set(key, { value, madeAt })
    },
    evictKey: (storageKey) => {
      // Composite cache keys are `<storageKey>|<params>|<fmt>` (see
      // buildTransformCacheKey). An entry belongs to this storage key when it
      // equals the key exactly or starts with `<storageKey>|`.
      const prefix = `${storageKey}|`
      const stale = [...entries.keys()].filter(
        (cacheKey) => cacheKey === storageKey || cacheKey.startsWith(prefix)
      )
      // drop each stale entry from the mutable cache
      stale.forEach((cacheKey) => drop(cacheKey))
    },
    clear: () => {
      // Total BEFORE emptying: `currentBytes` derives the byte total from the
      // live map, so reading it after the clear would always report zero.
      // There is no separate byte accumulator to reset — emptying the map IS
      // the byte accounting reset.
      const cleared: ClearedTransforms = { entries: entries.size, bytes: currentBytes(entries) }
      entries.clear()
      return cleared
    },
  }
}

/** Sum the byte sizes of every cached entry. */
const currentBytes = (entries: ReadonlyMap<string, StampedTransform>): number =>
  [...entries.values()].reduce((total, entry) => total + entry.value.bytes.byteLength, 0)

/** Process-global singleton transform cache. */
const cache = createTransformCache()

/**
 * Look up a cached transform, promoting it to most-recently-used on a hit.
 * Returns `undefined` on a miss, and on an entry older than `clock.ttlMs`,
 * which it drops.
 */
export const getCachedTransform = (
  key: string,
  clock: TransformCacheClock
): CachedTransform | undefined => cache.get(key, clock)

/**
 * Insert a transform result made at `madeAt` (Unix milliseconds),
 * evicting least-recently-used entries until the total cached size
 * fits under the configured cap.
 */
export const setCachedTransform = (key: string, value: CachedTransform, madeAt: number): void => {
  cache.set(key, value, madeAt)
}

/**
 * Evict every cached transform derived from the given storage key.
 *
 * Each composite cache key is `<storageKey>|<params>|<fmt>`, so a single
 * storage key may back many cached transforms (one per param/format
 * combination). This drops all of them — call it whenever a file is deleted so
 * a later `GET .../files/<key>?width=…` correctly returns 404 instead of
 * serving stale cached transformed bytes.
 */
export const evictTransformCacheForKey = (storageKey: string): void => {
  cache.evictKey(storageKey)
}

/**
 * Drop every cached transform, returning the entry count and byte total this
 * call dropped.
 *
 * Backs the operator-facing `DELETE /api/admin/storage/transform-cache`.
 * Transforms are derived on demand from the stored original bytes, so this
 * discards only derived variants — the stored originals are untouched and the
 * next request rebuilds any variant it needs. Idempotent: clearing an
 * already-empty cache reports zero rather than failing.
 */
export const clearTransformCache = (): ClearedTransforms => cache.clear()
