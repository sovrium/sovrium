/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database as BunSqlite } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { Effect, Layer } from 'effect'
import { AiEmbeddingRepository } from '@/application/ports/repositories/ai/ai-embedding-repository'
import { AiFactsRepository } from '@/application/ports/repositories/ai/ai-facts-repository'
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
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { AiEmbeddingRepositoryActive } from './ai-embedding-repository-live'
import { AiFactsRepositoryLive } from './ai-facts-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * What an assistant draws on, on a real SQLite database, in an app serving
 * several customer organisations: the facts one person taught it are recalled
 * in the organisation she taught them in, and a chunk cut from a record is
 * found by the people of its organisation alone.
 */

const APP = { auth: { organizations: {} }, tables: [{ name: 'projects' }] }
const inA = reachOfOrganization(APP, { id: 'org-a' })
const inB = reachOfOrganization(APP, { id: 'org-b' })

const dir = mkdtempSync(join(tmpdir(), 'sovrium-ai-organizations-'))
let sqlite: BunSqlite
let db: PortableDb

beforeAll(async () => {
  const path = join(dir, 'ai.db')
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
  sqlite = new BunSqlite(path)
  sqlite.exec(
    `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at)
     VALUES ('ada', 'Ada', 'ada@example.com', 1, 0, 0)`
  )
  sqlite.exec(
    `INSERT INTO auth_organization (id, name, slug, created_at) VALUES ('org-a', 'org-a', 'org-a', 0), ('org-b', 'org-b', 'org-b', 0)`
  )
  db = drizzle({ client: sqlite }) as unknown as PortableDb
})

afterAll(() => {
  sqlite?.close()
  rmSync(dir, { recursive: true, force: true })
})

const runIn = <A, E>(
  reach: OrganizationReach,
  effect: Effect.Effect<A, E, AiFactsRepository | AiEmbeddingRepository | OrganizationBoundary>
) =>
  Effect.runPromise(
    effect.pipe(
      withinReach(reach),
      Effect.provide(
        Layer.mergeAll(AiFactsRepositoryLive, AiEmbeddingRepositoryActive).pipe(
          Layer.provide(Layer.succeed(Database, { client: db, dialect: dialectOf('sqlite') }))
        )
      )
    )
  )

const teach = (reach: OrganizationReach, fact: string) =>
  runIn(
    reach,
    AiFactsRepository.use((facts) =>
      facts.storeFact({
        ...{ namespace: 'support', agentName: 'assistant', userId: 'ada', fact, maxFacts: 1 },
      })
    )
  )

const recalled = async (reach: OrganizationReach) =>
  (
    await runIn(
      reach,
      AiFactsRepository.use((facts) => facts.recallFacts({ namespace: 'support', userId: 'ada' }))
    )
  ).map(({ fact }) => fact)

const found = async (reach: OrganizationReach) =>
  (
    await runIn(
      reach,
      AiEmbeddingRepository.use((embeddings) =>
        embeddings.search({
          ...{ embedding: [1, 0], agentName: undefined, minSimilarity: 0, maxResults: 10 },
        })
      )
    )
  )
    .map(({ content }) => content)
    .toSorted()

/** A chunk cut from a record, of one organisation or of none. */
const chunk = (content: string, organizationId?: string) => ({
  ...{ agentName: null, sourceType: 'table', sourceId: content, sourceRef: content },
  ...{ chunkIndex: 0, content, embedding: [1, 0], organizationId },
})

describe('what an assistant draws on', () => {
  test('is recalled in the organisation it was learned in, each keeping its own number', async () => {
    await teach(inA, 'prefers quartzite')
    await teach(inB, 'prefers feldspar')
    expect(await recalled(inA)).toEqual(['prefers quartzite'])
    expect(await recalled(inB)).toEqual(['prefers feldspar'])
    expect(await recalled(reachOfNobody(APP))).toEqual([])
  })

  test('is counted apart for staff working in none, who forget nothing of a customer', async () => {
    await teach(inA, 'orders in spring')
    await teach(reachOfStaff(APP), 'closes in august')
    // Learned an hour before the next one: two facts of one instant have no older one.
    sqlite.run(
      "UPDATE system_ai_facts SET created_at = created_at - 3600000 WHERE fact = 'closes in august'"
    )
    await teach(reachOfStaff(APP), 'opens in september')
    const kept = sqlite.query(
      'SELECT fact, organization_id AS owner FROM system_ai_facts ORDER BY fact'
    )
    expect(kept.all()).toEqual([
      { fact: 'opens in september', owner: null },
      { fact: 'orders in spring', owner: 'org-a' },
      { fact: 'prefers feldspar', owner: 'org-b' },
    ])
  })

  test('holds the chunks of its organisation and those of none, and all of them for staff', async () => {
    await runIn(
      NEUTRAL_REACH,
      AiEmbeddingRepository.use((embeddings) =>
        embeddings.insertMany([chunk('of a', 'org-a'), chunk('of b', 'org-b'), chunk('price list')])
      )
    )
    expect(await found(inA)).toEqual(['of a', 'price list'])
    expect(await found(inB)).toEqual(['of b', 'price list'])
    expect(await found(reachOfNobody(APP))).toEqual(['price list'])
    expect(await found(reachOfStaff(APP))).toEqual(['of a', 'of b', 'price list'])
  })
})
