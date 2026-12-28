/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { answerHashedScript } from '@/presentation/api/runtime/hashed-script'
import { FORM_RUNTIME_ASSET_PATH } from '@/presentation/render/forms/form-runtime-asset'
import { FORM_RUNTIME_SCRIPT } from '@/presentation/render/forms/form-runtime-script'
import type { Hono } from 'hono'

/**
 * `GET /assets/form-runtime-<hash>.js` — the form runtime, the one script every
 * form of a page shares.
 *
 * Engine code only, the same for every app: each form keeps its own settings in
 * a JSON block beside it, which this script reads.
 */
export function setupFormRuntimeAssetRoutes(honoApp: Readonly<Hono>): Readonly<Hono> {
  return (honoApp as Hono).get(FORM_RUNTIME_ASSET_PATH, (c) =>
    answerHashedScript(c, FORM_RUNTIME_SCRIPT)
  )
}
