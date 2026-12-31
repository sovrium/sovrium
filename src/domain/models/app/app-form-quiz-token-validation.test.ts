/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormQuizTokens } from './app-form-quiz-token-validation'

const languages = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
  ],
  translations: {
    en: { thanks: 'Thank you.', scored: 'You scored {{$score}}.' },
    fr: { thanks: 'Merci, {{ $outcome }}.', scored: 'Vous avez {{$score}}.' },
  },
}

const message = (text: string) => ({ type: 'message' as const, message: text })
const review = { release: { when: 'review' } }

const refusalOf = (form: Record<string, unknown>) =>
  validateFormQuizTokens({ forms: [{ name: 'check', ...form }], languages })[0]

describe('validateFormQuizTokens', () => {
  test('accepts a quiz released on submit printing its score, and a plain form with none', () => {
    expect(
      refusalOf({ quiz: { release: { when: 'submit' } }, onSuccess: message('$t:scored') })
    ).toBe(undefined)
    expect(refusalOf({ onSuccess: message('Thank you.') })).toBe(undefined)
    expect(refusalOf({ quiz: review, onSuccess: message('$t:thanks'), endings: [] })).toMatch(
      /\{\{\$outcome\}\}[\s\S]*review/
    )
  })

  test.each([
    [
      { onSuccess: message('You scored {{$score}}.') },
      /Form "check"[\s\S]*\{\{\$score\}\}[\s\S]*review/,
    ],
    [{ onSuccess: message('$t:scored') }, /\{\{\$score\}\}[\s\S]*review/],
    [
      {
        endings: [
          {
            when: { field: 'name', operator: 'notEmpty' },
            onSuccess: message('Out of {{$maxScore}}.'),
          },
        ],
      },
      /\{\{\$maxScore\}\}[\s\S]*review/,
    ],
    [
      {
        endings: [
          {
            when: { and: [{ field: '$score', operator: 'gte', value: 5 }] },
            onSuccess: message('Done.'),
          },
        ],
      },
      /ending 1 tests \$score[\s\S]*review/,
    ],
    [
      {
        endings: [
          {
            when: { field: '$outcome', operator: 'eq', value: 'calm' },
            onSuccess: message('Done.'),
          },
        ],
      },
      /ending 1 tests \$outcome/,
    ],
  ])('refuses telling the score before the review', (form, refusal) => {
    expect(refusalOf({ quiz: review, ...form })).toMatch(refusal)
  })

  test('refuses a translation printing a quiz token on a form without a quiz, in any language', () => {
    expect(refusalOf({ onSuccess: message('$t:scored') })).toMatch(
      /Form "check": a success message prints \{\{\$score\}\} through "\$t:scored"/
    )
    expect(refusalOf({ onSuccess: message('$t:thanks') })).toMatch(/\{\{\$outcome\}\}/)
  })

  describe('beside the edit link', () => {
    const editable = { quiz: {}, editAfterSubmit: { window: '24h' } }
    const refused =
      /^Form "check" offers `editAfterSubmit`, so its success and ending messages cannot print `\{\{\$score\}\}`, `\{\{\$maxScore\}\}` or `\{\{\$outcome\}\}`, and its endings cannot test `\$score` or `\$outcome`\. Remove them, or remove `editAfterSubmit`\.$/

    test.each([
      { onSuccess: message('You scored {{$score}}.') },
      { onSuccess: message('$t:thanks') },
      {
        endings: [
          {
            when: { field: 'name', operator: 'notEmpty' },
            onSuccess: message('Out of {{$maxScore}}.'),
          },
        ],
      },
      {
        endings: [
          {
            when: { or: [{ field: '$outcome', operator: 'eq', value: 'calm' }] },
            onSuccess: message('Done.'),
          },
        ],
      },
    ])('refuses a message or an ending that tells the grade', (form) => {
      expect(refusalOf({ ...editable, ...form })).toMatch(refused)
    })

    test('accepts the edit link with no grade told, and a grade told without the edit link', () => {
      expect(refusalOf({ ...editable, onSuccess: message('Thank you.') })).toBe(undefined)
      expect(refusalOf({ quiz: {}, onSuccess: message('You scored {{$score}}.') })).toBe(undefined)
    })
  })
})
