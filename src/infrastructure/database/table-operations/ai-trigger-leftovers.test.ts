/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { planAiTriggerLeftoverDrops } from './ai-trigger-leftovers'
import { generateAiComputeTriggers } from './table-features'
import type { Table } from '@/domain/models/app/tables'

const articles = (summary: 'both' | 'manual' | 'absent'): Table =>
  ({
    id: 1,
    name: 'articles',
    fields: [
      { id: 1, name: 'body', type: 'long-text' },
      ...(summary === 'absent'
        ? []
        : [
            {
              id: 2,
              name: 'summary',
              type: 'ai-summary',
              sourceFields: ['body'],
              computeOn: summary,
            },
          ]),
    ],
  }) as unknown as Table

/** The oid of the app's own `articles` table in the catalog. */
const ARTICLES_OID = 16_384

const installed = {
  relationOid: ARTICLES_OID,
  triggers: [
    'trigger_articles_summary_ai_summary',
    'trigger_articles_created_at',
    'trigger_compute_articles_formulas',
  ],
  functions: [
    {
      name: 'compute_articles_summary_summary',
      calledBy: [{ relationOid: ARTICLES_OID, trigger: 'trigger_articles_summary_ai_summary' }],
    },
    {
      name: 'compute_articles_formulas',
      calledBy: [{ relationOid: ARTICLES_OID, trigger: 'trigger_compute_articles_formulas' }],
    },
  ],
}

const reviewed = (computeOn: 'both' | 'manual'): Table =>
  ({
    ...articles('both'),
    fields: [
      { id: 1, name: 'body', type: 'long-text' },
      {
        id: 2,
        name: 'summary',
        type: 'ai-summary',
        sourceFields: ['body'],
        computeOn,
        review: true,
      },
    ],
  }) as unknown as Table
const plan = (table: Table) =>
  planAiTriggerLeftoverDrops({
    relation: 'articles',
    generated: generateAiComputeTriggers(table),
    ...installed,
  })

describe('planAiTriggerLeftoverDrops', () => {
  test('drops nothing while the field still computes', () => {
    const table = articles('both')
    expect(
      planAiTriggerLeftoverDrops({
        relation: 'articles',
        generated: generateAiComputeTriggers(table),
        ...installed,
      })
    ).toEqual([])
  })

  test('drops the trigger and function of a field removed or switched to manual', () => {
    const expected = [
      'DROP TRIGGER IF EXISTS trigger_articles_summary_ai_summary ON articles',
      'DROP FUNCTION IF EXISTS compute_articles_summary_summary()',
    ]
    for (const state of ['manual', 'absent'] as const) {
      const table = articles(state)
      expect(
        planAiTriggerLeftoverDrops({
          relation: 'articles',
          generated: generateAiComputeTriggers(table),
          ...installed,
        })
      ).toEqual(expected)
    }
  })

  test('a field turned reviewed keeps its kind’s trigger names, and turned reviewed and manual loses them', () => {
    expect(plan(reviewed('both'))).toEqual([])
    expect(plan(reviewed('manual'))).toEqual([
      'DROP TRIGGER IF EXISTS trigger_articles_summary_ai_summary ON articles',
      'DROP FUNCTION IF EXISTS compute_articles_summary_summary()',
    ])
  })

  test('keeps the formula trigger and every non-AI trigger', () => {
    const drops = planAiTriggerLeftoverDrops({
      relation: 'articles',
      generated: [],
      ...installed,
    })
    expect(drops.join('\n')).not.toContain('formulas')
    expect(drops.join('\n')).not.toContain('created_at')
  })

  test("leaves a function another table's trigger still calls", () => {
    const drops = planAiTriggerLeftoverDrops({
      relation: 'articles',
      relationOid: ARTICLES_OID,
      generated: [],
      triggers: [],
      functions: [
        {
          name: 'compute_articles_notes_summary_summary',
          calledBy: [{ relationOid: 16_390, trigger: 'trigger_articles_notes_summary_ai_summary' }],
        },
        { name: 'compute_articles_orphan_summary', calledBy: [] },
      ],
    })
    expect(drops).toEqual(['DROP FUNCTION IF EXISTS compute_articles_orphan_summary()'])
  })

  describe('a caller on a same-named table in another schema', () => {
    const POSTS_OID = 16_384
    const ARCHIVE_POSTS_OID = 24_601
    const leftover = 'trigger_posts_blurb_ai_summary'
    const inventory = (callers: readonly number[]) => ({
      relation: 'posts',
      relationOid: POSTS_OID,
      generated: [],
      triggers: [leftover],
      functions: [
        {
          name: 'compute_posts_blurb_summary',
          calledBy: callers.map((relationOid) => ({ relationOid, trigger: leftover })),
        },
      ],
    })

    test('keeps the function it calls, and still drops the trigger on the app table', () => {
      expect(planAiTriggerLeftoverDrops(inventory([POSTS_OID, ARCHIVE_POSTS_OID]))).toEqual([
        'DROP TRIGGER IF EXISTS trigger_posts_blurb_ai_summary ON posts',
      ])
    })

    test('drops both once the app table is the only caller', () => {
      expect(planAiTriggerLeftoverDrops(inventory([POSTS_OID]))).toEqual([
        'DROP TRIGGER IF EXISTS trigger_posts_blurb_ai_summary ON posts',
        'DROP FUNCTION IF EXISTS compute_posts_blurb_summary()',
      ])
    })
  })
})
