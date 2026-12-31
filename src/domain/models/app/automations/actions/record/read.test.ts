/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { RecordReadActionSchema } from './read'

describe('RecordReadActionSchema', () => {
  test('should accept a primary-key read', () => {
    const input = {
      name: 'fetchById',
      type: 'record',
      operator: 'read',
      props: {
        table: 'users',
        id: '{{trigger.data.userId}}',
      },
    }
    const result = Schema.decodeUnknownSync(RecordReadActionSchema)(input)
    expect(result.type).toBe('record')
    expect(result.operator).toBe('read')
    expect(result.props.table).toBe('users')
    expect(result.props.id).toBe('{{trigger.data.userId}}')
  })

  test('should accept a literal (non-templated) id', () => {
    const input = {
      name: 'fetchLiteral',
      type: 'record',
      operator: 'read',
      props: { table: 'users', id: '42' },
    }
    expect(Schema.decodeUnknownSync(RecordReadActionSchema)(input).props.id).toBe('42')
  })

  test('should reject when id is missing', () => {
    // `id` is required outright: a `filter` does not stand in for it.
    const input = {
      name: 'bad',
      type: 'record',
      operator: 'read',
      props: { table: 'users' },
    }
    expect(() => Schema.decodeUnknownSync(RecordReadActionSchema)(input)).toThrow()
  })

  test('should reject a filter-only shape, because it carries no id', () => {
    // Refused because `id` is required: the test below shows the `filter` alone
    // would NOT be refused here.
    const input = {
      name: 'fetchByEmail',
      type: 'record',
      operator: 'read',
      props: {
        table: 'users',
        filter: {
          conditions: [{ field: 'email', operator: 'equals', value: '{{trigger.data.email}}' }],
        },
      },
    }
    expect(() => Schema.decodeUnknownSync(RecordReadActionSchema)(input)).toThrow()
  })

  test('does not declare filter — a supplied one is not carried onto the action', () => {
    // A BARE struct decode does not raise on an excess property, it DROPS it.
    // So the refusal an author actually sees comes from the app-level decoder,
    // which runs with excess-property reporting on:
    //
    //   $ sovrium validate app.ts
    //   Unknown property 'filter'
    //     at automations[0].actions[0].props
    //     Accepted here: table, id
    //
    // Asserting `.toThrow()` here would therefore be asserting at the wrong
    // layer — it passes only while some OTHER rule (the required `id`) is doing
    // the work. What this layer genuinely owns is that `filter` is not part of
    // the action's shape.
    const input = {
      name: 'both',
      type: 'record',
      operator: 'read',
      props: {
        table: 'users',
        id: '42',
        filter: { conditions: [{ field: 'email', operator: 'equals', value: 'a@b.c' }] },
      },
    }
    const result = Schema.decodeUnknownSync(RecordReadActionSchema)(input)
    expect(Object.keys(result.props).sort()).toEqual(['id', 'table'])
    expect('filter' in result.props).toBe(false)
  })
})
