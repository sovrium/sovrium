/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { narrowedFormulaGrantNotices, withheldFormulaNotices } from './formula-grant-notice-service'
import type { App } from '@/domain/models/app'

type Variant = 'narrowed' | 'no-grant' | 'open-input' | 'through-formula' | 'members-input'

/**
 * Workshops whose `availability` formula carries its own grant and counts
 * registrations; `variant` narrows, drops or opens the pieces the notice reads.
 */
const workshopsApp = (variant: Variant): App =>
  ({
    name: 'workshop-desk',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'workshops',
        fields: [
          { id: 1, name: 'capacity', type: 'integer' },
          {
            id: 2,
            name: 'registrations',
            type: 'relationship',
            relatedTable: 'registrations',
            relationType: 'one-to-many',
            foreignKey: 'workshop',
          },
          {
            id: 3,
            name: 'registrations_count',
            type: 'count',
            relationshipField: 'registrations',
          },
          { id: 4, name: 'seats_left', type: 'formula', formula: 'capacity - registrations_count' },
          {
            id: 5,
            name: 'availability',
            type: 'formula',
            formula:
              variant === 'through-formula'
                ? "CASE WHEN seats_left <= 0 THEN 'full' ELSE 'open' END"
                : "CASE WHEN registrations_count >= capacity THEN 'full' ELSE 'open' END",
          },
        ],
        permissions: {
          read: 'all',
          ...(variant === 'no-grant' ? {} : { fields: [{ field: 'availability', read: 'all' }] }),
        },
      },
      {
        id: 2,
        name: 'registrations',
        fields: [
          {
            id: 1,
            name: 'workshop',
            type: 'relationship',
            relatedTable: 'workshops',
            relationType: 'many-to-one',
          },
        ],
        permissions: {
          read: {
            'open-input': 'all',
            'members-input': ['admin', 'member'],
          }[variant as string] ?? ['admin'],
        },
      },
    ],
  }) as App

describe('narrowedFormulaGrantNotices', () => {
  test('names the formula, its input and table, and every reader left out — never admin', () => {
    expect(narrowedFormulaGrantNotices(workshopsApp('narrowed'))).toEqual([
      'Formula "availability" on table "workshops" has a read grant of its own, but it reads "registrations_count", built from table "registrations", which visitors and roles "member", "viewer" may not read: it is left out for them.',
    ])
  })

  test('finds the input through another formula', () => {
    const [notice] = narrowedFormulaGrantNotices(workshopsApp('through-formula'))
    expect(notice).toContain('"registrations_count", built from table "registrations"')
  })

  test('names only the readers the input refuses', () => {
    const [notice] = narrowedFormulaGrantNotices(workshopsApp('members-input'))
    expect(notice).toContain('which visitors and role "viewer" may not read')
  })

  test('is silent without an explicit grant, or when every reader may read the input', () => {
    expect(narrowedFormulaGrantNotices(workshopsApp('no-grant'))).toEqual([])
    expect(narrowedFormulaGrantNotices(workshopsApp('open-input'))).toEqual([])
  })

  test('is silent for an app without auth', () => {
    const { auth: _auth, ...withoutAuth } = workshopsApp('narrowed')
    expect(narrowedFormulaGrantNotices(withoutAuth as App)).toEqual([])
  })
})

/** Payroll: a salary only admins read, an annual total open to all, and one over it. */
const payrollApp = (annualRead: unknown): App =>
  ({
    name: 'payroll-desk',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'employees',
        fields: [
          { id: 1, name: 'full_name', type: 'single-line-text' },
          { id: 2, name: 'salary', type: 'decimal' },
          { id: 3, name: 'annual_salary', type: 'formula', formula: 'salary * 12' },
          { id: 4, name: 'name_length', type: 'formula', formula: 'LENGTH(full_name)' },
        ],
        permissions: {
          read: 'all',
          fields: [
            { field: 'salary', read: ['admin'] },
            { field: 'annual_salary', read: annualRead },
            { field: 'name_length', read: 'all' },
          ],
        },
      },
    ],
  }) as unknown as App

describe('narrowedFormulaGrantNotices over plain fields', () => {
  test('names the formula, the plain field it reads and every reader its grant admits', () => {
    expect(narrowedFormulaGrantNotices(payrollApp('all'))).toEqual([
      'Formula "annual_salary" on table "employees" has a read grant of its own, but it reads "salary" which visitors and roles "member", "viewer" may not read: it is left out for them.',
    ])
  })

  test('names only the readers its own grant admits', () => {
    const [notice] = narrowedFormulaGrantNotices(payrollApp(['admin', 'member']))
    expect(notice).toContain('which role "member" may not read')
  })

  test('is silent when its own grant admits no reader the input refuses', () => {
    expect(narrowedFormulaGrantNotices(payrollApp(['admin']))).toEqual([])
  })
})

/** A payroll whose annual total has no field rule of its own, from a salary only admins read. */
const unruledPayrollApp = (extra: object = {}): App =>
  ({
    name: 'payroll-desk',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'employees',
        fields: [
          { id: 1, name: 'full_name', type: 'single-line-text' },
          { id: 2, name: 'salary', type: 'decimal' },
          { id: 3, name: 'annual_salary', type: 'formula', formula: '"salary" * 12' },
          { id: 4, name: 'label', type: 'formula', formula: "UPPER(full_name) || ' salary'" },
        ],
        permissions: { read: 'all', fields: [{ field: 'salary', read: ['admin'] }], ...extra },
      },
    ],
  }) as unknown as App

describe('withheldFormulaNotices', () => {
  test('names a formula without a rule of its own, who loses it and the field that withholds it', () => {
    const notices = withheldFormulaNotices(unruledPayrollApp())
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatch(
      /^Formula field 'annual_salary' of table 'employees' is left out for visitors and roles .*"member".*, who may not read 'salary', which it reads\.$/
    )
  })

  test('leaves a formula with a rule of its own to the grant notice', () => {
    const granted = unruledPayrollApp({
      fields: [
        { field: 'salary', read: ['admin'] },
        { field: 'annual_salary', read: 'all' },
      ],
    })
    expect(withheldFormulaNotices(granted)).toEqual([])
    expect(narrowedFormulaGrantNotices(granted)).toHaveLength(1)
  })

  test('names a formula withheld through a count, a rollup or a lookup it reads', () => {
    expect(withheldFormulaNotices(workshopsApp('no-grant'))).toEqual([
      `Formula field 'seats_left' of table 'workshops' is left out for visitors and role "member", who may not read 'registrations_count', which it reads.`,
      `Formula field 'availability' of table 'workshops' is left out for visitors and role "member", who may not read 'registrations_count', which it reads.`,
    ])
  })

  test('names the first field of the table that withholds it, plain or related', () => {
    const app = workshopsApp('no-grant') as unknown as {
      readonly tables: readonly { readonly fields: readonly Record<string, unknown>[] }[]
    }
    const [workshops, registrations] = app.tables
    const capacityFirst = {
      ...app,
      tables: [
        {
          ...workshops,
          permissions: { read: 'all', fields: [{ field: 'capacity', read: ['admin'] }] },
        },
        registrations,
      ],
    } as unknown as App
    expect(withheldFormulaNotices(capacityFirst).at(-1)).toBe(
      `Formula field 'availability' of table 'workshops' is left out for visitors and roles "member", "viewer", who may not read 'capacity', which it reads.`
    )
  })

  test('says nothing when every reader may read what it is built from', () => {
    const open = workshopsApp('open-input') as unknown as {
      readonly tables: readonly { readonly permissions: Record<string, unknown> }[]
    }
    const [workshops, registrations] = open.tables
    const noGrant = {
      ...open,
      tables: [{ ...workshops, permissions: { read: 'all' } }, registrations],
    } as unknown as App
    expect(withheldFormulaNotices(noGrant)).toEqual([])
  })

  test('says nothing for an app without auth', () => {
    const { auth: _auth, ...open } = unruledPayrollApp() as unknown as Record<string, unknown>
    expect(withheldFormulaNotices(open as unknown as App)).toEqual([])
  })
})
