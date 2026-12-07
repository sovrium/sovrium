/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  ImageTransformService,
  type ImageTransformError,
} from '@/application/ports/services/image-transform-service'

/**
 * The container format an uploaded image's own header names (`png`, `jpeg`,
 * `webp`, …), never the type its uploader declared: bytes that are no image
 * the pipeline recognises fail.
 */
export const readImageFormat = (
  bytes: Uint8Array
): Effect.Effect<string, ImageTransformError, ImageTransformService> =>
  Effect.flatMap(ImageTransformService, (images) => images.readFormat(bytes)).pipe(
    Effect.withSpan('buckets.read-image-format')
  )
