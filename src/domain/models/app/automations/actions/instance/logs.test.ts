/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { INSTANCE_LOG_UNITS, InstanceLogsActionSchema } from './logs'

const decode = Schema.decodeUnknownSync(InstanceLogsActionSchema)
const step = (props: Record<string, unknown>) => ({
  name: 'logsStep',
  type: 'instance',
  operator: 'logs',
  props,
})

describe('InstanceLogsActionSchema', () => {
  test('accepts a literal slug', () => {
    expect(decode(step({ slug: 'crm' })).props.slug).toBe('crm')
  })

  test('accepts a slug written as one whole template', () => {
    expect(decode(step({ slug: '{{loop.item.slug}}' })).props.slug).toBe('{{loop.item.slug}}')
  })

  test('refuses a slug that could leave the instances directory or name another unit', () => {
    for (const slug of ['../etc', 'UPPER', 'a_b', 'a', 'crm.service', 'app-{{x}}']) {
      expect(() => decode(step({ slug }))).toThrow()
    }
  })

  test('bounds lines between 1 and 1000', () => {
    expect(decode(step({ slug: 'crm', lines: 1000 })).props.lines).toBe(1000)
    expect(() => decode(step({ slug: 'crm', lines: 5000 }))).toThrow()
    expect(() => decode(step({ slug: 'crm', lines: 0 }))).toThrow()
  })

  test('accepts an ISO date or date-time for since, and refuses anything else', () => {
    expect(decode(step({ slug: 'crm', since: '2026-10-08T09:30:00' })).props.since).toBe(
      '2026-10-08T09:30:00'
    )
    expect(decode(step({ slug: 'crm', since: '2026-10-08' })).props.since).toBe('2026-10-08')
    for (const since of ['yesterday', '2026-10-08 --output=json', '-1h']) {
      expect(() => decode(step({ slug: 'crm', since }))).toThrow()
    }
  })

  test('reads the app unit by default and accepts each of the five unit words', () => {
    expect(decode(step({ slug: 'crm' })).props.unit).toBeUndefined()
    expect(INSTANCE_LOG_UNITS).toEqual(['app', 'seed', 'backup', 'restore', 'proxy'])
    for (const unit of INSTANCE_LOG_UNITS) {
      expect(decode(step({ slug: 'crm', unit })).props.unit).toBe(unit)
    }
  })

  test('refuses a unit that is not one of the five words, a unit name or a template', () => {
    for (const unit of [
      'socket',
      'sovrium-app@billing.service',
      'sshd.service',
      '{{trigger.data.unit}}',
      'Seed',
      '',
    ]) {
      expect(() => decode(step({ slug: 'crm', unit }))).toThrow()
    }
  })
})
