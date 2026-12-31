/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { PROPOSAL_LIFETIME_MS } from '@/domain/models/app/tables/ai-review-service'
import {
  dismissAiComputeProposals,
  fieldStatusOf,
  readAiComputeStatus,
  upsertAiComputeProposal,
  upsertAiComputeStatus,
} from './ai-compute-status-repository'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const now = Date.UTC(2026, 10, 16, 12)
const row = (over: Partial<Parameters<typeof fieldStatusOf>[0]>) => ({
  status: 'proposed',
  attempt: 1,
  error: null,
  proposal: 'The quay reopens Monday.',
  updatedAt: new Date(now - 1000),
  ...over,
})

describe('fieldStatusOf', () => {
  test('a waiting proposal carries its text', () => {
    expect(fieldStatusOf(row({}), now)).toEqual({
      status: 'proposed',
      attempt: 1,
      proposal: 'The quay reopens Monday.',
    })
  })

  test('a proposal older than its lifetime reads skipped, without its text', () => {
    const old = row({ updatedAt: now - PROPOSAL_LIFETIME_MS - 1 })
    expect(fieldStatusOf(old, now)).toEqual({ status: 'skipped', attempt: 1 })
    const asText = row({ updatedAt: new Date(now - PROPOSAL_LIFETIME_MS - 1).toISOString() })
    expect(fieldStatusOf(asText, now).status).toBe('skipped')
  })

  test('any other status reads as stored, with its error and never a proposal', () => {
    expect(
      fieldStatusOf(row({ status: 'failed', error: 'boom', proposal: 'left over' }), now)
    ).toEqual({ status: 'failed', attempt: 1, error: 'boom' })
  })
})

/** An in-memory SQLite database migrated by the shipped migrations. */
const migratedDatabase = (): PortableDb => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite') })
  return orm as unknown as PortableDb
}

const key = { appId: 'news', tableName: 'articles', recordId: '7', fieldName: 'summary' }

describe('holding a proposal', () => {
  test('is held while the field reads pending', async () => {
    const db = migratedDatabase()
    await upsertAiComputeStatus(db, key, 'pending', { attempt: 1 })
    await upsertAiComputeProposal(db, key, 'A', 1)
    expect(await readAiComputeStatus(db, key)).toEqual({
      status: 'proposed',
      attempt: 1,
      proposal: 'A',
    })
  })

  test('is dropped once the field reads anything else (skipped, refined) or has no status', async () => {
    const db = migratedDatabase()
    await upsertAiComputeProposal(db, key, 'C', 1)
    expect(await readAiComputeStatus(db, key)).toBeUndefined()
    await upsertAiComputeStatus(db, key, 'skipped')
    await upsertAiComputeProposal(db, key, 'C', 1)
    expect(await readAiComputeStatus(db, key)).toEqual({ status: 'skipped', attempt: 0 })
  })
})

describe('dismissing', () => {
  test('ends a proposal still being computed, and its late answer is not held', async () => {
    const db = migratedDatabase()
    await upsertAiComputeStatus(db, key, 'pending', { attempt: 1 })
    const scope = { appId: 'news', tableName: 'articles', fieldName: 'summary' }
    expect(await dismissAiComputeProposals(db, scope, ['7'])).toBe(1)
    await upsertAiComputeProposal(db, key, 'late', 1)
    expect(await readAiComputeStatus(db, key)).toEqual({ status: 'skipped', attempt: 1 })
  })
})
