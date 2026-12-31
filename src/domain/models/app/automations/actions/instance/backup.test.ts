/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { InstanceBackupActionSchema } from './backup'

const decode = Schema.decodeUnknownSync(InstanceBackupActionSchema)
const step = (props: Record<string, unknown>) => ({
  name: 'backupStep',
  type: 'instance',
  operator: 'backup',
  props,
})

describe('InstanceBackupActionSchema', () => {
  test('accepts a literal slug', () => {
    expect(
      decode(step({ slug: 'crm', destination: { objectKey: 'backups/crm.tar.gz' } })).props.slug
    ).toBe('crm')
  })

  test('accepts a slug written as one whole template', () => {
    expect(
      decode(step({ slug: '{{loop.item.slug}}', destination: { objectKey: 'backups/crm.tar.gz' } }))
        .props.slug
    ).toBe('{{loop.item.slug}}')
  })

  test('refuses a slug that could leave the instances directory or name another unit', () => {
    for (const slug of ['../etc', 'UPPER', 'a_b', 'a', 'crm.service', 'app-{{x}}']) {
      expect(() =>
        decode(step({ slug, destination: { objectKey: 'backups/crm.tar.gz' } }))
      ).toThrow()
    }
  })

  test('requires a destination object key', () => {
    expect(() => decode(step({ slug: 'crm' }))).toThrow()
  })
})
