/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { InstanceSeedActionSchema } from './seed'

const decode = Schema.decodeUnknownSync(InstanceSeedActionSchema)
const step = (props: Record<string, unknown>) => ({
  name: 'seedStep',
  type: 'instance',
  operator: 'seed',
  props,
})

describe('InstanceSeedActionSchema', () => {
  test('accepts a slug alone: every seed file, if-empty, today', () => {
    const props = decode(step({ slug: 'crm' })).props
    expect(props.slug).toBe('crm')
    expect(props.mode).toBeUndefined()
    expect(props.dryRun).toBeUndefined()
  })

  test('accepts every option written literally', () => {
    const props = decode(
      step({
        slug: 'crm',
        mode: 'upsert',
        tables: ['companies', 'Open Deals'],
        today: '2026-10-12',
        dryRun: true,
      })
    ).props
    expect(props.mode).toBe('upsert')
    expect(props.tables).toEqual(['companies', 'Open Deals'])
    expect(props.today).toBe('2026-10-12')
    expect(props.dryRun).toBe(true)
  })

  test('accepts every option written as one whole template, as a reconcile loop does', () => {
    const props = decode(
      step({
        slug: '{{loop.item.app}}',
        mode: '{{loop.item.mode}}',
        tables: '{{loop.item.tables}}',
        today: '{{loop.item.today}}',
        dryRun: '{{loop.item.dryRun}}',
      })
    ).props
    expect(props.mode).toBe('{{loop.item.mode}}')
    expect(props.tables).toBe('{{loop.item.tables}}')
  })

  test('refuses a mode the seeder does not have', () => {
    for (const mode of ['truncate', 'IF-EMPTY', 'replace-{{x}}']) {
      expect(() => decode(step({ slug: 'crm', mode }))).toThrow()
    }
  })

  test('refuses a day that is not written YYYY-MM-DD', () => {
    for (const today of ['12/10/2026', '2026-10', 'tomorrow']) {
      expect(() => decode(step({ slug: 'crm', today }))).toThrow()
    }
  })

  test('refuses an empty table list and a table name that could name a path', () => {
    expect(() => decode(step({ slug: 'crm', tables: [] }))).toThrow()
    expect(() => decode(step({ slug: 'crm', tables: ['../users'] }))).toThrow()
    expect(() => decode(step({ slug: 'crm', tables: ['line\nbreak'] }))).toThrow()
  })

  test('refuses a slug that could leave the instances directory or name another unit', () => {
    for (const slug of ['../etc', 'UPPER', 'crm.service', 'app-{{x}}']) {
      expect(() => decode(step({ slug }))).toThrow()
    }
  })
})
