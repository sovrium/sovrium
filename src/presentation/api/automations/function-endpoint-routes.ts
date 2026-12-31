/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { declaresFunctionEndpoint } from '@/domain/models/app/automations/trigger/webhook-function-validation'
import { handsFilesOn, holdsBodyTo } from '@/presentation/api/middleware/request-body-limit'
import { handleFunctionEndpoint } from './function-endpoint-handler'
import type { App } from '@/domain/models/app'
import type { Context, Hono } from 'hono'

/** The largest body a function endpoint accepts: 1 MB, answered `413` past it, before any run. */
export const FUNCTION_BODY_LIMIT_BYTES = 1024 * 1024

/**
 * `/fn/*`, registered only when an automation declares a function endpoint:
 * an app with none keeps `/fn/...` for its pages. Every method is routed to one
 * handler, so an undeclared method, an unknown path and a closed endpoint are
 * answered there. The body limit is fixed (not `API_BODY_LIMIT_BYTES`): a
 * function's contract is 1 MB whatever the API's is. `/fn/*` sits outside
 * `/api/*`, so the page renderer, its cache and the sitemap never see it.
 */
export const chainFunctionEndpointRoutes = <T extends Hono>(honoApp: T, app: App): T =>
  declaresFunctionEndpoint(app)
    ? (honoApp.on(
        ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        '/fn/*',
        holdsBodyTo(FUNCTION_BODY_LIMIT_BYTES)(
          handsFilesOn((c: Context) => handleFunctionEndpoint(c, app))
        )
      ) as T)
    : honoApp
