/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as BunSqlite } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  NEUTRAL_REACH,
  reachOfInstanceJob,
  reachOfOrganization,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import {
  makeSerializedSqliteClient,
  type SerializedSqliteClient,
} from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { withinReachOf } from '../statement/tenant-relation'
import { findRestoreUniqueConflict } from './restore-unique-conflict'
import type { RawSqlRunner } from '@/infrastructure/database/sql/dialect-execute'

const app = { auth: { organizations: {} }, tables: [{ name: 'projects' }] }
const LIVE = 'WHERE deleted_at IS NULL'

describe('findRestoreUniqueConflict (SQLite)', () => {
  let client: BunSqlite
  let db: SerializedSqliteClient
  let statements: string[]

  beforeEach(() => {
    client = new BunSqlite(':memory:')
    statements = []
    db = makeSerializedSqliteClient(client, { logQuery: (query) => statements.push(query) })
  })

  afterEach(() => {
    client.close()
  })

  const conflictOf = (reach: OrganizationReach, ids: readonly string[]) =>
    findRestoreUniqueConflict(
      db as unknown as RawSqlRunner,
      withinReachOf(dialectOf('sqlite'), reach),
      'projects',
      ids
    )

  describe('on a table whose records belong to organisations', () => {
    beforeEach(() => {
      client.run(
        'CREATE TABLE projects (id INTEGER PRIMARY KEY, code TEXT, slug TEXT, organization_id TEXT, deleted_at TEXT)'
      )
      client.run(
        `CREATE UNIQUE INDEX projects_code_key ON projects (code, organization_id) ${LIVE}`
      )
      client.run(`CREATE UNIQUE INDEX projects_pair ON projects (code, slug) ${LIVE}`)
      client.run(`INSERT INTO projects VALUES
        (1, 'QZ', 'a', 'org-a', '2026-12-01'),
        (2, 'QZ', 'b', 'org-a', NULL),
        (3, 'FD', 'c', 'org-a', '2026-12-01'),
        (4, 'FD', 'd', 'org-b', NULL),
        (5, 'GR', 'e', NULL, '2026-12-01'),
        (6, 'GR', 'f', NULL, NULL)`)
    })

    const hers = reachOfOrganization(app, { id: 'org-a' })

    test('names the field a live record of the same organisation holds', async () => {
      expect(await conflictOf(hers, ['1'])).toBe('code')
    })

    test('finds none in a value only another organisation uses, whoever asks', async () => {
      expect(await conflictOf(hers, ['3'])).toBeUndefined()
      expect(await conflictOf(reachOfInstanceJob(app), ['3'])).toBeUndefined()
      expect(await conflictOf(reachOfInstanceJob(app), ['1'])).toBe('code')
    })

    test('nor between two records of no organisation, which the index lets stand', async () => {
      expect(await conflictOf(reachOfInstanceJob(app), ['5'])).toBeUndefined()
    })
  })

  test('an app without organisations is asked in the text it always was', async () => {
    client.run('CREATE TABLE projects (id INTEGER PRIMARY KEY, code TEXT, deleted_at TEXT)')
    client.run(`CREATE UNIQUE INDEX projects_code_key ON projects (code) ${LIVE}`)
    client.run(`INSERT INTO projects VALUES (1, 'QZ', '2026-12-01'), (2, 'QZ', NULL)`)

    expect(await conflictOf(NEUTRAL_REACH, ['1'])).toBe('code')
    expect(statements).toHaveLength(2)
    expect(statements.join(' ')).not.toContain('organization_id')
    expect(statements.join(' ')).not.toContain('closing')
  })
})
