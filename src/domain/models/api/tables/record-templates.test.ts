/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { templatesDueRequestSchema, templatesDueResponseSchema } from './record-templates'

describe('templates-due wire schemas', () => {
  test('the request names the minute to run as an ISO instant', () => {
    expect(
      Schema.decodeResult(templatesDueRequestSchema)({ at: '2026-11-16T09:00:00Z' })._tag
    ).toBe('Success')
    expect(Schema.decodeResult(templatesDueRequestSchema)({ at: 'monday' })._tag).toBe('Failure')
  })

  test('the answer maps each template that ran to the record it created', () => {
    expect(
      Schema.decodeResult(templatesDueResponseSchema)({
        created: { 'meetings.weekly_review': '12' },
      })._tag
    ).toBe('Success')
    expect(
      Schema.decodeUnknownResult(templatesDueResponseSchema)({ created: { x: 12 } })._tag
    ).toBe('Failure')
  })
})
