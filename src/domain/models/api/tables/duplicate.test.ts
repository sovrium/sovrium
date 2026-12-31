/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  MAX_DUPLICATE_CHILD_LINKS,
  duplicateRecordRequestSchema,
  duplicateRecordResponseSchema,
} from './duplicate'
import { createRecordRequestSchema } from './records'

describe('duplicate wire schemas', () => {
  test('the request body is optional in every part', () => {
    const decode = Schema.decodeUnknownSync(duplicateRecordRequestSchema)
    expect(decode({})).toEqual({})
    expect(
      decode({
        fields: { title: 'Kick-off (copy)' },
        children: [{ table: 'tasks', field: 'project' }],
      })
    ).toEqual({
      fields: { title: 'Kick-off (copy)' },
      children: [{ table: 'tasks', field: 'project' }],
    })
  })

  test(`refuses more than ${MAX_DUPLICATE_CHILD_LINKS} child links`, () => {
    const children = Array.from({ length: MAX_DUPLICATE_CHILD_LINKS + 1 }, (_, i) => ({
      table: `t${i}`,
      field: 'parent',
    }))
    expect(Schema.decodeResult(duplicateRecordRequestSchema)({ children })._tag).toBe('Failure')
  })

  test('the answer is a created record with its source and its child counts', () => {
    const answer = {
      id: '42',
      fields: { title: 'Kick-off' },
      title: 'Kick-off',
      createdAt: '2026-11-12T09:00:00.000Z',
      updatedAt: '2026-11-12T09:00:00.000Z',
      duplicatedFrom: '7',
      children: [{ table: 'tasks', field: 'project', count: 3 }],
    }
    expect(Schema.decodeResult(duplicateRecordResponseSchema)(answer)._tag).toBe('Success')
    const { duplicatedFrom: _source, ...withoutSource } = answer
    expect(Schema.decodeUnknownResult(duplicateRecordResponseSchema)(withoutSource)._tag).toBe(
      'Failure'
    )
  })

  test('a create names a template only beside fields, and null opts out of the default', () => {
    const decode = Schema.decodeUnknownSync(createRecordRequestSchema)
    expect(decode({ fields: {}, template: 'bug_report' })).toEqual({
      fields: {},
      template: 'bug_report',
    })
    expect(decode({ fields: { title: 'x' }, template: null })).toEqual({
      fields: { title: 'x' },
      template: null,
    })
    expect(decode({ template: 'bug_report' })).toEqual({ fields: { template: 'bug_report' } })
  })
})
