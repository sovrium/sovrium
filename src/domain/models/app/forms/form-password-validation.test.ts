/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormPasswords } from './form-password-validation'

const TABLES = [
  {
    name: 'members',
    fields: [
      { name: 'email', type: 'email' },
      { name: 'portal_pin', type: 'single-line-text', writeOnly: true },
      { name: 'nickname', type: 'single-line-text' },
      { name: 'notes', type: 'long-text', writeOnly: true },
    ],
  },
]

const club = (extra: Record<string, unknown> = {}) => ({
  name: 'join-the-club',
  submitTo: { table: 'members' },
  fields: [
    { kind: 'table-field', column: 'email' },
    { kind: 'standalone', name: 'portal_pin', inputType: 'password' },
  ],
  ...extra,
})

const refusalOf = (extra: Record<string, unknown>) =>
  validateFormPasswords([club(extra) as never], TABLES)

describe('validateFormPasswords', () => {
  test('accepts a password written into a write-only single-line text column', () => {
    expect(refusalOf({})).toBeUndefined()
  })

  test('refuses a password on a form writing no table', () => {
    expect(refusalOf({ submitTo: { storeSubmission: true } })).toBe(
      "Form 'join-the-club': password question 'portal_pin' needs submitTo.table; a password is kept only as a hash in a write-only column"
    )
  })

  test.each([
    ['a column that is not write-only', { mapping: { portal_pin: 'nickname' } }, 'nickname'],
    ['a long text column', { mapping: { portal_pin: 'notes' } }, 'notes'],
  ])('refuses a password written into %s', (_, submitTo, column) => {
    expect(refusalOf({ submitTo: { table: 'members', ...submitTo } })).toBe(
      `Form 'join-the-club': password question 'portal_pin' writes column '${column}', which must be a single-line text column declared writeOnly: true`
    )
  })

  test('refuses a password given a default value', () => {
    expect(
      refusalOf({
        fields: [
          {
            kind: 'standalone',
            name: 'portal_pin',
            inputType: 'password',
            defaultValue: '$query.pin',
          },
        ],
      })
    ).toBe(
      "Form 'join-the-club': password question 'portal_pin' cannot be prefilled or given a default value; a password is typed by the respondent"
    )
  })

  test('refuses a prefilled password', () => {
    expect(refusalOf({ prefill: { portal_pin: '$query.pin' } })).toBe(
      "Form 'join-the-club': password question 'portal_pin' cannot be prefilled or given a default value; a password is typed by the respondent"
    )
  })

  test.each([
    [
      'a label',
      {
        fields: [
          ...club().fields,
          { kind: 'standalone', name: 'hint', label: 'Hint for {{portal_pin}}' },
        ],
      },
    ],
    [
      'a help text',
      {
        fields: [
          ...club().fields,
          { kind: 'standalone', name: 'hint', helpText: 'You chose {{ portal_pin }}' },
        ],
      },
    ],
    [
      "a step's title",
      { steps: [{ id: 'one', title: 'Saved {{portal_pin}}', fields: ['email'] }] },
    ],
    [
      "a step's description",
      { steps: [{ id: 'one', description: '{{portal_pin}}', fields: ['email'] }] },
    ],
    ['a message', { onSuccess: { type: 'message', message: 'Your password is {{portal_pin}}.' } }],
    ['an ending', { endings: [{ onSuccess: { type: 'message', message: '{{portal_pin}}' } }] }],
  ])('refuses a password recalled in %s', (place, extra) => {
    expect(refusalOf(extra)).toBe(
      `Form 'join-the-club': password question 'portal_pin' cannot be recalled in ${place}; a password is never read back`
    )
  })

  test('refuses a password listed in a results summary', () => {
    expect(
      refusalOf({ results: { audience: ['admin'], questions: [{ name: 'portal_pin' }] } })
    ).toBe(
      "Form 'join-the-club': password question 'portal_pin' cannot be listed in a results summary; a password is never read back"
    )
  })

  test.each([
    ['the quiz', { quiz: { questions: [{ name: 'portal_pin', correct: 'x' }] } }],
    [
      'a visibleWhen condition',
      {
        fields: [
          { kind: 'standalone', name: 'portal_pin', inputType: 'password' },
          {
            kind: 'standalone',
            name: 'hint',
            visibleWhen: { field: 'portal_pin', operator: 'isNotEmpty' },
          },
        ],
      },
    ],
    [
      'a calculation',
      {
        fields: [
          { kind: 'standalone', name: 'portal_pin', inputType: 'password' },
          { kind: 'calculation', name: 'size', formula: 'LEN(portal_pin)' },
        ],
      },
    ],
  ])('refuses a password read by %s', (reader, extra) => {
    expect(refusalOf(extra)).toBe(
      `Form 'join-the-club': password question 'portal_pin' cannot be read by ${reader}; a password is never read back`
    )
  })

  test('refuses a colour question a quiz grades', () => {
    expect(
      validateFormPasswords(
        [
          {
            name: 'brand',
            submitTo: {},
            fields: [{ kind: 'standalone', name: 'accent', inputType: 'color' }],
            quiz: { questions: [{ name: 'accent' }] },
          },
        ],
        TABLES
      )
    ).toMatch(
      /Form 'brand': colour question 'accent' cannot be graded by the quiz; a quiz grades a choice, a short text or a number/
    )
  })
})

describe('validateFormPasswords: revealWriteOnly', () => {
  test('refuses a password whose column an automation reveals', () => {
    expect(
      validateFormPasswords([club() as never], TABLES, [
        { name: 'read-pins', triggers: [{ revealWriteOnly: ['members.portal_pin'] }] },
      ])
    ).toBe(
      "Form 'join-the-club': password question 'portal_pin' writes column 'portal_pin', which automation 'read-pins' names in revealWriteOnly; a password is never read back"
    )
  })
})
