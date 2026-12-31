/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AgentKnowledgeSchema } from './knowledge'

describe('AgentKnowledgeSchema', () => {
  const decode = Schema.decodeUnknownSync(AgentKnowledgeSchema)

  test('should accept empty object (all optional)', () => {
    expect(decode({})).toEqual({})
  })

  test('should accept config with tables only', () => {
    const result = decode({
      tables: [{ table: 'faq', fields: ['question', 'answer'] }],
    })
    expect(result.tables).toHaveLength(1)
    expect(result.tables![0]!.table).toBe('faq')
    expect(result.tables![0]!.fields).toEqual(['question', 'answer'])
  })

  test('should accept config with documents only', () => {
    const result = decode({
      documents: [{ path: '/knowledge/manual.pdf', label: 'Product Manual' }],
    })
    expect(result.documents).toHaveLength(1)
    expect(result.documents![0]!.path).toBe('/knowledge/manual.pdf')
  })

  test('should accept config with both tables and documents', () => {
    const result = decode({
      tables: [{ table: 'docs', fields: ['content'], filter: { status: 'published' } }],
      documents: [{ path: '/guide.pdf' }],
    })
    expect(result.tables).toHaveLength(1)
    expect(result.documents).toHaveLength(1)
  })

  test('should reject table with empty fields array', () => {
    expect(() => decode({ tables: [{ table: 'faq', fields: [] }] })).toThrow()
  })

  test('should reject table with empty table name', () => {
    expect(() => decode({ tables: [{ table: '', fields: ['q'] }] })).toThrow()
  })

  test('should reject document with empty path', () => {
    expect(() => decode({ documents: [{ path: '' }] })).toThrow()
  })
})
