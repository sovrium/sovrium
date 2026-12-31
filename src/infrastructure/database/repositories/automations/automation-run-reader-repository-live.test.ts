/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect } from 'effect'
import { AdminAutomationsRepository } from '@/application/ports/repositories/automations/admin-automations-repository'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import { RunOwner } from '@/application/ports/services/run-owner'
import {
  NEUTRAL_REACH,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { AdminAutomationsRepositoryLive } from './admin-automations-repository-live'
import { AutomationApprovalRepositoryLive } from './automation-approval-repository-live'
import { AutomationRunRepositoryLive } from './automation-run-repository-live'
import type { App } from '@/domain/models/app'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * What a person reads of the runs and the approvals of an app serving several
 * organisations: those of hers, every one for staff, none for anybody else.
 */
const app = {
  name: 'web-host',
  auth: { organizations: {} },
  tables: [{ name: 'projects' }],
} as unknown as App

const client = new SqliteDatabase(':memory:')
const orm = drizzle({ client })

beforeAll(() => {
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite') })
  client.run(
    `INSERT INTO system_automation_definitions (id, name, "trigger", actions, created_at, updated_at) VALUES ('d1', 'approve-quote', '{}', '[]', 0, 0)`
  )
  const rows: ReadonlyArray<readonly [string, string | null]> = [
    ['feldspar', 'org-feldspar'],
    ['quartzite', 'org-quartzite'],
    ['job', null],
  ]
  for (const [id, organization] of rows) {
    client.run(
      `INSERT INTO system_automation_runs (id, automation_id, status, created_at, organization_id) VALUES (?, 'd1', 'waiting-approval', 0, ?)`,
      [id, organization]
    )
    client.run(
      `INSERT INTO system_automation_approval_requests (id, run_id, step_index, status, created_at, organization_id) VALUES (?, ?, 0, 'pending', 0, ?)`,
      [`ask-${id}`, id, organization]
    )
  }
})

const as = <A, E>(
  reach: OrganizationReach,
  program: Effect.Effect<
    A,
    E,
    | AdminAutomationsRepository
    | AutomationApprovalRepository
    | AutomationRunRepository
    | OrganizationBoundary
  >
): Promise<A> =>
  Effect.runPromise(
    program.pipe(
      withinReach(reach),
      Effect.provide([
        AdminAutomationsRepositoryLive,
        AutomationApprovalRepositoryLive,
        AutomationRunRepositoryLive,
      ]),
      Effect.provideService(RunOwner, {
        name: 'a7c1e0f2b3d4c5e6.0123456789abcdef.00000000000000aa',
      }),
      Effect.provideService(Database, {
        client: orm as unknown as PortableDb,
        dialect: dialectOf('sqlite'),
      })
    )
  )

const readOf = Effect.gen(function* () {
  const runs = yield* AutomationRunRepository
  const approvals = yield* AutomationApprovalRepository
  const listed = yield* runs.listByAutomationName('approve-quote')
  const pending = yield* approvals.listAutomationStepRequests({ status: 'pending', limit: 10 })
  const hers = yield* runs.findReadable('feldspar')
  const theirs = yield* runs.findReadable('quartzite')
  const answerable = yield* approvals.findAnswerable('ask-quartzite')
  const console = yield* AdminAutomationsRepository
  const onConsole = yield* console.listAdminRuns({ limit: 10 })
  const theirsThere = yield* console.findAdminRunById('quartzite')
  return {
    listed: listed.map(({ id }) => id).toSorted(),
    pending: pending.length,
    hers: hers?.organizationId,
    theirs: theirs?.id,
    answerable: answerable?.id,
    onConsole: onConsole.length,
    theirsThere: theirsThere?.id,
  }
})

describe('the runs and approvals a person reads', () => {
  test('in one organisation, are its own', async () => {
    expect(await as(reachOfOrganization(app, { id: 'org-feldspar' }), readOf)).toEqual({
      listed: ['feldspar'],
      pending: 1,
      hers: 'org-feldspar',
      theirs: undefined,
      answerable: undefined,
      onConsole: 1,
      theirsThere: undefined,
    })
  })

  test('in none, are none', async () => {
    const read = await as(reachOfNobody(app), readOf)
    expect(read).toMatchObject({ listed: [], pending: 0, hers: undefined, onConsole: 0 })
  })

  test('for staff, and in an app serving no organisation, are all of them', async () => {
    for (const reach of [reachOfStaff(app), NEUTRAL_REACH]) {
      expect(await as(reach, readOf)).toMatchObject({
        listed: ['feldspar', 'job', 'quartzite'],
        pending: 3,
        theirs: 'quartzite',
        answerable: 'ask-quartzite',
        onConsole: 3,
        theirsThere: 'quartzite',
      })
    }
  })
})
