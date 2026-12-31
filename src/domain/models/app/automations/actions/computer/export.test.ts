/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComputerExportActionSchema } from './export'

const decode = Schema.decodeUnknownSync(ComputerExportActionSchema)

describe('ComputerExportActionSchema', () => {
  test('should decode a export step', () => {
    const action = decode({
      name: 'step',
      type: 'computer',
      operator: 'export',
      props: {
        bucket: 'quotes',
        key: '{{steps.render.result.key}}',
        folder: 'quotes',
        path: 'acme/q-1042.pdf',
      },
    })
    expect(action.operator).toBe('export')
  })

  test('should refuse an export step with no key', () => {
    expect(() =>
      decode({
        name: 'step',
        type: 'computer',
        operator: 'export',
        props: { bucket: 'quotes', folder: 'quotes', path: 'acme/q-1042.pdf' },
      })
    ).toThrow()
  })
})
