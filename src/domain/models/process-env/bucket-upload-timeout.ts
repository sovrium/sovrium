/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `BUCKET_UPLOAD_TIMEOUT_MS`: the longest an upload to a bucket may take in
 * all, from its first byte to the store holding it. The upload routes cut the
 * request at it, and the store's own write is bounded by it too.
 */

import { MAX_TIMER_MS } from '@/domain/models/process-env/ai/speech'
import { parsePositiveIntEnv } from '@/domain/models/process-env/positive-int-env'

/** The longest an upload may take in all when `BUCKET_UPLOAD_TIMEOUT_MS` is unset: ten minutes. */
export const DEFAULT_BUCKET_UPLOAD_TIMEOUT_MS = 600_000

/**
 * `BUCKET_UPLOAD_TIMEOUT_MS`, or ten minutes when it is unset or not a whole
 * number above zero; capped at what a timer can hold, past which the runtime
 * would fire it at once.
 */
export const bucketUploadTimeoutMs = (
  env: Readonly<Record<string, string | undefined>> = process.env
): number =>
  Math.min(
    parsePositiveIntEnv(env['BUCKET_UPLOAD_TIMEOUT_MS']) ?? DEFAULT_BUCKET_UPLOAD_TIMEOUT_MS,
    MAX_TIMER_MS
  )
