/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { FORM_RUNTIME_ASSET_PATH } from '@/presentation/render/forms/form-runtime-asset'
import { FORM_RUNTIME_SCRIPT } from '@/presentation/render/forms/form-runtime-script'
import type { Hono } from 'hono'

/** Its name changes whenever its bytes do, so a year is safe. */
const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable'

/**
 * `GET /assets/form-runtime-<hash>.js` — the form runtime, the one script every
 * form of a page shares.
 *
 * Engine code only: the same bytes for every caller and every app, nothing read
 * from the request, so it is public and cached for good under its hashed name.
 * Each form keeps its own settings in a JSON block beside it, which this script
 * reads.
 */
export function setupFormRuntimeAssetRoutes(honoApp: Readonly<Hono>): Readonly<Hono> {
  return (honoApp as Hono).get(FORM_RUNTIME_ASSET_PATH, (c) => {
    // The charset is stated: the runtime holds non-ASCII words ("Sending…").
    c.header('Content-Type', 'text/javascript; charset=utf-8')
    c.header('Cache-Control', IMMUTABLE_CACHE_CONTROL)
    return c.body(FORM_RUNTIME_SCRIPT)
  })
}
