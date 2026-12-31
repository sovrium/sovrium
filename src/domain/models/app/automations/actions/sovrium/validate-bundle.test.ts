/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SovriumValidateBundleActionSchema } from './validate-bundle'

describe('SovriumValidateBundleActionSchema', () => {
  const decode = Schema.decodeUnknownSync(SovriumValidateBundleActionSchema)
  const step = {
    name: 'checkBundle',
    type: 'sovrium',
    operator: 'validateBundle',
    props: { objectKey: 'deployments/atelier-crm/r42.tar.gz' },
  }

  test('decodes a literal object key', () => {
    expect(decode(step).props.objectKey).toBe('deployments/atelier-crm/r42.tar.gz')
  })

  test('decodes an object key read from the trigger', () => {
    const decoded = decode({ ...step, props: { objectKey: '{{trigger.data.body.objectKey}}' } })
    expect(decoded.props.objectKey).toBe('{{trigger.data.body.objectKey}}')
  })

  test('refuses a step with no object key', () => {
    expect(() => decode({ ...step, props: {} })).toThrow('objectKey')
  })

  test('takes no url, path or inline archive', () => {
    const decoded = decode({ ...step, props: { ...step.props, url: 'https://example.com/b.tgz' } })
    expect(Object.keys(decoded.props)).toEqual(['objectKey'])
  })
})
