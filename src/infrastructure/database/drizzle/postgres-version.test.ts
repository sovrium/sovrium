/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { postgresVersionRefusal, readPostgresVersionRefusal } from './postgres-version'

describe('postgresVersionRefusal', () => {
  test('refuses a server older than 15, naming the version found and the one needed', () => {
    const refused = postgresVersionRefusal('140012')
    expect(refused).toContain('PostgreSQL 15 or later')
    expect(refused).toContain('runs 14.12.')
    expect(postgresVersionRefusal('90624')).toContain('runs 9.6.24.')
    expect(postgresVersionRefusal('149999')).toBeDefined()
  })

  test('accepts 15 and every later one', () => {
    for (const answered of ['150000', '150008', '170002', '180000', 160_004]) {
      expect(postgresVersionRefusal(answered)).toBeUndefined()
    }
  })

  test('an answer that is no number refuses nothing', () => {
    for (const answered of [undefined, null, '', 'unknown']) {
      expect(postgresVersionRefusal(answered)).toBeUndefined()
    }
  })
})

describe('readPostgresVersionRefusal', () => {
  test('asks the server for its version, in one statement', async () => {
    const asked: string[] = []
    const answering = (version: string) => async (sql: string) => {
      asked.push(sql)
      return [{ server_version_num: version }]
    }
    expect(await readPostgresVersionRefusal(answering('140012'))).toContain('runs 14.12.')
    expect(await readPostgresVersionRefusal(answering('170004'))).toBeUndefined()
    expect(asked).toEqual(['SHOW server_version_num', 'SHOW server_version_num'])
  })
})
