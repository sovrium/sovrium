/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { HttpPatchActionSchema } from './patch'

describe('HttpPatchActionSchema', () => {
  const decode = Schema.decodeUnknownSync(HttpPatchActionSchema)

  test('accepts valid PATCH action', () => {
    const result = decode({
      name: 'updateUser',
      type: 'http',
      operator: 'patch',
      props: {
        url: 'https://api.example.com/users/{{userId}}',
        body: { status: 'active' },
      },
    })
    expect(result.operator).toBe('patch')
  })

  test('accepts PATCH without body', () => {
    const result = decode({
      name: 'patchResource',
      type: 'http',
      operator: 'patch',
      props: { url: 'https://example.com/resource' },
    })
    expect(result.props.body).toBeUndefined()
  })

  test('rejects timeout above 120000', () => {
    expect(() =>
      decode({
        name: 'patch',
        type: 'http',
        operator: 'patch',
        props: { url: 'https://example.com', timeout: 200_000 },
      })
    ).toThrow()
  })
})
