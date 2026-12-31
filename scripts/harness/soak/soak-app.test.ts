/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app/app'
import { parseSoakArgs } from './soak'
import { otlpBatch, soakApp, soakCronName, SOAK_OTLP_RECEIVER, SOAK_WEBHOOKS } from './soak-app'

describe('soakApp', () => {
  const app = soakApp({ cronCount: 10, everySeconds: 3 })

  test('decodes as an app', () => {
    expect(Schema.decodeExit(AppSchema)(app)._tag).toBe('Success')
  })

  test('holds the crons, the two webhooks and the OTLP receiver of the outage', () => {
    const names = (app.automations ?? []).map((automation) => automation.name)
    expect(names).toEqual([
      ...Array.from({ length: 10 }, (_, i) => soakCronName(i + 1)),
      ...SOAK_WEBHOOKS,
      SOAK_OTLP_RECEIVER,
    ])
  })

  test('compresses time through the seconds field, never a schema key', () => {
    const crons = (app.automations ?? []).flatMap((automation) =>
      automation.trigger?.type === 'cron' ? [automation.trigger] : []
    )
    expect(crons).toHaveLength(10)
    expect(crons.every((trigger) => trigger.expression === '*/3 * * * * *')).toBe(true)
    expect(crons.every((trigger) => Object.keys(trigger).sort().join() === 'expression,type')).toBe(
      true
    )
  })
})

describe('otlpBatch', () => {
  test('carries the asked number of log lines under one resource', () => {
    const batch = otlpBatch(5, 1_791_533_742_123, 7)
    const records = batch.resourceLogs[0]?.scopeLogs[0]?.logRecords ?? []
    expect(records).toHaveLength(5)
    expect(records[0]?.timeUnixNano).toBe('1791533742123000000')
    expect(records[1]?.body.stringValue).toBe('request 7.1 handled')
  })
})

describe('parseSoakArgs', () => {
  const url = 'postgres://soak:soak@127.0.0.1:55437/soak'

  test('defaults to an 18-minute run at x20 with a 600 ms stall', () => {
    const options = parseSoakArgs(['--database-url', url, '--out', '/tmp/x'], {})
    expect('error' in options).toBe(false)
    if ('error' in options) return
    expect(options).toMatchObject({
      minutes: 18,
      warmupMinutes: 3,
      compression: 20,
      crons: 10,
      stallMs: 600,
      wait: false,
    })
  })

  test('reads the URL from SOAK_DATABASE_URL and drops the stall on --no-stall', () => {
    const options = parseSoakArgs(['--no-stall', '--wait'], { SOAK_DATABASE_URL: url })
    expect(options).toMatchObject({ databaseUrl: url, stallMs: undefined, wait: true })
  })

  test('refuses what it cannot run', () => {
    expect(parseSoakArgs([], {})).toEqual({
      error: 'a PostgreSQL --database-url (or SOAK_DATABASE_URL) is required',
    })
    expect(parseSoakArgs(['--database-url', 'file:app.db'], {})).toHaveProperty('error')
    expect(parseSoakArgs(['--database-url', url, '--compression', '7'], {})).toHaveProperty('error')
    expect(parseSoakArgs(['--database-url', url, '--minutes', '2'], {})).toHaveProperty('error')
    expect(parseSoakArgs(['--database-url', url, '--crons', 'ten'], {})).toHaveProperty('error')
  })
})
