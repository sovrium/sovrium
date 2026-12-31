/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REALTIME_TRANSPORT_CONFIG } from '@/domain/models/api/realtime/realtime'
import {
  isStartupParameterRefusal,
  POSTGRES_POOL_IDLE_TIMEOUT_SECONDS,
  POSTGRES_RUNTIME_SETTINGS,
  postgresClientOptions,
  requestPoolSettings,
  startupParameters,
} from './postgres-client-options'

describe('postgresClientOptions', () => {
  test('sends no runtime setting to a database no probe has seen accept it', () => {
    // A pooler such as PgBouncer refuses an unknown startup parameter by
    // refusing the connection, so the default must be to send none.
    expect(postgresClientOptions('postgres://db/never-probed').connection).toBeUndefined()
  })

  test('carries the pool size and the idle retirement when a pool is built, and neither otherwise', () => {
    expect(postgresClientOptions('postgres://db/app', { max: 1 })).toEqual({
      url: 'postgres://db/app',
      max: 1,
      idleTimeout: POSTGRES_POOL_IDLE_TIMEOUT_SECONDS,
    })
    expect(postgresClientOptions('postgres://db/app')).toEqual({ url: 'postgres://db/app' })
  })
})

describe('POSTGRES_POOL_IDLE_TIMEOUT_SECONDS', () => {
  test('retires an idle connection before the realtime re-check interval elapses', () => {
    // A server that ends idle sessions no sooner than the re-check interval
    // must never hand the sweep's first read a dead connection.
    expect(POSTGRES_POOL_IDLE_TIMEOUT_SECONDS * 1000).toBeLessThan(
      REALTIME_TRANSPORT_CONFIG.grantRecheckIntervalMs
    )
  })
})

describe('isStartupParameterRefusal', () => {
  test('recognises a pooler refusing the startup parameter', () => {
    expect(isStartupParameterRefusal(new Error('unsupported startup parameter: jit'))).toBe(true)
  })

  test('does not mistake a database that is down for a refusal', () => {
    expect(isStartupParameterRefusal(new Error('Connection refused'))).toBe(false)
  })
})

describe('request pool settings', () => {
  test('a request pool carries the idle time set in the environment, and its statement timeout only to a database seen to accept startup parameters', () => {
    const settings = requestPoolSettings({
      DATABASE_STATEMENT_TIMEOUT_MS: '15000',
      DATABASE_POOL_IDLE_TIMEOUT_SECONDS: '30',
    })
    expect(settings).toEqual({ idleTimeoutSeconds: 30, statementTimeoutMs: 15_000 })
    // Never probed (a pooler may refuse the connection over a parameter it does not know): none sent.
    expect(postgresClientOptions('postgres://db/app', { max: 4, ...settings })).toEqual({
      url: 'postgres://db/app',
      max: 4,
      idleTimeout: 30,
    })
  })

  test('the maintenance slot (migrations, backups) never carries the statement timeout', () => {
    expect(postgresClientOptions('postgres://db/app', { max: 1 }).connection).toBeUndefined()
  })

  test('a LISTEN connection opens with no idle cut of the server, and no other connection does', () => {
    // A server ending idle sessions (`idle_session_timeout`) would end the
    // listener every interval: notices lost, and every kept answer forgotten.
    expect(startupParameters(true, { listener: true })).toEqual({
      ...POSTGRES_RUNTIME_SETTINGS,
      idle_session_timeout: '0',
    })
    expect(startupParameters(true, undefined)).not.toHaveProperty('idle_session_timeout')
    expect(startupParameters(true, { max: 4 })).not.toHaveProperty('idle_session_timeout')
    // Never sent to a database not seen to accept startup parameters (a pooler).
    expect(startupParameters(false, { listener: true })).toBeUndefined()
    expect(postgresClientOptions('postgres://db/never-probed', { listener: true })).toEqual({
      url: 'postgres://db/never-probed',
    })
  })

  test('unset, the idle time is the default and no statement timeout is sent', () => {
    expect(requestPoolSettings({})).toEqual({
      idleTimeoutSeconds: POSTGRES_POOL_IDLE_TIMEOUT_SECONDS,
    })
  })
})
