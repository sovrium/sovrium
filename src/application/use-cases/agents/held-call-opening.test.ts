/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  ApprovalDatabaseError,
  ApprovalRepository,
} from '@/application/ports/repositories/ai/approval-repository'
import { AgentApprovalStore } from '@/application/ports/services/agent-approval-store'
import { openHeldCall } from './held-call-opening'
import type { KeptRequest } from '@/application/ports/repositories/ai/approval-repository'
import type { ApprovalRecord } from '@/domain/models/app/agents/approval-record-service'

const heldFor = (requestedById: string | undefined): ApprovalRecord => ({
  id: 'held-1',
  agentName: 'errand-desk',
  agentRole: 'member',
  action: 'record.create',
  actionPayload: { action: 'record.create', table: 'arrivals' },
  status: 'pending',
  timeoutSeconds: 3600,
  createdAtMs: 0,
  expiresAtMs: 3_600_000,
  actionExecuted: false,
  executedAs: undefined,
  escalated: false,
  escalatedTo: undefined,
  escalateAfterMs: undefined,
  requestedById,
  origin: { kind: requestedById === undefined ? 'schedule' : 'chat' },
})

/** What {@link openHeldCall} answers over rows answering `kept`, and whether memory holds the call. */
const open = async (
  record: ApprovalRecord,
  kept: Effect.Effect<KeptRequest, ApprovalDatabaseError>
) => {
  const opened: string[] = []
  const outcome = await Effect.runPromise(
    openHeldCall(record).pipe(
      Effect.provideService(ApprovalRepository, {
        insertApprovalRow: () => kept,
      } as unknown as ApprovalRepository['Service']),
      Effect.provideService(AgentApprovalStore, {
        open: ({ id }: ApprovalRecord) => Effect.sync(() => void opened.push(id)),
      } as unknown as AgentApprovalStore['Service'])
    )
  )
  return { outcome, opened }
}

const unreachable = Effect.fail(new ApprovalDatabaseError({ cause: 'connection reset' }))

describe('openHeldCall', () => {
  test('holds a call whose row was written', async () => {
    expect(await open(heldFor('ines'), Effect.succeed('kept'))).toEqual({
      outcome: 'held',
      opened: ['held-1'],
    })
  })

  test('holds nothing for somebody whose account is gone', async () => {
    expect(await open(heldFor('marc'), Effect.succeed('asker-gone'))).toEqual({
      outcome: 'asker-gone',
      opened: [],
    })
  })

  test("holds no person's call while its row cannot be written", async () => {
    expect(await open(heldFor('ines'), unreachable)).toEqual({ outcome: 'unsaved', opened: [] })
  })

  test('holds a call nobody asked for by this server alone while its row cannot be written', async () => {
    expect(await open(heldFor(undefined), unreachable)).toEqual({
      outcome: 'held',
      opened: ['held-1'],
    })
  })
})
