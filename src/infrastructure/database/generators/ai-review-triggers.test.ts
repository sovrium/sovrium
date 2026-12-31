/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { AI_STATUS_KEY } from './ai-field-triggers'
import { generateAiReviewTriggers, withoutReviewedFields } from './ai-review-triggers'
import type { Table } from '@/domain/models/app/tables'

const table = {
  id: 1,
  name: 'articles',
  [AI_STATUS_KEY]: { appId: 'news', tableName: 'articles' },
  fields: [
    { id: 1, name: 'body', type: 'long-text' },
    {
      id: 2,
      name: 'summary',
      type: 'ai-summary',
      sourceFields: ['body'],
      computeOn: 'both',
      review: true,
    },
    {
      id: 3,
      name: 'digest',
      type: 'ai-summary',
      sourceFields: ['body'],
      computeOn: 'manual',
      review: true,
    },
    {
      id: 4,
      name: 'topic',
      type: 'ai-categorize',
      sourceFields: ['body'],
      categories: ['a', 'b'],
      review: true,
    },
    { id: 5, name: 'excerpt', type: 'ai-summary', sourceFields: ['body'] },
  ],
} as unknown as Table

describe('generateAiReviewTriggers', () => {
  const statements = generateAiReviewTriggers(table)

  test('one trigger bundle per reviewed field a write computes, under the kind’s own names', () => {
    expect(statements).toHaveLength(6)
    expect(statements.join('\n')).toContain('compute_articles_summary_summary')
    expect(statements.join('\n')).toContain('compute_articles_topic_category')
    expect(statements.join('\n')).toContain('trigger_articles_topic_ai_categorize')
    expect(statements.join('\n')).not.toContain('digest')
    expect(statements.join('\n')).not.toContain('excerpt')
  })

  test('the field is never assigned: it is marked pending and the refinement notified', () => {
    const summary = statements[0] ?? ''
    expect(summary).not.toMatch(/NEW\."?summary"?\s*=/)
    expect(summary).toContain("'pending'")
    // The pending mark ends any proposal the field held.
    expect(summary).toMatch(/DO UPDATE SET status = 'pending', error = NULL, proposal = NULL/)
    expect(summary).toContain('pg_notify')
  })
})

describe('withoutReviewedFields', () => {
  test('leaves each kind’s generator the fields that are not reviewed, the status key kept', () => {
    const left = withoutReviewedFields(table)
    expect(left.fields.map((field) => field.name)).toEqual(['body', 'excerpt'])
    expect((left as unknown as Record<symbol, unknown>)[AI_STATUS_KEY]).toEqual({
      appId: 'news',
      tableName: 'articles',
    })
  })
})
