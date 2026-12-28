/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Context } from 'hono'

/** Its name changes whenever its bytes do, so a year is safe. */
const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable'

/**
 * The answer to a request for one of the engine's own scripts, published under
 * a name that carries its digest: the same bytes for every caller, nothing read
 * from the request, so it is public and cached for good.
 */
export const answerHashedScript = (c: Context, script: string): Response => {
  // The charset is stated: such a script may hold non-ASCII words ("Sending…").
  c.header('Content-Type', 'text/javascript; charset=utf-8')
  c.header('Cache-Control', IMMUTABLE_CACHE_CONTROL)
  return c.body(script)
}
