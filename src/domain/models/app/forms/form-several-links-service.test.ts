/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { emptiedLinkAnswers, holdsLinkSet, takesSeveralLinks } from './form-several-links-service'

const link = (relationType: string, extra: object = {}) => ({
  name: 'programmes',
  type: 'relationship',
  relationType,
  ...extra,
})

const formWith = (field: object) => ({
  submitTo: { table: 'enrolments' },
  fields: [{ kind: 'table-field', column: 'programmes', ...field }],
})

describe('takesSeveralLinks', () => {
  test('a many-to-many link takes several, a link to one record takes one', () => {
    expect(takesSeveralLinks(link('many-to-many'))).toBe(true)
    expect(takesSeveralLinks(link('many-to-one'))).toBe(false)
    expect(takesSeveralLinks({ type: 'multi-select' })).toBe(false)
    expect(takesSeveralLinks(undefined)).toBe(false)
  })

  test('a many-to-many link told to take one takes one, though it keeps a set', () => {
    const single = link('many-to-many', { allowMultiple: false })
    expect(takesSeveralLinks(single)).toBe(false)
    expect(holdsLinkSet(single)).toBe(true)
  })
})

describe('emptiedLinkAnswers', () => {
  const tables = [{ name: 'enrolments', fields: [link('many-to-many')] }]

  test('a set the answer says nothing of is answered with none', () => {
    expect(emptiedLinkAnswers(formWith({}), tables, { student: 'Ines' })).toEqual({
      programmes: [],
    })
  })

  test('a set that was answered, or hidden by the form, is left alone', () => {
    expect(emptiedLinkAnswers(formWith({}), tables, { programmes: '3' })).toEqual({})
    expect(emptiedLinkAnswers(formWith({ hidden: true }), tables, {})).toEqual({})
  })

  test('a link to one record, or a question on no table, is left alone', () => {
    const one = [{ name: 'enrolments', fields: [link('many-to-one')] }]
    expect(emptiedLinkAnswers(formWith({}), one, {})).toEqual({})
    expect(emptiedLinkAnswers({ ...formWith({}), submitTo: {} }, tables, {})).toEqual({})
  })
})
