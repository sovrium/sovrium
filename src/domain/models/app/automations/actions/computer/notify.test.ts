/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComputerNotifyActionSchema } from './notify'

describe('ComputerNotifyActionSchema', () => {
  test('should decode a notify step with a templated title and body', () => {
    const action = Schema.decodeSync(ComputerNotifyActionSchema)({
      name: 'tellOwner',
      type: 'computer',
      operator: 'notify',
      props: {
        title: 'Invoice {{trigger.data.record.number}} paid',
        body: '{{trigger.data.record.customer}} paid {{trigger.data.record.total}} EUR.',
      },
    })
    expect(action.props.title).toBe('Invoice {{trigger.data.record.number}} paid')
  })

  test('should decode a notify step with a title and no body', () => {
    const action = Schema.decodeSync(ComputerNotifyActionSchema)({
      name: 'tellOwner',
      type: 'computer',
      operator: 'notify',
      props: { title: 'New order to prepare' },
    })
    expect(action.props.body).toBeUndefined()
  })

  test('should refuse a notify step with no title', () => {
    expect(() =>
      Schema.decodeUnknownSync(ComputerNotifyActionSchema)({
        name: 'tellOwner',
        type: 'computer',
        operator: 'notify',
        props: { body: 'A body with nothing above it' },
      })
    ).toThrow()
  })

  test('should refuse an empty title', () => {
    expect(() =>
      Schema.decodeSync(ComputerNotifyActionSchema)({
        name: 'tellOwner',
        type: 'computer',
        operator: 'notify',
        props: { title: '' },
      })
    ).toThrow()
  })
})
