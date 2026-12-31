/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isProposalLive,
  MAX_PROPOSAL_BYTES,
  proposalSizeRefusal,
  isReviewedAiField,
  mayReadProposal,
  PROPOSAL_LIFETIME_MS,
  resolveNamedRecordIds,
  reviewedFieldOf,
  reviewedFieldsOf,
  reviewedProposalOf,
  UNSHAPED_REPLY_ERROR,
  reviewedValueRefusal,
} from './ai-review-service'
import type { App } from '@/domain/models/app'

const app = {
  name: 'review-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        { id: 1, name: 'body', type: 'long-text' },
        { id: 2, name: 'notes', type: 'long-text' },
        { id: 3, name: 'summary', type: 'ai-summary', sourceFields: ['body'], review: true },
        {
          id: 4,
          name: 'briefing',
          type: 'ai-summary',
          sourceFields: ['body', 'notes'],
          review: true,
        },
        { id: 5, name: 'excerpt', type: 'ai-summary', sourceFields: ['body'] },
      ],
      permissions: {
        read: 'authenticated',
        fields: [{ field: 'notes', read: ['admin'], write: ['admin'] }],
      },
    },
  ],
} as unknown as App

describe('isReviewedAiField', () => {
  test('only an AI field declaring review: true is reviewed', () => {
    expect(isReviewedAiField({ name: 's', type: 'ai-summary', review: true })).toBe(true)
    expect(isReviewedAiField({ name: 's', type: 'ai-summary' })).toBe(false)
    expect(isReviewedAiField({ name: 't', type: 'long-text', review: true })).toBe(false)
  })
})

describe('reviewedFieldOf', () => {
  test('names the kind and sources of a reviewed field, nothing for any other', () => {
    expect(reviewedFieldOf(app, 'articles', 'briefing')).toEqual({
      name: 'briefing',
      kind: 'ai-summary',
      sourceFields: ['body', 'notes'],
    })
    expect(reviewedFieldOf(app, 'articles', 'excerpt')).toBeUndefined()
    expect(reviewedFieldOf(app, 'articles', 'missing')).toBeUndefined()
    expect(reviewedFieldsOf(app, 'articles').map((field) => field.name)).toEqual([
      'summary',
      'briefing',
    ])
  })
})

describe('mayReadProposal', () => {
  const member = { role: 'member', groups: [] }
  const admin = { role: 'admin', groups: [], adminEquivalent: true }

  test('a reader of the field and every source reads the proposal', () => {
    expect(mayReadProposal(app, 'articles', member, 'summary')).toBe(true)
    expect(mayReadProposal(app, 'articles', admin, 'briefing')).toBe(true)
  })

  test('a reader barred from one source does not', () => {
    expect(mayReadProposal(app, 'articles', member, 'briefing')).toBe(false)
  })

  test('a field that is not reviewed has no proposal to read', () => {
    expect(mayReadProposal(app, 'articles', admin, 'excerpt')).toBe(false)
  })
})

describe('isProposalLive', () => {
  test('a proposal waits for 30 days, no longer', () => {
    const now = Date.UTC(2026, 10, 16)
    expect(PROPOSAL_LIFETIME_MS).toBe(30 * 24 * 60 * 60 * 1000)
    expect(isProposalLive(now - 1000, now)).toBe(true)
    expect(isProposalLive(now - PROPOSAL_LIFETIME_MS, now)).toBe(false)
    expect(isProposalLive(Number.NaN, now)).toBe(false)
  })
})

describe('reviewedValueRefusal', () => {
  test('a category must be one the field lists now', () => {
    const rules = { type: 'ai-categorize', categories: ['harbour', 'weather'] }
    expect(reviewedValueRefusal(rules, 'harbour')).toBeUndefined()
    expect(reviewedValueRefusal(rules, 'events')).toBe('must be one of harbour, weather')
  })

  test('tags come from the list, within maxTags', () => {
    const rules = { type: 'ai-tag', tags: ['a', 'b', 'c'], maxTags: 2 }
    expect(reviewedValueRefusal(rules, ['a', 'b'])).toBeUndefined()
    expect(reviewedValueRefusal(rules, '["a"]')).toBeUndefined()
    expect(reviewedValueRefusal(rules, ['z'])).toBe('may hold only the tags a, b, c')
    expect(reviewedValueRefusal(rules, ['a', 'b', 'c'])).toBe('may hold at most 2 tags')
  })

  test('an extraction holds only the keys of its schema', () => {
    const rules = { type: 'ai-extract', schema: { name: 'string' } }
    expect(reviewedValueRefusal(rules, { name: 'Ada' })).toBeUndefined()
    expect(reviewedValueRefusal(rules, { age: 3 })).toBe('has no key age in its schema')
    expect(reviewedValueRefusal(rules, 'prose')).toBe('must be an object')
  })

  test('text kinds take text, and an empty value is never refused', () => {
    expect(reviewedValueRefusal({ type: 'ai-summary' }, 'Text')).toBeUndefined()
    expect(reviewedValueRefusal({ type: 'ai-summary' }, 3)).toBe('must be text')
    expect(reviewedValueRefusal({ type: 'ai-categorize', categories: [] }, null)).toBeUndefined()
  })
})

describe('resolveNamedRecordIds', () => {
  test('two spellings of one row resolve to its own id, once', () => {
    expect(resolveNamedRecordIds(['7', '07', '007'], ['7'])).toEqual(['7'])
  })

  test('any id matching no live row refuses the whole request', () => {
    expect(resolveNamedRecordIds(['7', '999999'], ['7'])).toBeUndefined()
    expect(resolveNamedRecordIds(['8'], [])).toBeUndefined()
  })

  test('a text or UUID key matches its own spelling', () => {
    const uuid = '3f2a6c1e-8b4d-4e2a-9c1f-0a1b2c3d4e5f'
    expect(resolveNamedRecordIds([uuid.toUpperCase()], [uuid])).toEqual([uuid])
    expect(resolveNamedRecordIds(['harbour'], ['harbour'])).toEqual(['harbour'])
  })
})

describe('proposalSizeRefusal', () => {
  test('a proposal holds at most 32,768 bytes', () => {
    expect(MAX_PROPOSAL_BYTES).toBe(32_768)
    expect(proposalSizeRefusal({}, 'a'.repeat(32_768))).toBeUndefined()
    expect(proposalSizeRefusal({}, 'a'.repeat(32_769))).toContain('32768 bytes')
    // Bytes, not characters: 16,385 two-byte characters are over.
    expect(proposalSizeRefusal({}, 'é'.repeat(16_385))).toBeDefined()
  })

  test('and no more than a declared maxLength', () => {
    expect(proposalSizeRefusal({ maxLength: 5 }, 'short')).toBeUndefined()
    expect(proposalSizeRefusal({ maxLength: 5 }, 'longer')).toContain('5 characters')
  })
})

describe('reviewedProposalOf', () => {
  test('an answer the field holds is its proposal, in stored form', () => {
    expect(reviewedProposalOf({ type: 'ai-summary' }, 'ai-summary', 'Text')).toEqual({
      proposal: 'Text',
    })
  })

  test('an answer refused by the type or over the size limit is not held', () => {
    const rules = { type: 'ai-categorize', categories: ['a'] }
    expect(reviewedProposalOf(rules, 'ai-categorize', 'b')).toEqual({ error: UNSHAPED_REPLY_ERROR })
    expect(
      'error' in reviewedProposalOf({ type: 'ai-summary', maxLength: 2 }, 'ai-summary', 'long')
    ).toBe(true)
  })
})
