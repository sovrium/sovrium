/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { InstanceUsageActionSchema, UsageReportSchema } from './usage'

const decode = Schema.decodeUnknownSync(InstanceUsageActionSchema)
const step = (props: Record<string, unknown>) => ({
  name: 'usageStep',
  type: 'instance',
  operator: 'usage',
  props,
})

describe('InstanceUsageActionSchema', () => {
  test('accepts a literal slug or one whole template', () => {
    expect(decode(step({ slug: 'crm' })).props.slug).toBe('crm')
    expect(decode(step({ slug: '{{loop.item.slug}}' })).props.slug).toBe('{{loop.item.slug}}')
  })

  test('refuses a slug that could leave the instances directory or name another unit', () => {
    for (const slug of ['../etc', 'UPPER', 'crm.service']) {
      expect(() => decode(step({ slug }))).toThrow()
    }
  })
})

describe('UsageReportSchema', () => {
  const report = {
    database: 'sqlite',
    databaseBytes: 1024,
    storage: 'local',
    filesBytes: null,
    measuredAt: '2026-10-25T10:00:00.000Z',
    unmeasured: [{ figure: 'filesBytes', reason: 'the storage directory could not be read' }],
  }

  test('accepts a report with a figure left unmeasured as null', () => {
    expect(Schema.decodeUnknownSync(UsageReportSchema)(report).filesBytes).toBeNull()
  })

  test('refuses a report naming an unknown database or storage', () => {
    expect(() =>
      Schema.decodeUnknownSync(UsageReportSchema)({ ...report, database: 'mysql' })
    ).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(UsageReportSchema)({ ...report, storage: 'ftp' })
    ).toThrow()
  })
})
