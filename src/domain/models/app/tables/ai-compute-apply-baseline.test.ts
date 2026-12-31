/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { applyAiComputeBaseline } from './ai-compute-apply-baseline'
import type { Table } from '@/domain/models/app/tables'

const summaryTable = (computeOn = 'create'): Table =>
  ({
    id: 1,
    name: 'articles',
    fields: [
      { id: 1, name: 'body', type: 'long-text' },
      { id: 2, name: 'summary', type: 'ai-summary', sourceFields: ['body'], computeOn },
    ],
  }) as unknown as Table

describe('applyAiComputeBaseline — ai-summary', () => {
  test('INSERT computes the baseline excerpt and merges it', () => {
    const merge = applyAiComputeBaseline({
      table: summaryTable(),
      op: 'insert',
      incoming: { body: '  Hello world from the baseline  ' },
    })
    expect(merge).toEqual({ summary: 'Hello world from the baseline' })
  })

  test('INSERT preserves an explicit user value (omits it from the merge)', () => {
    const merge = applyAiComputeBaseline({
      table: summaryTable(),
      op: 'insert',
      incoming: { body: 'source', summary: 'My own summary' },
    })
    expect(merge).toEqual({})
  })

  test('INSERT with empty source yields a null baseline', () => {
    const merge = applyAiComputeBaseline({
      table: summaryTable(),
      op: 'insert',
      incoming: { body: '' },
    })
    expect(merge).toEqual({ summary: null })
  })

  test('does not fire on update when computeOn is create', () => {
    const merge = applyAiComputeBaseline({
      table: summaryTable('create'),
      op: 'update',
      incoming: { body: 'new body' },
      old: { body: 'old body', summary: 'old summary' },
    })
    expect(merge).toEqual({})
  })

  test('UPDATE recomputes when source changed (computeOn both)', () => {
    const merge = applyAiComputeBaseline({
      table: summaryTable('both'),
      op: 'update',
      incoming: { body: 'fresh content' },
      old: { body: 'stale content', summary: 'stale content' },
    })
    expect(merge).toEqual({ summary: 'fresh content' })
  })

  test('UPDATE preserves when no source field changed', () => {
    const merge = applyAiComputeBaseline({
      table: summaryTable('both'),
      op: 'update',
      incoming: { views: 5 },
      old: { body: 'unchanged', summary: 'unchanged' },
    })
    expect(merge).toEqual({})
  })
})

describe('applyAiComputeBaseline — multi-kind merge', () => {
  const table: Table = {
    id: 1,
    name: 'tickets',
    fields: [
      { id: 1, name: 'comment', type: 'long-text' },
      {
        id: 2,
        name: 'category',
        type: 'ai-categorize',
        sourceFields: ['comment'],
        categories: ['billing', 'technical'],
        computeOn: 'create',
      },
      {
        id: 3,
        name: 'tags',
        type: 'ai-tag',
        sourceFields: ['comment'],
        tags: ['urgent', 'technical'],
        computeOn: 'create',
      },
      {
        id: 4,
        name: 'sentiment',
        type: 'ai-sentiment',
        sourceFields: ['comment'],
        computeOn: 'create',
      },
    ],
  } as unknown as Table

  test('computes every fired AI-compute field on insert', () => {
    const merge = applyAiComputeBaseline({
      table,
      op: 'insert',
      incoming: { comment: 'The server returned a technical error and I am frustrated' },
    })
    expect(merge.category).toBe('technical')
    expect(merge.tags).toEqual(['technical'])
    expect(merge.sentiment).toMatchObject({ label: 'negative' })
  })
})

describe('applyAiComputeBaseline — a reviewed field', () => {
  test('a field declared review: true gets no first draft, on a create or an update', () => {
    const table = {
      id: 1,
      name: 'articles',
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
      ],
    } as unknown as Table
    expect(applyAiComputeBaseline({ table, op: 'insert', incoming: { body: 'Text' } })).toEqual({})
    expect(
      applyAiComputeBaseline({
        table,
        op: 'update',
        incoming: { body: 'New' },
        old: { body: 'Old' },
      })
    ).toEqual({})
  })
})
