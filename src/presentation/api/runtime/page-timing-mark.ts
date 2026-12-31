/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { markPageTimingCaller } from '@/application/ports/contracts/page-timing-caller'
import { consoleAdmits } from '@/domain/models/app/auth/passkeys-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Context } from 'hono'

/**
 * Mark this request's answer as a PAGE drawn for `session`, so the
 * `Server-Timing` middleware gives it the header: the detail for a caller the
 * console's admin gate admits (the engine's one authorisation evaluator), the
 * phases for anyone else signed in, and nothing at all for a visitor who is not
 * signed in.
 *
 * Called by the two page funnels (a served page, a mounted console page) once
 * the answer is known to be a page and the page cache has been decided.
 */
export const markPageAnswerTiming = (
  c: Context,
  session: SessionInfo | undefined,
  app: App
): void => {
  if (session === undefined) return
  markPageTimingCaller(c, consoleAdmits(session, app) ? 'administrator' : 'member')
}
