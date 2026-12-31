/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Option } from 'effect'
import { ApprovalRepository } from '@/application/ports/repositories/ai/approval-repository'
import { AgentApprovalStore } from '@/application/ports/services/agent-approval-store'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import {
  buildApprovalRecord,
  type ApprovalRecord,
} from '@/domain/models/app/agents/approval-record-service'
import {
  NEUTRAL_REACH,
  reachOfOrganization,
  reachOfStaff,
  readsFiledUnder,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { listKeptApprovals, listKeptFeedLines, readKeptApproval } from './kept-approvals'
import type { App } from '@/domain/models/app'
import type { Agent } from '@/domain/models/app/agents/agent'

const agent = { name: 'quote-clerk', role: 'member' } as unknown as Agent
const app = { auth: { organizations: {} }, tables: [], agents: [agent] } as unknown as App

const held = (id: string, organizationId: string): ApprovalRecord =>
  buildApprovalRecord({
    id,
    nowMs: 0,
    agent,
    action: 'record.create',
    payload: { action: 'record.create' },
    requestedById: undefined,
    organizationId,
  })

const records = [held('hers', 'org-feldspar'), held('theirs', 'org-quartzite')]

/** The line each call left in the feed, and one of no organisation. */
const lines = [
  ...records.map(({ id, organizationId }) => ({ approvalId: id, organizationId })),
  { approvalId: 'shared', organizationId: undefined },
]

/** What the database answers: the rows it still has, and the organisations it marks erased. */
interface Database {
  readonly rows: readonly string[] | undefined
  readonly erased: readonly string[] | undefined
}

const WHOLE: Database = { rows: ['hers', 'theirs'], erased: [] }

const answered = <A>(value: A | undefined) =>
  value === undefined ? Effect.fail('unreachable') : Effect.succeed(value)

const read = <A, E>(
  reach: OrganizationReach,
  database: Database,
  program: Effect.Effect<A, E, AgentApprovalStore | ApprovalRepository | OrganizationBoundary>
) => {
  const asked: string[] = []
  const noted = <B>(statement: string, answer: Effect.Effect<B, unknown>) =>
    Effect.andThen(
      Effect.sync(() => asked.push(statement)),
      answer
    )
  // The statements bound themselves to the reach, as the repository does.
  const stored = records.filter(
    ({ id, organizationId }) =>
      database.rows?.includes(id) === true && readsFiledUnder(reach, organizationId)
  )
  const rows = database.rows === undefined ? undefined : stored
  return Effect.runPromise(
    program.pipe(
      withinReach(reach),
      Effect.provideService(AgentApprovalStore, {
        get: (id: string) =>
          Effect.succeed(Option.fromUndefinedOr(records.find((record) => record.id === id))),
        list: () => Effect.succeed(records),
        activity: Effect.succeed(lines),
        forget: () => Effect.void,
      } as unknown as AgentApprovalStore['Service']),
      Effect.provideService(ApprovalRepository, {
        listAgentApprovalRows: () => noted('rows', answered(rows)),
        findAgentApprovalRow: (id: string) =>
          noted(
            'row',
            Effect.map(answered(rows), (kept) => kept.find((row) => row.id === id))
          ),
        findErasedOrganizations: () => noted('erased', answered(database.erased)),
      } as unknown as ApprovalRepository['Service']),
      Effect.map((answer) => ({ answer, asked }))
    )
  )
}

const as = async (reach: OrganizationReach, database = WHOLE) =>
  (
    await read(
      reach,
      database,
      Effect.gen(function* () {
        const listed = yield* listKeptApprovals('quote-clerk', app)
        const theirs = yield* readKeptApproval('theirs', app)
        return { listed: listed.map(({ id }) => id), theirs: theirs?.id }
      })
    )
  ).answer

const feedAs = async (reach: OrganizationReach, database = WHOLE) => {
  const { answer, asked } = await read(reach, database, listKeptFeedLines())
  return { read: answer.map((line) => 'approvalId' in line && line.approvalId), asked }
}

describe('the calls an agent holds, as one caller reads them', () => {
  test('in one organisation, are those asked for there', async () => {
    expect(await as(reachOfOrganization(app, { id: 'org-feldspar' }))).toEqual({
      listed: ['hers'],
      theirs: undefined,
    })
  })

  test('are all of them for staff, and in an app serving no organisations', async () => {
    const all = { listed: ['hers', 'theirs'], theirs: 'theirs' }
    expect(await as(reachOfStaff(app))).toEqual(all)
    expect(await as(NEUTRAL_REACH)).toEqual(all)
  })

  test('leave with the rows of an organisation erased beside the running server', async () => {
    const without = { rows: ['theirs'], erased: ['org-feldspar'] }
    expect(await as(reachOfStaff(app), without)).toEqual({ listed: ['theirs'], theirs: 'theirs' })
    const neither = { rows: [], erased: ['org-feldspar', 'org-quartzite'] }
    expect(await as(reachOfStaff(app), neither)).toEqual({ listed: [], theirs: undefined })
  })

  test('are answered for no organisation when the database cannot say', async () => {
    const silent = { rows: undefined, erased: undefined }
    expect(await as(reachOfStaff(app), silent)).toEqual({ listed: [], theirs: undefined })
  })
})

describe('the lines the agents left in the feed', () => {
  test('are read by staff without those of an organisation erased, in one statement', async () => {
    expect(await feedAs(reachOfStaff(app))).toEqual({
      read: ['hers', 'theirs', 'shared'],
      asked: ['erased'],
    })
    const erased = await feedAs(reachOfStaff(app), { ...WHOLE, erased: ['org-feldspar'] })
    expect(erased.read).toEqual(['theirs', 'shared'])
    const silent = await feedAs(reachOfStaff(app), { ...WHOLE, erased: undefined })
    expect(silent.read).toEqual(['shared'])
  })

  test('are read without a statement by who works in one organisation', async () => {
    const hers = await feedAs(reachOfOrganization(app, { id: 'org-feldspar' }))
    expect(hers).toMatchObject({ asked: [] })
    expect(hers.read).toContain('hers')
    expect(hers.read).not.toContain('theirs')
  })
})
