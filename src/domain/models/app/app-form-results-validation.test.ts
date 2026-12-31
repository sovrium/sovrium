/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormResults } from './app-form-results-validation'
import type { App } from '@/domain/models/app'

const app = (questions: readonly { name: string; latest?: number }[], audience: unknown = 'all') =>
  ({
    tables: [
      {
        name: 'feedback',
        fields: [
          { name: 'email', type: 'email' },
          { name: 'note', type: 'single-line-text', writeOnly: true },
          { name: 'mood', type: 'single-line-text' },
        ],
        permissions: { read: 'all', fields: [{ field: 'mood', read: 'all' }] },
      },
    ],
    forms: [
      {
        name: 'workshop',
        submitTo: { table: 'feedback' },
        fields: [
          { kind: 'table-field', column: 'email' },
          { kind: 'table-field', column: 'note' },
          { kind: 'table-field', column: 'mood' },
          {
            kind: 'standalone',
            name: 'session',
            inputType: 'radio',
            options: [{ value: 'pottery' }],
          },
          { kind: 'standalone', name: 'comments', inputType: 'long-text' },
        ],
        results: { audience, questions },
      },
    ],
  }) as unknown as App

/** The feedback table with its `mood` column masked. */
const masked = (audience: unknown) =>
  validateFormResults({
    ...app([{ name: 'mood' }], audience),
    tables: [
      {
        name: 'feedback',
        fields: [{ name: 'mood', type: 'single-line-text' }],
        permissions: { read: 'all', fields: [{ field: 'mood', read: 'all' }] },
        dataProtection: [{ detect: 'iban', fields: ['mood'], action: 'mask' }],
      },
    ],
  } as unknown as App)

/** The feedback table read row by row, the rule exempting `exemptRoles`. */
const rowRuled = (
  questions: readonly { name: string; latest?: number }[],
  audience: unknown,
  exemptRoles?: readonly string[]
) =>
  validateFormResults({
    ...app(questions, audience),
    tables: [
      {
        name: 'feedback',
        fields: [{ name: 'mood', type: 'single-line-text' }],
        permissions: { read: 'all', fields: [{ field: 'mood', read: 'all' }] },
        rowLevelPermissions: {
          read: {
            when: { field: 'mood', operator: 'eq', value: 'calm' },
            ...(exemptRoles === undefined ? {} : { exemptRoles }),
          },
        },
      },
    ],
  } as unknown as App)

describe('validateFormResults', () => {
  test('accepts choice and text questions, latest on text, and a column everyone may read', () => {
    expect(
      validateFormResults(
        app([{ name: 'session' }, { name: 'comments', latest: 3 }, { name: 'mood' }])
      )
    ).toEqual([])
  })

  test('refuses an unknown, an email, a write-only, an unreadable column and latest on a choice', () => {
    const refusals = (name: string, latest?: number) =>
      validateFormResults(app([{ name, ...(latest === undefined ? {} : { latest }) }]))
    expect(refusals('teacher')[0]).toContain('"teacher"')
    expect(refusals('email')[0]).toContain('"email"')
    expect(refusals('note')[0]).toContain('write-only')
    expect(refusals('session', 2)[0]).toContain('latest')
    expect(
      validateFormResults({
        ...app([{ name: 'mood' }]),
        tables: [
          {
            name: 'feedback',
            fields: [{ name: 'mood', type: 'single-line-text' }],
            permissions: { read: ['admin'] },
          },
        ],
      } as unknown as App)[0]
    ).toContain('"mood"')
  })

  test('refuses a column masked for anyone the audience admits, and keeps an unmasked one', () => {
    expect(masked('all')[0]).toContain('mask')
    expect(masked(['member'])[0]).toContain('mask')
    expect(masked(['admin'])).toEqual([])
  })

  test('judges a standalone answer submitTo.mapping writes into a column by that column', () => {
    /** The workshop form, its `comments` answer written into `column` of a table holding it. */
    const mapped = (column: { name: string; writeOnly?: boolean }, dataProtection?: unknown) =>
      validateFormResults({
        ...app([{ name: 'comments' }]),
        tables: [
          {
            name: 'feedback',
            fields: [{ type: 'long-text', ...column }],
            permissions: { read: 'all', fields: [{ field: column.name, read: 'all' }] },
            ...(dataProtection === undefined ? {} : { dataProtection }),
          },
        ],
        forms: [
          {
            ...app([{ name: 'comments' }]).forms![0]!,
            submitTo: { table: 'feedback', mapping: { comments: column.name } },
          },
        ],
      } as unknown as App)
    const maskedRefusal = mapped({ name: 'remarks' }, [
      { detect: 'iban', fields: ['remarks'], action: 'mask' },
    ])[0]
    expect(maskedRefusal).toContain('mask')
    expect(maskedRefusal).toContain('"remarks"')
    expect(mapped({ name: 'remarks', writeOnly: true })[0]).toContain('write-only')
    expect(mapped({ name: 'remarks' })).toEqual([])
    // Unmapped, the answer stays in the submission ledger: no column judges it, even a namesake.
    expect(
      validateFormResults({
        ...app([{ name: 'comments' }]),
        tables: [
          {
            name: 'feedback',
            fields: [{ name: 'comments', type: 'long-text', writeOnly: true }],
            permissions: { read: 'all' },
          },
        ],
      } as unknown as App)
    ).toEqual([])
  })

  test('on a table read row by row, refuses latest and any audience not reading every row', () => {
    expect(rowRuled([{ name: 'mood' }], 'all')[0]).toContain('row by row')
    expect(rowRuled([{ name: 'session' }], ['member'])[0]).toContain('row by row')
    expect(rowRuled([{ name: 'comments', latest: 2 }], ['admin'])[0]).toContain('latest')
    expect(rowRuled([{ name: 'mood' }, { name: 'session' }], ['admin'])).toEqual([])
    expect(rowRuled([{ name: 'session' }], ['member'], ['member'])).toEqual([])
  })
})
