/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SignatureSendActionSchema } from './send'

describe('SignatureSendActionSchema', () => {
  test('takes the flow and an optional record id', () => {
    const step = Schema.decodeSync(SignatureSendActionSchema)({
      name: 'send_contract',
      type: 'signature',
      operator: 'send',
      props: { flow: 'employment_contract', recordId: '{{trigger.record.id}}' },
    })
    expect(step.props.flow).toBe('employment_contract')
  })

  test('requires a flow', () => {
    expect(() =>
      Schema.decodeUnknownSync(SignatureSendActionSchema)({
        name: 'send_contract',
        type: 'signature',
        operator: 'send',
        props: {},
      })
    ).toThrow()
  })
})
