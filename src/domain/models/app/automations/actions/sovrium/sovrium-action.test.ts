/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SovriumActionSchema } from './sovrium-action'

describe('SovriumActionSchema', () => {
  const decode = Schema.decodeUnknownSync(SovriumActionSchema)
  const step = {
    name: 'step',
    type: 'sovrium',
    operator: 'validateConfig',
    props: { config: { name: 'my-app', tables: [] } },
  }

  test('decodes the validateConfig step', () => {
    const result = decode(step)
    expect(result.type).toBe('sovrium')
    expect(result.operator).toBe('validateConfig')
  })

  test('decodes the validateBundle step', () => {
    const result = decode({
      name: 'checkBundle',
      type: 'sovrium',
      operator: 'validateBundle',
      props: { objectKey: 'deployments/atelier-crm/r42.tar.gz' },
    })
    expect(result.operator).toBe('validateBundle')
  })

  test('refuses any other sovrium operator — validateConfig and validateBundle are the only ones', () => {
    expect(() => decode({ ...step, operator: 'deployConfig' })).toThrow()
  })

  test('refuses a step of another action type', () => {
    expect(() => decode({ ...step, type: 'webhook' })).toThrow()
  })
})
