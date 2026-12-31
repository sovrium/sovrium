/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  passwordMarksOf,
  passwordQuestionsOf,
  withoutPasswordAnswers,
  withPasswordsMasked,
} from './form-password-answer-service'

const form = {
  fields: [
    { kind: 'table-field' },
    { kind: 'standalone', name: 'email', inputType: 'email' },
    { kind: 'standalone', name: 'pin', inputType: 'password' },
  ],
  submitTo: { mapping: { pin: 'portal_pin' } },
}

describe('passwordQuestionsOf', () => {
  test('names each password question and the column it writes', () => {
    expect(passwordQuestionsOf(form)).toEqual([{ name: 'pin', column: 'portal_pin' }])
  })
})

describe('withPasswordsMasked', () => {
  test('puts *** in an answered password’s place, under its name or its column', () => {
    expect(
      withPasswordsMasked(form, { email: 'a@example.org', pin: 'x', portal_pin: 'y' })
    ).toEqual({ email: 'a@example.org', pin: '***', portal_pin: '***' })
  })

  test('leaves an unanswered password out', () => {
    expect(withPasswordsMasked(form, { email: 'a@example.org', pin: '' })).toEqual({
      email: 'a@example.org',
    })
  })
})

describe('withoutPasswordAnswers', () => {
  test('keeps no password, as a draft does', () => {
    expect(withoutPasswordAnswers(form, { email: 'a@example.org', pin: 'x' })).toEqual({
      email: 'a@example.org',
    })
  })
})

describe('passwordMarksOf', () => {
  test('reads the marks a stored submission holds', () => {
    expect(passwordMarksOf(form, { portal_pin: '***', email: '***' })).toEqual({
      portal_pin: '***',
    })
  })
})
