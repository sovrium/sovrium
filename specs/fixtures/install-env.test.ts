/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { installEnvOf, storageSettingsOf } from './install-env'

const STORE = { STORAGE_PROVIDER: 's3', STORAGE_S3_BUCKET: 'test-bucket' } as const

describe('the storage a server boots with', () => {
  test('is the fixture store when the spec says nothing', () => {
    expect(storageSettingsOf(STORE, undefined)).toEqual(STORE)
    expect(storageSettingsOf(STORE, { MCP_ENABLED: 'true' })).toEqual(STORE)
  })

  test("is the spec's own where its env names one", () => {
    expect(
      storageSettingsOf(STORE, { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: '/files' })
    ).toEqual({ ...STORE, STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: '/files' })
  })

  test('is none when the boot left the store out', () => {
    expect(storageSettingsOf(undefined, undefined)).toEqual({})
  })
})

describe('the environment of a verb on the same install', () => {
  test('carries the database, the data directory and the storage', () => {
    expect(
      installEnvOf({ databaseUrl: 'file:/data/app.db', dataDir: '/data', storageEnv: STORE })
    ).toEqual({ DATABASE_URL: 'file:/data/app.db', SOVRIUM_DATA_DIR: '/data', ...STORE })
  })

  test('names nothing the server was not given', () => {
    expect(installEnvOf({ databaseUrl: undefined, dataDir: undefined, storageEnv: {} })).toEqual({})
  })
})
