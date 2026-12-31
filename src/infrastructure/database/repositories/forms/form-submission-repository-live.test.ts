/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { FormSubmissionRepository } from '@/application/ports/repositories/forms/form-submission-repository'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import {
  NEUTRAL_REACH,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { getDb, resetDbCache } from '@/infrastructure/database/drizzle/db-bun'
import {
  authOrganizationsTable,
  organizationClosuresTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { FormSubmissionRepositoryLive } from './form-submission-repository-live'
import type { JudgedAnswers } from '@/application/ports/repositories/forms/judged-answers'

/**
 * The answers of a form in an app serving organisations: each is filed under
 * the organisation it was sent from, and a limit, the one answer an account
 * gives, a private link and the results count there. Against real SQLite.
 */

const app = { auth: { organizations: {} }, tables: [] }
const inOrganization = (id: string) => reachOfOrganization(app, { id })
const statuses = ['accepted']

let tempDir = ''
let priorDatabaseUrl: string | undefined

beforeAll(async () => {
  priorDatabaseUrl = process.env['DATABASE_URL']
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-form-answers-'))
  const dbPath = join(tempDir, 'answers.db')
  process.env['DATABASE_URL'] = `file:${dbPath}`
  resetDbCache()
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: dbPath }))
  const organizations = ['org-a', 'org-b', 'org-leaving', 'org-staying']
  await getDb()
    .insert(authOrganizationsTable())
    .values(organizations.map((id) => ({ id, name: id, slug: id })))
})

afterAll(() => {
  const client = (getDb() as unknown as { readonly $client?: { readonly close?: () => unknown } })
    .$client
  client?.close?.()
  if (priorDatabaseUrl === undefined) delete process.env['DATABASE_URL']
  else process.env['DATABASE_URL'] = priorDatabaseUrl
  resetDbCache()
  rmSync(tempDir, { recursive: true, force: true })
})

const run = <A>(
  reach: OrganizationReach,
  use: (
    repo: Effect.Success<typeof FormSubmissionRepository>
  ) => Effect.Effect<A, unknown, OrganizationBoundary>
): Promise<A> =>
  Effect.runPromise(
    Effect.flatMap(FormSubmissionRepository, use).pipe(
      withinReach(reach),
      Effect.provide(
        Layer.provide(
          FormSubmissionRepositoryLive,
          Layer.sync(Database, () => ({ client: getDb(), dialect: dialectOf('sqlite') }))
        )
      )
    )
  )

/** Answers naming no file, as the judge of them hands them on. */
const judged = (answers: Readonly<Record<string, unknown>>) => answers as unknown as JudgedAnswers

const answer = (reach: OrganizationReach, formName: string, sent: { readonly from: string }) =>
  run(reach, (repo) =>
    repo.reserveTopLevelSlot({
      ...{ formName, formId: 1, status: 'accepted', data: judged(sent), countStatuses: statuses },
      ...{ maxSubmissions: 1 },
    })
  )

const results = (reach: OrganizationReach, formName: string) =>
  run(reach, (repo) => repo.listAcceptedAnswers({ formName, statuses, limit: 10 }))

/** Whether the edit link, then the result link, of an answer opens it. */
const opens = async (reach: OrganizationReach, formName: string, hash: string) => {
  const edited = await run(reach, (repo) =>
    repo.findByAccessToken({ formName, accessTokenHash: hash })
  )
  const result = await run(reach, (repo) =>
    repo.findByResultToken({ formName, resultTokenHash: hash })
  )
  return [edited !== undefined, result !== undefined]
}

describe('the answers of a form, per organisation', () => {
  test('one organisation filling its places leaves another its own', async () => {
    expect(await answer(inOrganization('org-a'), 'booth', { from: 'a' })).toBeDefined()
    expect(await answer(inOrganization('org-a'), 'booth', { from: 'a2' })).toBeUndefined()
    expect(await answer(inOrganization('org-b'), 'booth', { from: 'b' })).toBeDefined()
  })

  test('its results are its own answers, every one for staff, none for a visitor', async () => {
    expect(await results(inOrganization('org-a'), 'booth')).toHaveLength(1)
    expect(await results(inOrganization('org-c'), 'booth')).toEqual([])
    expect(await results(reachOfStaff(app), 'booth')).toHaveLength(2)
    expect(await results(reachOfNobody(app), 'booth')).toEqual([])
  })

  test('a private link opens for a visitor and not from another organisation', async () => {
    await run(inOrganization('org-a'), (repo) =>
      repo.createTopLevel({
        ...{ formName: 'quote', formId: 2, status: 'accepted', data: judged({}) },
        accessTokenHash: 'hash',
      })
    )
    const open = (reach: OrganizationReach) =>
      run(reach, (repo) => repo.findByAccessToken({ formName: 'quote', accessTokenHash: 'hash' }))
    expect(await open(inOrganization('org-a'))).toBeDefined()
    expect(await open(reachOfNobody(app))).toBeDefined()
    expect(await open(inOrganization('org-b'))).toBeUndefined()
  })

  test('a private link opens for nobody but staff once its organisation has closed', async () => {
    for (const [id, formName] of [
      ['org-leaving', 'brief'],
      ['org-staying', 'brief-kept'],
    ] as const) {
      await run(inOrganization(id), (repo) =>
        Effect.gen(function* () {
          const sent = { formName, formId: 3, status: 'accepted', data: judged({}) }
          const { id: answered } = yield* repo.createTopLevel({ ...sent, accessTokenHash: id })
          yield* repo.setResultTokenHash({ id: answered, resultTokenHash: id })
        })
      )
    }
    const now = new Date()
    await getDb()
      .insert(organizationClosuresTable())
      .values({ organizationId: 'org-leaving', closedAt: now, openedAt: now })
    expect(await opens(reachOfNobody(app), 'brief', 'org-leaving')).toEqual([false, false])
    expect(await opens(reachOfStaff(app), 'brief', 'org-leaving')).toEqual([true, true])
    const toChange = { formName: 'brief', accessTokenHash: 'org-leaving', toWrite: true } as const
    expect(await run(reachOfStaff(app), (repo) => repo.findByAccessToken(toChange))).toBeUndefined()
    expect(await opens(reachOfNobody(app), 'brief-kept', 'org-staying')).toEqual([true, true])
  })

  test('an app serving none counts every answer, as it always did', async () => {
    expect(await answer(NEUTRAL_REACH, 'booth', { from: 'c' })).toBeUndefined()
    expect(await results(NEUTRAL_REACH, 'booth')).toHaveLength(2)
  })
})
