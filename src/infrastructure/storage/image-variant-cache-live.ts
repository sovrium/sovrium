/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Clock, Effect, Layer } from 'effect'
import { ImageVariantCache } from '@/application/ports/services/image-variant-cache'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  clearTransformCache,
  evictTransformCacheForKey,
  getCachedTransform,
  resolveTransformCacheTtlMs,
  setCachedTransform,
} from './transform-cache'

/**
 * {@link ImageVariantCache} over the process's transform cache. A variant is
 * stamped with the layer's `Clock` when kept, and a read past
 * `STORAGE_TRANSFORM_CACHE_TTL_SECONDS` (read from `ProcessEnv` on every
 * read, as the size cap is on every keep) is a miss.
 */
export const ImageVariantCacheLive = Layer.effect(
  ImageVariantCache,
  Effect.gen(function* () {
    const clock = yield* Clock.Clock
    const env = yield* ProcessEnv
    return ImageVariantCache.of({
      forget: evictTransformCacheForKey,
      clear: clearTransformCache,
      read: (cacheKey) =>
        getCachedTransform(cacheKey, {
          now: clock.currentTimeMillisUnsafe(),
          ttlMs: resolveTransformCacheTtlMs(env),
        }),
      keep: (cacheKey, variant) =>
        setCachedTransform(cacheKey, variant, clock.currentTimeMillisUnsafe()),
    })
  })
)
