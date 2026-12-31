/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { InstanceActionSchema } from './instance-action'

const decode = Schema.decodeUnknownSync(InstanceActionSchema)

describe('InstanceActionSchema', () => {
  test('unions exactly the sixteen declared operators', () => {
    expect(InstanceActionSchema.ast.types).toHaveLength(16)
  })

  test('decodes every operator of the family', () => {
    const operators = [
      ['status', {}],
      ['usage', {}],
      ['start', {}],
      ['stop', {}],
      ['restart', {}],
      ['rollback', {}],
      ['remove', { purge: false }],
      ['health', {}],
      ['logs', {}],
      ['backup', { destination: { objectKey: 'b.tar.gz' } }],
      ['restore', { source: { objectKey: 'b.tar.gz' } }],
      ['seed', { mode: 'if-empty' }],
    ] as const
    for (const [operator, props] of operators) {
      expect(
        decode({ name: 'step', type: 'instance', operator, props: { slug: 'crm', ...props } })
          .operator
      ).toBe(operator)
    }
  })

  test('decodes the two engine-store operators, which name no app', () => {
    expect(
      decode({
        name: 'step',
        type: 'instance',
        operator: 'engineInstall',
        props: { version: '0.36.0' },
      }).operator
    ).toBe('engineInstall')
    expect(
      decode({ name: 'step', type: 'instance', operator: 'enginePrune', props: { keep: [] } })
        .operator
    ).toBe('enginePrune')
  })

  test('decodes hostResources, which names no app and takes no props', () => {
    expect(
      decode({ name: 'step', type: 'instance', operator: 'hostResources', props: {} }).operator
    ).toBe('hostResources')
  })

  test('refuses an operator the family does not have', () => {
    expect(() =>
      decode({ name: 'step', type: 'instance', operator: 'enable', props: { slug: 'crm' } })
    ).toThrow()
  })
})
