/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FlowCommitActionSchema } from './commit'

describe('FlowCommitActionSchema', () => {
  test('accepts a commit step with no props', () => {
    const result = Schema.decodeSync(FlowCommitActionSchema)({
      name: 'keepInvoice',
      type: 'flow',
      operator: 'commit',
      props: {},
    })
    expect(result.operator).toBe('commit')
  })

  test('refuses another operator', () => {
    expect(() =>
      Schema.decodeUnknownSync(FlowCommitActionSchema)({
        name: 'keepInvoice',
        type: 'flow',
        operator: 'save',
        props: {},
      })
    ).toThrow()
  })
})
