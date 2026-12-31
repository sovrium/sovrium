/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormSettings } from './form-settings-validation'

describe('validateFormSettings', () => {
  test('refuses a time limit beside save and resume or an edit window, naming the form and both keys', () => {
    expect(
      validateFormSettings([
        { name: 'quiz', availability: { timeLimit: '20m' }, saveAndResume: { enabled: true } },
      ])
    ).toMatch(/quiz[\s\S]*timeLimit[\s\S]*saveAndResume/)
    expect(
      validateFormSettings([
        { name: 'quiz', availability: { timeLimit: '20m' }, editAfterSubmit: { window: '48h' } },
      ])
    ).toMatch(/quiz[\s\S]*timeLimit[\s\S]*editAfterSubmit/)
  })

  test('accepts a time limit alone, and either key without one', () => {
    expect(validateFormSettings([{ name: 'quiz', availability: { timeLimit: '20m' } }])).toBe(
      undefined
    )
    expect(validateFormSettings([{ name: 'contact', saveAndResume: { enabled: true } }])).toBe(
      undefined
    )
  })
})

describe('validateFormSettings: emailQuestion', () => {
  test('refuses a first question one click does not answer, naming the form and the field', () => {
    expect(
      validateFormSettings(
        [
          {
            name: 'nps-survey',
            submitTo: { table: 'answers' },
            emailQuestion: { enabled: true },
            fields: [{ kind: 'table-field', column: 'comment' }],
          },
        ],
        [{ name: 'answers', fields: [{ name: 'comment', type: 'long-text' }] }]
      )
    ).toMatch(/nps-survey[\s\S]*comment/)
  })

  test('accepts a scale first', () => {
    expect(
      validateFormSettings([
        {
          name: 'nps-survey',
          emailQuestion: { enabled: true },
          fields: [{ kind: 'table-field', column: 'score', scale: { preset: 'nps' } }],
        },
      ])
    ).toBeUndefined()
  })
})

describe('validateFormSettings: review', () => {
  test('refuses a review on a form that is not multi-step, and accepts it on one that is', () => {
    expect(
      validateFormSettings([{ name: 'grant', layout: 'single-page', review: { enabled: true } }])
    ).toMatch(/grant[\s\S]*review/)
    expect(
      validateFormSettings([{ name: 'grant', layout: 'multi-step', review: { enabled: true } }])
    ).toBeUndefined()
  })
})

describe('validateFormSettings: display', () => {
  test('refuses progress on a single-page form, naming the form and the key', () => {
    expect(validateFormSettings([{ name: 'survey', display: { progress: {} } }])).toMatch(
      /survey[\s\S]*progress/
    )
    expect(
      validateFormSettings([{ name: 'survey', layout: 'multi-step', display: { progress: {} } }])
    ).toBe(undefined)
    expect(
      validateFormSettings([{ name: 'poll', layout: 'one-question', display: { progress: {} } }])
    ).toBe(undefined)
  })

  test('refuses a time to complete beside a time limit', () => {
    expect(
      validateFormSettings([
        {
          name: 'quiz',
          display: { timeToComplete: '6m' },
          availability: { timeLimit: '20m' },
        },
      ])
    ).toMatch(/quiz[\s\S]*timeToComplete[\s\S]*timeLimit/)
    expect(validateFormSettings([{ name: 'quiz', display: { timeToComplete: '6m' } }])).toBe(
      undefined
    )
  })
})

describe('validateFormSettings: reset beside one response per respondent', () => {
  test('refuses a reset success, or a success page reset action, beside oneResponsePer', () => {
    expect(
      validateFormSettings([
        { name: 'vote', availability: { oneResponsePer: 'browser' }, onSuccess: { type: 'reset' } },
      ])
    ).toMatch(/vote[\s\S]*reset[\s\S]*oneResponsePer/)
    expect(
      validateFormSettings([
        {
          name: 'vote',
          availability: { oneResponsePer: 'account' },
          endings: [{ onSuccess: { type: 'successPage', actions: [{ action: 'reset' }] } }],
        },
      ])
    ).toMatch(/vote[\s\S]*reset[\s\S]*oneResponsePer/)
  })

  test('accepts a reset on a form that takes any number of answers', () => {
    expect(validateFormSettings([{ name: 'vote', onSuccess: { type: 'reset' } }])).toBe(undefined)
  })
})
