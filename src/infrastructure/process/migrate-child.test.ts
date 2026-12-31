/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { migrateChildStart, migrateChildTemporaryDirectory } from './migrate-child'
import { startedEnvironment } from './started-program'

const request = {
  databaseUrl: 'postgres://restore@db.example/atelier',
  dataDirectory: '/tmp/sovrium-restore-x/postgres-data',
  project: '/srv/atelier',
}

/** What the build of a schema is given, out of the operator's own environment. */
const given = (inherited: Readonly<Record<string, string>>) =>
  startedEnvironment('sovrium-migrate', migrateChildStart(request), inherited)

describe('what the build of a schema is given', () => {
  test('is a list: no secret of the operator but the address of its database', () => {
    expect(
      given({
        PATH: '/usr/bin',
        HOME: '/home/claire',
        TZ: 'Europe/Paris',
        DATABASE_POOL_MAX: '4',
        PGSSLMODE: 'require',
        PGDATABASE: 'elsewhere',
        PGPASSWORD: 'database-secret',
        AUTH_SECRET: 'auth-secret',
        SOVRIUM_ENCRYPTION_KEY: 'ab'.repeat(32),
        STORAGE_S3_SECRET_ACCESS_KEY: 's3-secret',
        SMTP_PASSWORD: 'mail-secret',
        ANTHROPIC_API_KEY: 'ai-secret',
      })
    ).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/claire',
      TZ: 'Europe/Paris',
      DATABASE_POOL_MAX: '4',
      PGSSLMODE: 'require',
      DATABASE_URL: request.databaseUrl,
      SOVRIUM_DATA_DIR: request.dataDirectory,
      SOVRIUM_LOCK_DIR: request.dataDirectory,
      TMPDIR: '/tmp/sovrium-restore-x/postgres-data/tmp',
      NO_COLOR: '1',
    })
  })

  test('has a temporary directory inside its data directory, not the operator’s', () => {
    const environment = given({ TMPDIR: '/var/tmp' })
    expect(environment['TMPDIR']).toBe(migrateChildTemporaryDirectory(request.dataDirectory))
    expect(environment['TMPDIR']?.startsWith(`${request.dataDirectory}/`)).toBe(true)
  })

  test('names its own database and directories, over the operator’s', () => {
    const environment = given({
      DATABASE_URL: 'postgres://production/live',
      SOVRIUM_DATA_DIR: '/srv/atelier/.sovrium',
      SOVRIUM_LOCK_DIR: '/run/sovrium',
    })
    expect(environment['DATABASE_URL']).toBe(request.databaseUrl)
    expect(environment['SOVRIUM_DATA_DIR']).toBe(request.dataDirectory)
    expect(environment['SOVRIUM_LOCK_DIR']).toBe(request.dataDirectory)
  })
})
