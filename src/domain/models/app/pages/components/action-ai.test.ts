/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ActionSchema } from './action'
import { OpenAiDraftsActionSchema, OpenAiSummaryActionSchema } from './action-ai'

describe('OpenAiSummaryActionSchema', () => {
  test('accepts a summary of a view by an agent', () => {
    const action = Schema.decodeSync(OpenAiSummaryActionSchema)({
      action: 'openAiSummary',
      table: 'customer_feedback',
      view: 'this_week',
      agent: 'insights',
      fields: ['comment', 'rating'],
      questions: false,
    })
    expect(action.view).toBe('this_week')
    expect(action.questions).toBe(false)
  })

  test('requires an agent', () => {
    expect(() =>
      Schema.decodeUnknownSync(OpenAiSummaryActionSchema)({
        action: 'openAiSummary',
        table: 'customer_feedback',
      })
    ).toThrow()
  })

  test('is a member of the page action union', () => {
    const action = Schema.decodeSync(ActionSchema)({
      action: 'openAiSummary',
      table: 'customer_feedback',
      agent: 'insights',
    })
    expect(action).toMatchObject({ action: 'openAiSummary' })
  })
})

describe('OpenAiDraftsActionSchema', () => {
  test('accepts drafts of named fields, up to twenty', () => {
    const action = Schema.decodeSync(OpenAiDraftsActionSchema)({
      action: 'openAiDrafts',
      table: 'blog_posts',
      agent: 'copywriter',
      fields: ['title', 'summary'],
      maxCount: 20,
    })
    expect(action.maxCount).toBe(20)
  })

  test('refuses no fields, and more than twenty drafts', () => {
    const decode = Schema.decodeUnknownSync(OpenAiDraftsActionSchema)
    const base = { action: 'openAiDrafts', table: 'blog_posts', agent: 'copywriter' }
    expect(() => decode({ ...base, fields: [] })).toThrow()
    expect(() => decode({ ...base, fields: ['title'], maxCount: 21 })).toThrow()
  })

  test('is a member of the page action union', () => {
    const action = Schema.decodeSync(ActionSchema)({
      action: 'openAiDrafts',
      table: 'blog_posts',
      agent: 'copywriter',
      fields: ['title'],
    })
    expect(action).toMatchObject({ action: 'openAiDrafts' })
  })
})
