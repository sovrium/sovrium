/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { TRIGGER_SECRETS_VARIABLE } from '@/application/ports/contracts/trigger-secrets'
import { triggerSecretSettings } from '@/application/use-cases/tables/database-secret-settings'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { runOnRequest, toErrorResponse } from '@/presentation/api/runtime/run-effect'
import type { App } from '@/domain/models/app'
import type { Context, Next } from 'hono'

/**
 * Resolve the database secrets a records API write hands its table's
 * triggers, before the write opens its transaction, and keep them for the
 * request's program, which stamps them on its writes.
 *
 * Mounted on the records API's write routes only (create, update, batch,
 * upsert, deletion to the trash, restore): a form, an automation, an MCP tool,
 * an agent, an import or a seed never passes here, so their writes are handed
 * nothing. The caller is the signed-in person the session names, read as the
 * records routes read her role, never from the request; a signed-out visitor
 * is handed nothing. A table with no declared trigger, a role no secret marked
 * `triggers: true` lists, and an app with no such secret cost nothing. A value
 * the secret store cannot give answers the internal error before anything is
 * written.
 */
export const handTriggerSecrets =
  (app: App) =>
  async (c: Context, next: Next): Promise<Response | void> => {
    if ((app.postgres?.secrets ?? []).every((secret) => secret.triggers !== true)) return next()
    const { session, tableName, userRole } = getTableContext(c)
    if (isGuestSession(session.userId)) return next()
    const resolved = await runOnRequest(
      c,
      triggerSecretSettings({ app, role: userRole, table: tableName })
    )
    if (resolved._tag === 'Failure') return toErrorResponse(c, resolved.failure)
    if (resolved.success.length > 0) c.set(TRIGGER_SECRETS_VARIABLE, resolved.success)
    return next()
  }
