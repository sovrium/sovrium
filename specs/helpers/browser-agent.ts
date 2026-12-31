/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import { BROWSER_STEP, PORTAL_SECRETS } from '@/specs/fixtures/browser'
import { engineOfDatabaseUrl } from '@/specs/fixtures/inprocess-engine-binding'
import { selectRows } from '@/specs/fixtures/organizations-core'
import type { AppEncoded } from '@/domain/models/app'
import type { AiTestRequest } from '@/specs/fixtures/ai'
import type { ExecuteQueryFn, StartedServer } from '@/specs/fixtures/types'

/**
 * What the two browser agent spec files share: the agent's own behaviour
 * (`specs/automations/actions/browser/agent.spec.ts`) and the protection of
 * the secrets it types (`specs/automations/actions/browser/agent-secrets.spec.ts`).
 */

/** An app whose automations are webhook-triggered browser agents (`name` → props). */
export const agentApp = (
  automations: Readonly<Record<string, Record<string, unknown>>>,
  extra: Partial<AppEncoded> = {}
): AppEncoded =>
  ({
    name: 'portal-agents',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    env: Object.keys(PORTAL_SECRETS).map((key) => ({ key, required: false })),
    automations: Object.entries(automations).map(([name, props]) => ({
      name,
      trigger: { type: 'webhook', method: 'POST' },
      actions: [{ name: BROWSER_STEP, type: 'browser', operator: 'agent', props }],
    })),
    ...extra,
  }) as AppEncoded

/** The id of the pending approval a parked run is waiting on. */
export const pendingApprovalOf = async (
  executeQuery: ExecuteQueryFn,
  runId: string
): Promise<string> => {
  const pending = await executeQuery(
    `SELECT id FROM system.automation_approval_requests WHERE run_id = $1 AND status = 'pending'`,
    [runId]
  )
  expect(pending.rows).toHaveLength(1)
  return String(pending.rows[0].id)
}

/** The same approval, on the database the server was booted with. */
export const approvalWaitingOn = async (
  executeQuery: ExecuteQueryFn,
  server: Pick<StartedServer, 'databaseUrl'>,
  runId: string
): Promise<string> => {
  const { sql, params } = selectRows(
    engineOfDatabaseUrl(server.databaseUrl),
    'system.automation_approval_requests',
    { run_id: runId, status: 'pending' }
  )
  const pending = await executeQuery(sql, [...params])
  expect(pending.rows).toHaveLength(1)
  return String(pending.rows[0].id)
}

/** The content of every tool result the model was sent, across all its requests. */
export const toolResultsOf = (requests: readonly AiTestRequest[]): string =>
  requests
    .flatMap((r) => r.messages ?? [])
    .filter((m) => m.role === 'tool')
    .map((m) => m.content)
    .join('\n')
