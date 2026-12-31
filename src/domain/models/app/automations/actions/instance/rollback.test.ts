/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { InstanceRollbackActionSchema } from './rollback'

const decode = Schema.decodeUnknownSync(InstanceRollbackActionSchema)
const step = (props: Record<string, unknown>) => ({
  name: 'rollbackStep',
  type: 'instance',
  operator: 'rollback',
  props,
})

describe('InstanceRollbackActionSchema', () => {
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
})
