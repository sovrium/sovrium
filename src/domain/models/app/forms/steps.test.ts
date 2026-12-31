/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FormReviewSchema, FormStepSchema, GoToRuleSchema } from './steps'

describe('GoToRuleSchema', () => {
  test('accepts a valid go-to rule', () => {
    const result = Schema.decodeSync(GoToRuleSchema)({
      when: { field: 'role', operator: 'eq', value: 'admin' },
      goTo: 'admin-step',
    })
    expect(result.goTo).toBe('admin-step')
  })

  test('rejects rule without goTo', () => {
    expect(() =>
      Schema.decodeUnknownSync(GoToRuleSchema)({
        when: { field: 'role', operator: 'eq', value: 'admin' },
      })
    ).toThrow()
  })
})

describe('FormStepSchema', () => {
  test('accepts minimal step with id and fields', () => {
    const result = Schema.decodeSync(FormStepSchema)({
      id: 'identify',
      fields: ['email'],
    })
    expect(result.id).toBe('identify')
    expect(result.fields).toEqual(['email'])
  })

  test('accepts step with title, description, branching', () => {
    const result = Schema.decodeSync(FormStepSchema)({
      id: 'describe',
      title: 'Describe the issue',
      description: 'Tell us what went wrong.',
      fields: ['subject', 'body'],
      goToWhen: [
        {
          when: { field: 'subject', operator: 'contains', value: 'urgent' },
          goTo: 'priority-step',
        },
      ],
    })
    expect(result.goToWhen?.length).toBe(1)
  })

  test('rejects step with empty fields array', () => {
    expect(() => Schema.decodeSync(FormStepSchema)({ id: 'x', fields: [] })).toThrow()
  })

  test('rejects step without id', () => {
    expect(() => Schema.decodeUnknownSync(FormStepSchema)({ fields: ['email'] })).toThrow()
  })

  test('accepts step with whole-step visibility rule', () => {
    const result = Schema.decodeSync(FormStepSchema)({
      id: 'optional-step',
      fields: ['note'],
      visibleWhen: { field: 'wantsNote', operator: 'eq', value: true },
    })
    expect(result.visibleWhen?.field).toBe('wantsNote')
  })
})

describe('FormReviewSchema', () => {
  const decode = Schema.decodeUnknownSync(FormReviewSchema)

  test('accepts enabled with an optional title and description', () => {
    const review = decode({
      enabled: true,
      title: 'Check your application',
      description: 'You can still change any answer.',
    })
    expect(review.title).toBe('Check your application')
    expect(decode({ enabled: true }).title).toBeUndefined()
  })

  test('refuses an empty title and a missing enabled', () => {
    expect(() => decode({ enabled: true, title: '' })).toThrow()
    expect(() => decode({ title: 'Check' })).toThrow()
  })
})
