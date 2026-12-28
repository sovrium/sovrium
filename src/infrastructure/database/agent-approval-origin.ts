/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where a held call came from, as its row in `automation_approval_requests` keeps
 * it: its run in `agent_run_id`, its received message's id in `message`, the rest
 * in the `origin` JSON.
 */

import type { ApprovalOrigin } from '@/domain/models/app/agents/approval-record-service'

/** The columns a request's origin is kept in: its run, its message id, the rest as JSON. */
export const originColumns = (origin: ApprovalOrigin | undefined) =>
  origin === undefined
    ? {}
    : {
        origin: {
          kind: origin.kind,
          ...(origin.automation === undefined ? {} : { automation: origin.automation }),
          ...(origin.asStaff === true ? { asStaff: true } : {}),
          ...(origin.visitor === true ? { visitor: true } : {}),
        },
        ...(origin.runId === undefined ? {} : { agentRunId: origin.runId }),
        ...(origin.messageId === undefined ? {} : { message: origin.messageId }),
      }

/** The columns {@link originOf} reads. */
interface KeptOrigin {
  readonly agentRunId: string | null
  readonly message: string | null
  readonly origin: unknown
}

const ORIGIN_KINDS: ReadonlySet<string> = new Set([
  'mail',
  'automation',
  'schedule',
  'chat',
  'execute',
])

/** The origin a row keeps, read back; none for a row written before it was kept. */
export const originOf = (row: KeptOrigin): ApprovalOrigin | undefined => {
  const origin = (row.origin ?? {}) as Readonly<Record<string, unknown>>
  const { kind, automation, asStaff, visitor } = origin
  if (typeof kind !== 'string' || !ORIGIN_KINDS.has(kind)) return undefined
  return {
    kind: kind as ApprovalOrigin['kind'],
    ...(row.agentRunId === null ? {} : { runId: row.agentRunId }),
    ...(typeof automation === 'string' ? { automation } : {}),
    ...(asStaff === true ? { asStaff } : {}),
    ...(visitor === true ? { visitor } : {}),
    ...(row.message === null ? {} : { messageId: row.message }),
  }
}
