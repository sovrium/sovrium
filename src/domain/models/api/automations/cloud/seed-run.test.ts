/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  seedReportSchema,
  seedRunRecordFieldsSchema,
  seedRunRefusalCodes,
  seedRunRefusalSchema,
  seedRunRequestSchema,
  seedRunResponseSchema,
} from './seed-run'

const REPORT = {
  mode: 'if-empty',
  dryRun: false,
  tables: [
    { table: 'companies', outcome: 'seeded', created: 12, updated: 0 },
    { table: 'contacts', outcome: 'skipped', created: 0, updated: 0, present: 48 },
  ],
  lines: ['companies: created 12 records', 'contacts: skipped (48 rows already present)'],
  revision: '42',
} as const

/** The report with one table seeded `created` times. */
const bad = (created: number) => ({
  ...REPORT,
  tables: [{ table: 'companies', outcome: 'seeded', created, updated: 0 }],
})

describe('seedRunRequestSchema', () => {
  test('takes an address and a mode, the rest optional', () => {
    const request = decodeOrThrow(seedRunRequestSchema)({ app: 'atelier-crm', mode: 'if-empty' })
    expect(request.tables).toBeUndefined()
    expect(request.dryRun).toBeUndefined()
  })

  test('carries the tables, the day, a dry run and the typed-back address', () => {
    const request = decodeOrThrow(seedRunRequestSchema)({
      app: 'atelier-crm',
      mode: 'replace',
      tables: ['deals', 'tasks'],
      today: '2026-10-12',
      dryRun: false,
      confirm: 'atelier-crm',
    })
    expect(request.tables).toEqual(['deals', 'tasks'])
    expect(request.confirm).toBe('atelier-crm')
  })

  test('refuses a mode the seeder does not have, a day not written YYYY-MM-DD, and an empty table list', () => {
    const base = { app: 'atelier-crm', mode: 'if-empty' }
    expect(() => decodeOrThrow(seedRunRequestSchema)({ ...base, mode: 'truncate' })).toThrow()
    expect(() => decodeOrThrow(seedRunRequestSchema)({ ...base, today: '12/10/2026' })).toThrow()
    expect(() => decodeOrThrow(seedRunRequestSchema)({ ...base, tables: [] })).toThrow()
  })

  test('refuses an address the deploy rule refuses', () => {
    expect(() =>
      decodeOrThrow(seedRunRequestSchema)({ app: '@atelier/crm', mode: 'if-empty' })
    ).toThrow()
  })
})

describe('seedRunResponseSchema and seedRunRefusalSchema', () => {
  test('reads the recorded run', () => {
    const answer = decodeOrThrow(seedRunResponseSchema)({
      seedRunId: '7',
      status: 'queued',
      deploymentId: '42',
    })
    expect(answer.seedRunId).toBe('7')
  })

  test('reads every refusal code and refuses an unknown one', () => {
    for (const error of seedRunRefusalCodes) {
      expect(decodeOrThrow(seedRunRefusalSchema)({ error }).error).toBe(error)
    }
    expect(() => decodeOrThrow(seedRunRefusalSchema)({ error: 'forbidden' })).toThrow()
  })
})

describe('seedReportSchema', () => {
  test('reads a per-table report with the lines the command prints', () => {
    const report = decodeOrThrow(seedReportSchema)(REPORT)
    expect(report.tables[1]?.present).toBe(48)
    expect(report.lines).toHaveLength(2)
  })

  test('refuses a negative or fractional count', () => {
    expect(() => decodeOrThrow(seedReportSchema)(bad(-1))).toThrow()
    expect(() => decodeOrThrow(seedReportSchema)(bad(1.5))).toThrow()
  })
})

describe('seedRunRecordFieldsSchema', () => {
  test('reads a queued run with no report yet', () => {
    const fields = decodeOrThrow(seedRunRecordFieldsSchema)({
      status: 'queued',
      report: null,
      error: null,
      backup_key: null,
    })
    expect(fields.status).toBe('queued')
  })

  test('reads a finished replace with its backup and report', () => {
    const fields = decodeOrThrow(seedRunRecordFieldsSchema)({
      status: 'done',
      mode: 'replace',
      dry_run: false,
      report: { ...REPORT, mode: 'replace' },
      backup_key: 'seed-backups/atelier-crm/7.tar.gz',
    })
    expect(fields.backup_key).toBe('seed-backups/atelier-crm/7.tar.gz')
    expect(fields.report?.mode).toBe('replace')
  })

  test('refuses a status the run cannot have', () => {
    expect(() => decodeOrThrow(seedRunRecordFieldsSchema)({ status: 'live' })).toThrow()
  })
})
