/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context } from 'effect'

/** What a whole-cache clear dropped: the variants and the bytes they held. */
export interface ClearedImageVariants {
  readonly entries: number
  readonly bytes: number
}

/** A variant the download route produced: its bytes, their type, and the `ETag` it is served under. */
export interface CachedImageVariant {
  readonly bytes: Uint8Array
  readonly contentType: string
  readonly etag: string
}

/**
 * The derived variants of stored images (a resize, a format) the download
 * route keeps in memory.
 *
 * A write that deletes or replaces a stored object forgets every variant
 * derived from its key, or the next download answers the bytes it replaced
 * (or a variant of a file that is gone). A download reads a variant before
 * any storage read, and keeps the one it produced. Every member is
 * synchronous: the cache is process memory, and a write passes `forget` down
 * to the step that removes the object.
 */
export class ImageVariantCache extends Context.Service<
  ImageVariantCache,
  {
    /** Forget every variant derived from one storage key. */
    readonly forget: (storageKey: string) => void
    /** Drop every variant, reporting what was dropped. */
    readonly clear: () => ClearedImageVariants
    /** The variant kept under one transform-cache key, made the most recently used; `undefined` on a miss. */
    readonly read: (cacheKey: string) => CachedImageVariant | undefined
    /** Keep a produced variant, dropping the least recently used ones past the cache's cap. */
    readonly keep: (cacheKey: string, variant: CachedImageVariant) => void
  }
>()('ImageVariantCache') {}
