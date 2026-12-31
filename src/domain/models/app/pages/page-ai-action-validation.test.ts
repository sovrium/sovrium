/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { pageAiActionsNeedAuth, validatePageAiActions } from './page-ai-action-validation'

const desk = (overrides: Readonly<Record<string, unknown>> = {}, action = {}) => ({
  name: 'bakery',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'customer_feedback',
      fields: [
        { id: 1, name: 'comment', type: 'long-text' },
        { id: 2, name: 'photo', type: 'single-attachment' },
      ],
      views: [
        { id: 'low_ratings', name: 'Low ratings' },
        { id: 'per_day', name: 'Per day', query: 'SELECT 1 AS n' },
      ],
    },
  ],
  agents: [{ name: 'insights', tools: { tables: ['customer_feedback'] } }],
  pages: [
    {
      name: 'feedback',
      components: [
        {
          type: 'button',
          action: {
            action: 'openAiSummary',
            table: 'customer_feedback',
            view: 'low_ratings',
            agent: 'insights',
            ...action,
          },
        },
      ],
    },
  ],
  ...overrides,
})

describe('validatePageAiActions', () => {
  test('a sound button is admitted', () => {
    expect(validatePageAiActions(desk())).toEqual([])
  })

  test('an unknown agent, an unlisted table and a missing auth are refused, naming the page', () => {
    expect(validatePageAiActions(desk({}, { agent: 'analyst' }))).toEqual([
      "Page 'feedback': the openAiSummary button names agent 'analyst', which the app does not declare.",
    ])
    expect(
      validatePageAiActions(desk({ agents: [{ name: 'insights', tools: { tables: ['notes'] } }] }))
    ).toEqual([
      "Page 'feedback': the openAiSummary button sends table 'customer_feedback' to agent 'insights', whose tools.tables does not list it.",
    ])
    expect(validatePageAiActions(desk({ auth: undefined }))).toEqual([
      "Page 'feedback': the openAiSummary button needs sign-in. Declare auth in the app.",
    ])
  })

  test('an unknown view and an unknown field are refused', () => {
    expect(validatePageAiActions(desk({}, { view: 'this_week', fields: ['rating'] }))).toEqual([
      "Page 'feedback': the openAiSummary button names field 'rating', which table 'customer_feedback' does not have.",
      "Page 'feedback': the openAiSummary button names view 'this_week', which table 'customer_feedback' does not have.",
    ])
  })

  test("a summary whose fields name none of its view's is refused; one sharing a field is admitted", () => {
    const withViewFields = (fields: readonly string[]) =>
      desk(
        {
          tables: [
            {
              id: 1,
              name: 'customer_feedback',
              fields: [
                { id: 1, name: 'comment', type: 'long-text' },
                { id: 2, name: 'rating', type: 'integer' },
              ],
              views: [{ id: 'low_ratings', name: 'Low ratings', fields: ['comment'] }],
            },
          ],
        },
        { fields }
      )
    expect(validatePageAiActions(withViewFields(['rating']))).toEqual([
      "Page 'feedback': the openAiSummary button's fields name none of the fields view 'low_ratings' shows, so it would send no column. Name a field the view shows.",
    ])
    expect(validatePageAiActions(withViewFields(['comment', 'rating']))).toEqual([])
    expect(validatePageAiActions(desk({}, { fields: ['comment'] }))).toEqual([])
  })

  test('drafts refuse a field the AI cannot draft', () => {
    const drafts = desk({}, { action: 'openAiDrafts', view: undefined, fields: ['photo'] })
    expect(validatePageAiActions(drafts)).toEqual([
      "Page 'feedback': the openAiDrafts button names field 'photo', which the AI cannot draft. Name text, number, date, checkbox or single-select fields.",
    ])
  })
})

describe('validatePageAiActions — a view written as a query', () => {
  test('a button naming a view written as a query is refused, naming the page and the view', () => {
    expect(validatePageAiActions(desk({}, { view: 'per_day' }))).toEqual([
      "Page 'feedback': openAiSummary.view: the view 'per_day' of table 'customer_feedback' is written as a query, which is never served as records. Bind the table directly, or a view described by fields, filters and sorts, instead.",
    ])
  })
})

describe('pageAiActionsNeedAuth', () => {
  test('names the page of the first button in an app without sign-in', () => {
    expect(pageAiActionsNeedAuth(desk({ auth: undefined }))).toBe(
      "Page 'feedback': the openAiSummary button needs sign-in. Declare auth in the app."
    )
    expect(pageAiActionsNeedAuth(desk())).toBe(true)
  })
})
