/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context, Effect } from 'effect'
import { Hono } from 'hono'
import { ApprovalRepository } from '@/application/ports/repositories/ai/approval-repository'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { AgentApprovalStore } from '@/application/ports/services/agent-approval-store'
import { getApproval, putApproval } from '@/infrastructure/ai/agents/agent-approval-store'
import { AgentApprovalStoreLive } from '@/infrastructure/ai/agents/agent-approval-store-live'
import { domainContextMiddleware } from '@/infrastructure/server/request-services'
import { chainAgentApprovalRoutes } from './approval-routes'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'
import type { ApprovalRecord } from '@/domain/models/app/agents/approval-record-service'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'

/**
 * Who lists, reads and decides an agent's approvals — the three approval
 * routes against one matrix of callers. The trigger grant is consulted before
 * the approval is looked up, so a caller outside it gets the unknown-agent
 * answer whatever the approval id; inside it, the routes answer on their own
 * terms (a decided approval answers 409 — proof the gate let the caller through
 * without reaching the approver's account lookup).
 */

const ROLES: Readonly<Record<string, string>> = { 'u-member': 'member', 'u-admin': 'admin' }

const app = {
  name: 'atelier-compta',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  agents: [
    {
      name: 'ledger-bot',
      role: 'viewer',
      systemPrompt: 'You reconcile the general ledger.',
      permissions: { type: 'agent', trigger: ['admin'] },
      approval: { mode: 'all', timeout: 3600 },
    },
    {
      name: 'public-bot',
      role: 'member',
      systemPrompt: 'You answer visitors.',
      permissions: { type: 'agent', trigger: 'all' },
      approval: { mode: 'all', timeout: 3600 },
    },
  ],
} as unknown as App

const approval = (id: string, agentName: string, status: ApprovalRecord['status']) =>
  ({
    id,
    agentName,
    agentRole: 'viewer',
    action: 'record.read',
    actionPayload: { table: 'invoices' },
    status,
    timeoutSeconds: 3600,
    createdAtMs: Date.now(),
    expiresAtMs: Date.now() + 3_600_000,
    actionExecuted: false,
    executedAs: undefined,
    escalated: false,
    escalatedTo: undefined,
    escalateAfterMs: undefined,
    requestedById: undefined,
  }) satisfies ApprovalRecord

const PENDING = `matrix-pending-${crypto.randomUUID()}`
const DECIDED = `matrix-decided-${crypto.randomUUID()}`
const PUBLIC_PENDING = `matrix-public-${crypto.randomUUID()}`
putApproval(approval(PENDING, 'ledger-bot', 'pending'))
putApproval(approval(DECIDED, 'ledger-bot', 'approved'))
putApproval(approval(PUBLIC_PENDING, 'public-bot', 'pending'))

const approvalStore = Effect.runSync(
  Effect.service(AgentApprovalStore).pipe(Effect.provide(AgentApprovalStoreLive))
)

const domainContext = Context.make(AuthRepository, {
  getUserRole: (userId: string) => Effect.succeed(ROLES[userId]),
} as unknown as AuthRepository['Service']).pipe(
  Context.add(AgentApprovalStore, approvalStore),
  // No row keeps a request this server does not hold: every approval here is in memory.
  Context.add(ApprovalRepository, {
    findAgentApprovalRow: () => Effect.void,
    listAgentApprovalRows: () => Effect.succeed([]),
  } as unknown as ApprovalRepository['Service'])
) as unknown as DomainContext

/** The approval routes, called as `userId` (or with no session). */
const server = (userId: string | undefined) => {
  const hono = new Hono()
  hono.use('*', domainContextMiddleware(domainContext))
  hono.use('*', async (c, next) => {
    if (userId !== undefined) {
      c.set('session' as never, { id: `s-${userId}`, userId } as unknown as UserSession as never)
    }
    await next()
  })
  return chainAgentApprovalRoutes(hono, app)
}

const answer = async (hono: Hono, method: 'GET' | 'POST', path: string) => {
  const response = await hono.request(path, { method })
  return { status: response.status, body: await response.text() }
}

/** [route, method, path on ledger-bot, the same path on an undeclared agent] */
const routes = (id: string) =>
  [
    ['list', 'GET', '/api/agents/ledger-bot/approvals', '/api/agents/no-such-bot/approvals'],
    [
      'read',
      'GET',
      `/api/agents/ledger-bot/approvals/${id}`,
      `/api/agents/no-such-bot/approvals/${id}`,
    ],
    [
      'approve',
      'POST',
      `/api/agents/ledger-bot/approvals/${id}/approve`,
      `/api/agents/no-such-bot/approvals/${id}/approve`,
    ],
    [
      'reject',
      'POST',
      `/api/agents/ledger-bot/approvals/${id}/reject`,
      `/api/agents/no-such-bot/approvals/${id}/reject`,
    ],
  ] as const

describe('agent approval routes follow the trigger grant', () => {
  for (const [caller, userId] of [
    ['a caller with no session', undefined],
    ['a member outside the grant', 'u-member'],
  ] as const) {
    for (const id of [PENDING, 'made-up-approval-id']) {
      for (const [route, method, path, unknownPath] of routes(id)) {
        test(`${caller}: ${route} of ${id === PENDING ? 'a real' : 'a made-up'} approval answers as an unknown agent`, async () => {
          const hono = server(userId)
          const unknown = await answer(hono, method, unknownPath)
          expect(unknown.status).toBe(404)
          expect(await answer(hono, method, path)).toEqual(unknown)
        })
      }
    }
  }

  test('a refused decision leaves the approval pending', async () => {
    const hono = server('u-member')
    await answer(hono, 'POST', `/api/agents/ledger-bot/approvals/${PENDING}/approve`)
    expect(getApproval(PENDING)?.status).toBe('pending')
  })

  test('an admin outside the role list lists, reads and reaches the decision', async () => {
    const hono = server('u-admin')
    const list = await answer(hono, 'GET', '/api/agents/ledger-bot/approvals')
    expect(list.status).toBe(200)
    expect(list.body).toContain(PENDING)
    expect((await answer(hono, 'GET', `/api/agents/ledger-bot/approvals/${PENDING}`)).status).toBe(
      200
    )
    const decided = await answer(
      hono,
      'POST',
      `/api/agents/ledger-bot/approvals/${DECIDED}/approve`
    )
    expect(decided.status).toBe(409)
    const madeUp = await answer(hono, 'POST', '/api/agents/ledger-bot/approvals/made-up/approve')
    const unknownAgent = await answer(
      hono,
      'POST',
      '/api/agents/no-such-bot/approvals/made-up/approve'
    )
    expect(madeUp.status).toBe(404)
    expect(madeUp.body).not.toEqual(unknownAgent.body)
  })

  test('on an agent open to everyone, a decision with no session still answers 401', async () => {
    const hono = server(undefined)
    const read = await answer(hono, 'GET', `/api/agents/public-bot/approvals/${PUBLIC_PENDING}`)
    expect(read.status).toBe(200)
    const decide = await answer(
      hono,
      'POST',
      `/api/agents/public-bot/approvals/${PUBLIC_PENDING}/approve`
    )
    expect(decide.status).toBe(401)
    expect(getApproval(PUBLIC_PENDING)?.status).toBe('pending')
  })
})
