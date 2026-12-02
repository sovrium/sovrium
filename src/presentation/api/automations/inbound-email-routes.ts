/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { acceptsUploadBody } from '@/presentation/api/middleware/request-body-limit'
import { handleInboundEmail } from './inbound-email-handler'
import type { App } from '@/domain/models/app'
import type { Context, Hono } from 'hono'

/**
 * The email trigger's relay, `POST /api/automations/:name/email`. Mounted for
 * every app, so a name that is not an email relay is answered the handler's
 * one not-found, whatever the app declares. Its body is capped by the
 * operator's `SOVRIUM_EMAIL_INBOUND_MAX_BYTES`, read as a stream in the handler,
 * not by the 1 MiB `/api/*` limit.
 */
export const chainInboundEmailRoutes = <T extends Hono>(honoApp: T, app: App): T =>
  honoApp.post(
    '/api/automations/:name/email',
    acceptsUploadBody((c: Context) => handleInboundEmail(c, app))
  ) as T
