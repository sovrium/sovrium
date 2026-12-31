/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A call an agent holds for approval, once the run that raised it was emptied
 * with the account of the person it was about, or deleted from the history: no
 * answer runs it, whether this server still holds the request, with the turn it
 * paused, or only its row does. A request no row ever kept is answered as ever.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { afterAll, describe, expect, spyOn, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Context, Effect, Layer, Option } from 'effect'
import { Hono } from 'hono'
import {
  ApprovalDatabaseError,
  ApprovalRepository,
} from '@/application/ports/repositories/ai/approval-repository'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import {
  AgentApprovalStore,
  type ApprovalContinuation,
} from '@/application/ports/services/agent-approval-store'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { mirrorApprovalCreate, mirrorRecordOf } from '@/application/use-cases/agents/approval'
import { closeExpiredCalls } from '@/application/use-cases/agents/held-call-sweep'
import { reachOfInstanceJob } from '@/domain/models/app/auth/organization-reach-service'
import { getApproval, updateApproval } from '@/infrastructure/ai/agents/agent-approval-store'
import { AgentApprovalStoreLive } from '@/infrastructure/ai/agents/agent-approval-store-live'
import { purgeAccount } from '@/infrastructure/database/account-purge'
import { liveErasureSeams } from '@/infrastructure/database/account-purge-objects'
import { emptyRuns } from '@/infrastructure/database/account-purge-run-people'
import { pruneExpiredAutomationRuns } from '@/infrastructure/database/automation-run-retention'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { ApprovalRepositoryLive } from '@/infrastructure/database/repositories/ai/approval-repository-live'
import { domainContextMiddleware } from '@/infrastructure/server/request-services'
import { chainAgentApprovalRoutes } from './approval-routes'
import { chainAiChatApprovalRoutes } from './chat-approval-routes'
import { holdChatTurn, holdsChatTurn, type HeldChatTurn } from './chat-stream-events'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'
import type { ApprovalRecord } from '@/domain/models/app/agents/approval-record-service'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'

const app = {
  name: 'atelier-compta',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ id: 1, name: 'leads', fields: [{ id: 1, name: 'email', type: 'email' }] }],
  agents: [
    {
      name: 'ledger-bot',
      role: 'viewer',
      systemPrompt: 'You reconcile the general ledger.',
      permissions: { type: 'agent', trigger: ['admin'] },
      approval: { mode: 'all', timeout: 3600 },
    },
  ],
} as unknown as App

const sqlite = new SqliteDatabase(':memory:')
migrate(drizzle({ client: sqlite }), {
  migrationsFolder: join(import.meta.dir, '../../../../drizzle/sqlite'),
})
sqlite.run(
  `INSERT INTO system_automation_definitions (id, name, trigger, actions, created_at, updated_at) VALUES ('a1', 'triage', '{}', '[]', 0, 0)`
)
sqlite.run('PRAGMA foreign_keys = ON')
const client = makeSerializedSqliteClient(sqlite, {
  logQuery: () => undefined,
}) as unknown as PortableDb
const dialect = dialectOf('sqlite')

afterAll(() => sqlite.close())

const services = Effect.runSync(
  Effect.scoped(
    Layer.build(
      Layer.mergeAll(
        AgentApprovalStoreLive,
        ApprovalRepositoryLive.pipe(Layer.provide(Layer.succeed(Database, { client, dialect })))
      )
    )
  )
)
const store = Context.get(services, AgentApprovalStore)
const rows = Context.get(services, ApprovalRepository)

/** What happens once a request was read and before the route goes on, one time. */
let onceRead: (() => Promise<unknown>) | undefined
/** What happens once a read began and before it reaches the rows, one time. */
let beforeRead: (() => Promise<unknown>) | undefined
const takeBeforeRead = Effect.promise(async () => {
  const act = beforeRead
  beforeRead = undefined
  await act?.()
})
/** Whether the rows can be reached at all. */
let isReachable = true
/** The one request whose row cannot be written, when there is one. */
let unwritable: string | undefined

const refused = Effect.fail(new ApprovalDatabaseError({ cause: 'connection reset' }))

/** The rows as the routes reach them: refused for a while, or changed right after a read. */
const reachedRows: ApprovalRepository['Service'] = {
  ...rows,
  findAgentApprovalRow: (id) =>
    isReachable
      ? Effect.tap(Effect.andThen(takeBeforeRead, rows.findAgentApprovalRow(id)), () =>
          Effect.promise(async () => {
            const act = onceRead
            onceRead = undefined
            await act?.()
          })
        )
      : refused,
  listAgentApprovalRows: (name) =>
    isReachable ? Effect.andThen(takeBeforeRead, rows.listAgentApprovalRows(name)) : refused,
  decideAgentApprovalRow: (record) => (isReachable ? rows.decideAgentApprovalRow(record) : refused),
  expireAgentCall: (id, payload) =>
    id === unwritable ? refused : rows.expireAgentCall(id, payload),
  updateApprovalRow: (record) => (isReachable ? rows.updateApprovalRow(record) : refused),
}

const hono = (() => {
  const server = new Hono()
  const domainContext = services.pipe(
    Context.add(ApprovalRepository, reachedRows),
    Context.add(ProcessEnv, { AI_PROVIDER: 'mock' }),
    Context.add(AuthRepository, {
      getUserRole: () => Effect.succeed('admin'),
    } as unknown as AuthRepository['Service'])
  )
  server.use('*', domainContextMiddleware(domainContext as unknown as DomainContext))
  server.use('*', async (c, next) => {
    c.set('session' as never, { id: 's1', userId: 'admin' } as unknown as UserSession as never)
    await next()
  })
  return chainAiChatApprovalRoutes(chainAgentApprovalRoutes(server, app), app)
})()

const ask = async (id: string, decision?: 'approve' | 'reject') => {
  const path = `/api/agents/ledger-bot/approvals/${id}${decision === undefined ? '' : `/${decision}`}`
  const response = await hono.request(path, { method: decision === undefined ? 'GET' : 'POST' })
  return { status: response.status, text: await response.text() }
}

/** Whether the list of the agent's requests shows `text`. */
const listShows = async (text: string) =>
  (await (await hono.request('/api/agents/ledger-bot/approvals')).text()).includes(text)

/**
 * A call an agent holds for approval, raised in the run `runId` (or in none),
 * and the turn it paused, as this server keeps them unless it restarted since
 * (`kept`), and as its row does unless it could not be written (`mirrored`).
 */
const heldBy = async (
  runId: string,
  kept = true,
  { mirrored = true, inRun = true }: { mirrored?: boolean; inRun?: boolean } = {}
): Promise<string> => {
  const id = `held-${runId}`
  if (inRun)
    sqlite.run(
      `INSERT INTO system_automation_runs (id, automation_id, trigger_name, status, trigger_data, started_at, completed_at, created_at) VALUES (?, 'a1', 'inbox', 'completed', '{"from":"mia@desk.example"}', 0, 1000, 0)`,
      [runId]
    )
  const record: ApprovalRecord = {
    id,
    agentName: 'ledger-bot',
    agentRole: 'viewer',
    action: 'record.create',
    actionPayload: { action: 'record.create', table: 'leads', data: { email: 'mia@desk.example' } },
    status: 'pending',
    timeoutSeconds: 3600,
    createdAtMs: Date.now(),
    expiresAtMs: Date.now() + 3_600_000,
    actionExecuted: false,
    executedAs: undefined,
    escalated: false,
    escalatedTo: undefined,
    escalateAfterMs: undefined,
    requestedById: undefined,
    origin: inRun ? { kind: 'mail', runId, messageId: '<1@desk.example>' } : { kind: 'execute' },
  }
  if (kept)
    await Effect.runPromise(
      store.open(record, { call: { id: 'c1' } } as unknown as ApprovalContinuation)
    )
  if (mirrored)
    await Effect.runPromise(
      mirrorApprovalCreate(mirrorRecordOf(record)).pipe(
        Effect.provideService(ApprovalRepository, rows)
      )
    )
  return id
}

const emptyRun = (runId: string) => client.transaction((tx) => emptyRuns({ tx, dialect }, [runId]))

const row = (id: string) =>
  sqlite
    .query(
      `SELECT status, message, action_payload, execution, approvers, action_executed FROM system_automation_approval_requests WHERE id = ?`
    )
    .get(id)

const CLOSED = {
  status: 'rejected',
  message: null,
  action_payload: null,
  execution: null,
  approvers: null,
  action_executed: 0,
}

describe('a call held by an agent of an emptied run', () => {
  test('is decided as any other while its run keeps its values', async () => {
    const id = await heldBy('living')
    expect((await ask(id)).text).toContain('mia@desk.example')
    expect((await ask(id, 'reject')).status).toBe(200)
    expect(row(id)).toMatchObject({ status: 'rejected', message: '<1@desk.example>' })
  })

  test('answers a conflict to an approval, and runs nothing', async () => {
    const id = await heldBy('emptied')
    await emptyRun('emptied')
    expect(getApproval(id)?.status).toBe('pending')
    expect((await ask(id, 'approve')).status).toBe(409)
    expect(row(id)).toEqual(CLOSED)
    // Nothing is left on the server either: neither the call nor the paused turn.
    expect(getApproval(id)).toMatchObject({ status: 'rejected', actionPayload: {} })
    expect(Option.isNone(await Effect.runPromise(store.takeContinuation(id)))).toBe(true)
  })

  test('answers the same once the server restarted, and reads as closed with no value', async () => {
    const id = await heldBy('restarted', false)
    await emptyRun('restarted')
    expect(getApproval(id)).toBeUndefined()
    const shown = await ask(id)
    expect(shown.text).not.toContain('desk.example')
    expect(JSON.parse(shown.text)).toMatchObject({
      agent: 'ledger-bot',
      status: 'rejected',
      action: '',
      arguments: {},
      actionExecuted: false,
      origin: { kind: 'mail', runId: 'restarted' },
    })
    expect((await ask(id, 'approve')).status).toBe(409)
  })

  test('takes back nothing from a call that was running as the run was emptied', async () => {
    const id = await heldBy('running')
    await Effect.runPromise(store.decide(id, { status: 'approved' }))
    await emptyRun('running')
    const ran = {
      ...getApproval(id)!,
      actionExecuted: true,
      execution: { outcome: 'failed', code: 'X', message: 'mia@desk.example' } as const,
    }
    await Effect.runPromise(rows.updateApprovalRow(mirrorRecordOf(ran)))
    expect(row(id)).toEqual(CLOSED)
  })
})

/** Neither the call nor the paused turn is left on the server, and no answer runs it. */
const expectGone = async (id: string) => {
  expect(await listShows(`"${id}"`)).toBe(false)
  expect((await ask(id)).status).toBe(404)
  expect((await ask(id, 'approve')).status).toBe(404)
  expect(getApproval(id)).toBeUndefined()
  expect(Option.isNone(await Effect.runPromise(store.takeContinuation(id)))).toBe(true)
}

describe('a call held by an agent of a run the history no longer holds', () => {
  test('goes with the account whose received email started the run', async () => {
    for (const [id, role] of [
      ['boss', 'admin'],
      ['mia', 'member'],
    ])
      sqlite.run(
        'INSERT INTO auth_user (id, name, email, email_verified, role, created_at, updated_at) VALUES (?, ?, ?, 1, ?, 0, 0)',
        [id!, id!, `${id}@desk.example`, role!]
      )
    const id = await heldBy('received')
    const restarted = await heldBy('received-before-restart', false)
    const other = await heldBy('received-from-another')
    for (const [run, from] of [
      ['received', 'mia'],
      ['received-before-restart', 'mia'],
      ['received-from-another', 'zoe'],
    ])
      sqlite.run(
        `INSERT INTO system_inbound_emails (id, automation_name, source, message_id, thread_id, from_address, subject, size_bytes, received_at, status, run_id) VALUES (?, 'triage', 'desk', ?, 't', ?, 's', 1, 0, 'accepted', ?)`,
        [`mail-${run}`, run!, `${from}@desk.example`, run!]
      )
    expect((await ask(id)).status).toBe(200)

    const erased = await purgeAccount(
      'mia',
      [],
      { ...app, runs: app } as unknown as Parameters<typeof purgeAccount>[2],
      liveErasureSeams({ client, dialect })
    )

    expect(erased._tag).toBe('Erased')
    await expectGone(id)
    await expectGone(restarted)
    expect((await ask(other, 'reject')).status).toBe(200)
  })

  test('goes with the run the retention window deletes', async () => {
    const id = await heldBy('expired')
    await pruneExpiredAutomationRuns({ client, dialect })
    await expectGone(id)
  })

  test('goes with the values of a run emptied, when no row ever kept it', async () => {
    const id = await heldBy('emptied-unmirrored', true, { mirrored: false })
    const decided = await heldBy('emptied-unmirrored-too', true, { mirrored: false })
    onceRead = () => emptyRun('emptied-unmirrored-too')
    expect((await ask(decided, 'approve')).status).toBe(404)
    await emptyRun('emptied-unmirrored')
    expect(await listShows('mia@desk.example')).toBe(false)
    await expectGone(id)
  })

  test('is said forgotten in the log, with no value of it', async () => {
    const id = await heldBy('unrecorded', true, { mirrored: false })
    sqlite.run(`DELETE FROM system_automation_runs WHERE id = 'unrecorded'`)
    const said: string[] = []
    const written = spyOn(process.stderr, 'write').mockImplementation((text) => {
      said.push(String(text))
      return true
    })
    try {
      await expectGone(id)
    } finally {
      written.mockRestore()
    }
    const lines = said.filter((line) => line.includes(id))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('unrecorded')
    expect(lines[0]).not.toContain('desk.example')
  })

  test('is still answered when no row ever kept it and its run is there', async () => {
    const id = await heldBy('unmirrored', true, { mirrored: false })
    expect(await listShows(`"${id}"`)).toBe(true)
    expect((await ask(id)).status).toBe(200)
    expect((await ask(id, 'reject')).status).toBe(200)
  })

  test('is still answered when no run raised it and no row kept it', async () => {
    const id = await heldBy('asked-directly', true, { mirrored: false, inRun: false })
    expect(await listShows(`"${id}"`)).toBe(true)
    expect((await ask(id, 'reject')).status).toBe(200)
  })

  test('is read while the rows cannot be reached, and decided once they can', async () => {
    const id = await heldBy('unreachable')
    const asked = getApproval(id)
    isReachable = false
    try {
      expect(await listShows(`"${id}"`)).toBe(true)
      expect((await ask(id)).status).toBe(200)
      const rejected = await ask(id, 'reject')
      expect(rejected.status).toBe(503)
      expect(rejected.text).toMatch(/try again/i)
      expect(rejected.text).not.toMatch(/connection|database|row/i)
      expect((await ask(id, 'approve')).status).toBe(503)
      // The call waits on, whole.
      expect(getApproval(id)).toEqual(asked)
    } finally {
      isReachable = true
    }
    expect((await ask(id, 'reject')).status).toBe(200)
    expect(row(id)).toMatchObject({ status: 'rejected' })
    expect(Option.isNone(await Effect.runPromise(store.takeContinuation(id)))).toBe(true)
  })
})

describe('a call held in a chat while the rows cannot be written', () => {
  test('keeps its paused turn, and the person is told to decide again', async () => {
    const id = await heldBy('chat-unreachable')
    holdChatTurn(id, { userId: 'admin', sessionId: 's1' } as unknown as HeldChatTurn)
    isReachable = false
    try {
      const decided = await hono.request(`/api/ai/chat/approvals/${id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ decision: 'approve' }),
      })
      expect(decided.status).toBe(503)
      expect(await decided.text()).toMatch(/try again/i)
      expect(holdsChatTurn(id, 'admin')).toBe(true)
      expect(getApproval(id)?.status).toBe('pending')
    } finally {
      isReachable = true
    }
  })
})

/** What the rows answer to a call asked for `requestedById`. */
const keptFor = (requestedById: string) =>
  Effect.runPromise(
    rows.insertApprovalRow({
      id: `asked-by-${requestedById}`,
      status: 'pending',
      agentName: 'ledger-bot',
      actionPayload: { action: 'record.create' },
      actionExecuted: false,
      timeoutSeconds: 3600,
      expiresAt: new Date(Date.now() + 3_600_000),
      requestedById,
    } as unknown as Parameters<typeof rows.insertApprovalRow>[0])
  )

describe('a call asked for an account', () => {
  test('is written for one that is there, and for one that is gone nothing is', async () => {
    sqlite.run(
      `INSERT INTO auth_user (id, name, email, created_at, updated_at) VALUES ('ines', 'ines', 'ines@desk.example', 0, 0)`
    )
    expect(await keptFor('ines')).toBe('kept')
    expect(await keptFor('marc')).toBe('asker-gone')
    expect(row('asked-by-ines')).toMatchObject({ status: 'pending' })
    expect(row('asked-by-marc')).toBeNull()
  })
})

/** One pass of the clock over the rows as they can be reached. */
const pass = () =>
  Effect.runPromise(
    closeExpiredCalls(app).pipe(
      Effect.provideService(ApprovalRepository, reachedRows),
      Effect.provideService(AgentApprovalStore, store),
      withinReach(reachOfInstanceJob(app))
    )
  )

/** A held call whose deadline has passed, here and on its row. */
const overdue = async (name: string): Promise<string> => {
  const id = await heldBy(name)
  sqlite.run(`UPDATE system_automation_approval_requests SET expires_at = 1 WHERE id = ?`, [id])
  updateApproval(id, { expiresAtMs: 1 })
  return id
}

describe('a held call past its deadline', () => {
  test('waits for the next pass when its row cannot be written, and holds back no other', async () => {
    const stuck = await overdue('overdue-stuck')
    const other = await overdue('overdue-other')
    unwritable = stuck
    try {
      expect(await pass()).toBe(1)
    } finally {
      unwritable = undefined
    }
    expect(row(other)).toMatchObject({ status: 'expired' })
    expect(row(stuck)).toMatchObject({ status: 'pending' })
    expect(getApproval(stuck)?.actionPayload).toMatchObject({ table: 'leads' })
    expect(await pass()).toBe(1)
    expect(row(stuck)).toMatchObject({ status: 'expired' })
    expect(Option.isNone(await Effect.runPromise(store.takeContinuation(stuck)))).toBe(true)
  })
})

describe('a read that began before a decision and ends after it', () => {
  for (const [how, read] of [
    ['of the request', (id: string) => ask(id)],
    ['of the list', () => listShows('ledger-bot')],
  ] as const)
    test(`leaves the paused turn to the decision: ${how}`, async () => {
      const id = await heldBy(`read-during-${how.replaceAll(' ', '-')}`)
      beforeRead = async () => {
        const decided = await Effect.runPromise(store.decide(id, { status: 'approved' }))
        await Effect.runPromise(
          rows.decideAgentApprovalRow(mirrorRecordOf(Option.getOrThrow(decided)))
        )
      }
      await read(id)
      expect(getApproval(id)?.status).toBe('approved')
      expect(Option.isSome(await Effect.runPromise(store.takeContinuation(id)))).toBe(true)
    })
})

describe('a decision landing as the row of its request changes', () => {
  test('runs nothing once the run was emptied under it', async () => {
    const id = await heldBy('emptied-under-it')
    onceRead = () => emptyRun('emptied-under-it')
    const decided = await ask(id, 'approve')
    expect(decided.status).toBe(409)
    expect(JSON.parse(decided.text)).toMatchObject({ status: 'rejected' })
    expect(row(id)).toEqual(CLOSED)
    expect(getApproval(id)).toMatchObject({ status: 'rejected', actionPayload: {} })
    expect(Option.isNone(await Effect.runPromise(store.takeContinuation(id)))).toBe(true)
  })

  test('runs nothing once the run was deleted under it', async () => {
    const id = await heldBy('deleted-under-it')
    onceRead = async () =>
      sqlite.run(`DELETE FROM system_automation_runs WHERE id = 'deleted-under-it'`)
    expect((await ask(id, 'approve')).status).toBe(404)
    expect(getApproval(id)).toBeUndefined()
  })

  test('answers what another server decided first', async () => {
    const id = await heldBy('decided-elsewhere')
    onceRead = async () =>
      sqlite.run(
        `UPDATE system_automation_approval_requests SET status = 'rejected' WHERE id = 'held-decided-elsewhere'`
      )
    const decided = await ask(id, 'approve')
    expect(decided.status).toBe(409)
    expect(JSON.parse(decided.text)).toMatchObject({ status: 'rejected' })
  })
})
