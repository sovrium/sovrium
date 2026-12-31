/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  ImageVariantCache,
  type CachedImageVariant,
  type ClearedImageVariants,
} from '@/application/ports/services/image-variant-cache'

/**
 * Forget every image variant derived from a stored object, after a write that
 * deleted or replaced it: a later download answers the new bytes, or 404,
 * never a variant of what was there.
 */
export const forgetImageVariants = (
  storageKey: string
): Effect.Effect<void, never, ImageVariantCache> =>
  Effect.service(ImageVariantCache).pipe(
    Effect.map((cache) => cache.forget(storageKey)),
    Effect.withSpan('buckets.forget-image-variants')
  )

/** Drop every cached image variant; the stored originals are untouched. */
export const clearImageVariants: Effect.Effect<ClearedImageVariants, never, ImageVariantCache> =
  Effect.service(ImageVariantCache).pipe(
    Effect.map((cache) => cache.clear()),
    Effect.withSpan('buckets.clear-image-variants')
  )

/**
 * The variant a download already produced under `cacheKey`, or `undefined`:
 * a hit is served without reading the stored original.
 */
export const readImageVariant = (
  cacheKey: string
): Effect.Effect<CachedImageVariant | undefined, never, ImageVariantCache> =>
  Effect.service(ImageVariantCache).pipe(
    Effect.map((cache) => cache.read(cacheKey)),
    Effect.withSpan('buckets.read-image-variant')
  )

/** Keep the variant a download produced, so the same request skips the transform next time. */
export const keepImageVariant = (
  cacheKey: string,
  variant: CachedImageVariant
): Effect.Effect<void, never, ImageVariantCache> =>
  Effect.service(ImageVariantCache).pipe(
    Effect.map((cache) => cache.keep(cacheKey, variant)),
    Effect.withSpan('buckets.keep-image-variant')
  )

/** A write program whose input names the eviction it passes down. */
type ForgetsVariants = {
  readonly forgetDerivedVariants?: ((storageKey: string) => void) | undefined
}

/**
 * A write program with its eviction read from {@link ImageVariantCache}
 * rather than handed in by the caller: the route names the program, and the
 * program forgets the variants of each object it deletes or replaces.
 *
 * The storage service already forgets the variants of every key it deletes
 * or writes over, whichever door the write came through, so this hand-off is
 * belt and braces for the doors that still name it; a caller that names none
 * (an automation step, a sheet operation) is covered by storage itself.
 */
export const forgettingImageVariants =
  <I extends ForgetsVariants, A, E, R>(program: (input: I) => Effect.Effect<A, E, R>) =>
  (input: Omit<I, 'forgetDerivedVariants'>): Effect.Effect<A, E, R | ImageVariantCache> =>
    Effect.flatMap(Effect.service(ImageVariantCache), (cache) =>
      // The input is the program's own minus the one member supplied here.
      program({ ...input, forgetDerivedVariants: cache.forget } as I)
    )
