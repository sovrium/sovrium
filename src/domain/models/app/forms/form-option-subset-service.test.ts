/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { findWithheldChoice, offeredChoices } from './form-option-subset-service'

const PLANS = [
  { value: 'day-pass', label: 'Day pass' },
  { value: 'flex-desk', label: 'Flex desk' },
  { value: 'founding-member', label: 'Founding member' },
]
const upper = (label: string) => label.toUpperCase()

describe('offeredChoices', () => {
  test('serves every choice of the column when the field lists none', () => {
    expect(offeredChoices(PLANS, undefined, upper)).toBe(PLANS)
  })

  test('serves the listed choices in the order listed, renaming only those the field names', () => {
    expect(
      offeredChoices(
        PLANS,
        [{ value: 'flex-desk', label: 'Any free seat' }, { value: 'day-pass' }],
        upper
      )
    ).toEqual([
      { value: 'flex-desk', label: 'ANY FREE SEAT' },
      { value: 'day-pass', label: 'Day pass' },
    ])
  })

  test('never serves a listed value the column does not hold', () => {
    expect(offeredChoices(PLANS, [{ value: 'penthouse' }], upper)).toEqual([])
  })
})

describe('findWithheldChoice', () => {
  const fields = [
    { kind: 'table-field', column: 'email' },
    {
      kind: 'table-field',
      column: 'plan',
      options: [{ value: 'day-pass' }, { value: 'flex-desk' }],
    },
    { kind: 'table-field', column: 'extras', options: [{ value: 'locker' }, { value: 'parking' }] },
  ]

  test('accepts offered values and empty answers', () => {
    expect(
      findWithheldChoice(
        fields,
        {
          email: 'a@b.example',
          plan: 'flex-desk',
          extras: ['locker'],
        },
        []
      )
    ).toBeUndefined()
    expect(findWithheldChoice(fields, { plan: '', extras: [] }, [])).toBeUndefined()
  })

  test('names the field and the value of a withheld single value', () => {
    expect(findWithheldChoice(fields, { plan: 'founding-member' }, [])).toEqual({
      column: 'plan',
      value: 'founding-member',
    })
  })

  test('names the field when one value of a multi-choice answer is withheld', () => {
    expect(
      findWithheldChoice(fields, { plan: 'day-pass', extras: ['locker', 'staff-badge'] }, [])
    ).toEqual({ column: 'extras', value: 'staff-badge' })
  })

  test('ignores fields that list no options', () => {
    expect(findWithheldChoice(fields, { email: 'anything' }, [])).toBeUndefined()
  })
})

describe('findWithheldChoice with option conditions', () => {
  const onSaturday = { field: 'day', operator: 'eq' as const, value: 'saturday' }
  const fields = [
    { kind: 'standalone', name: 'day', inputType: 'radio' },
    {
      kind: 'standalone',
      name: 'workshop',
      inputType: 'select',
      options: [{ value: 'bread', visibleWhen: onSaturday }, { value: 'tasting' }],
    },
    {
      kind: 'table-field',
      column: 'pass',
      options: [{ value: 'day' }, { value: 'family', visibleWhen: onSaturday }],
    },
  ]

  test('refuses an option whose condition does not hold as one the field does not offer', () => {
    expect(findWithheldChoice(fields, { day: 'sunday', workshop: 'bread' }, [])).toEqual({
      column: 'workshop',
      value: 'bread',
    })
    expect(findWithheldChoice(fields, { day: 'sunday', workshop: 'sushi' }, [])?.column).toBe(
      'workshop'
    )
    expect(findWithheldChoice(fields, { day: 'sunday', pass: 'family' }, [])?.column).toBe('pass')
  })

  test('accepts an option whose condition holds, and one with no condition', () => {
    expect(findWithheldChoice(fields, { day: 'saturday', workshop: 'bread' }, [])).toBeUndefined()
    expect(findWithheldChoice(fields, { day: 'sunday', workshop: 'tasting' }, [])).toBeUndefined()
  })

  test('withholds a value a standalone choice question does not offer, conditions or not', () => {
    const plain = [
      { kind: 'standalone', name: 'size', inputType: 'select', options: [{ value: 's' }] },
    ]
    expect(findWithheldChoice(plain, { size: 'xl' }, [])).toEqual({ column: 'size', value: 'xl' })
    expect(findWithheldChoice(plain, { size: 's' }, [])).toBeUndefined()
    const several = [
      { kind: 'standalone', name: 'goodies', inputType: 'multi-select', options: [{ value: 'a' }] },
      { kind: 'standalone', name: 'ticket', inputType: 'radio', options: [{ value: 'day' }] },
    ]
    expect(findWithheldChoice(several, { goodies: ['a', 'b'] }, [])).toEqual({
      column: 'goodies',
      value: 'b',
    })
    expect(findWithheldChoice(several, { ticket: 'vip' }, [])).toEqual({
      column: 'ticket',
      value: 'vip',
    })
    const ranking = [
      { kind: 'standalone', name: 'order', inputType: 'ranking', options: [{ value: 'a' }] },
    ]
    expect(findWithheldChoice(ranking, { order: ['z'] }, [])).toBeUndefined()
  })

  test("reads a standalone multi-select's text answer as the comma list a default writes", () => {
    const goodies = [
      {
        kind: 'standalone',
        name: 'goodies',
        inputType: 'multi-select',
        options: [{ value: 'a' }, { value: 'b' }, { value: 'c, d' }],
      },
    ]
    expect(findWithheldChoice(goodies, { goodies: 'a,b' }, [])).toBeUndefined()
    expect(findWithheldChoice(goodies, { goodies: ' a , b ,' }, [])).toBeUndefined()
    expect(findWithheldChoice(goodies, { goodies: 'c, d' }, [])).toBeUndefined()
    expect(findWithheldChoice(goodies, { goodies: 'a,z' }, [])).toEqual({
      column: 'goodies',
      value: 'z',
    })
    expect(findWithheldChoice(goodies, { goodies: '' }, [])).toBeUndefined()
    expect(findWithheldChoice(goodies, { goodies: [] }, [])).toBeUndefined()
    const size = [
      { kind: 'standalone', name: 'size', inputType: 'select', options: [{ value: 's' }] },
    ]
    expect(findWithheldChoice(size, { size: 's,s' }, [])).toEqual({ column: 'size', value: 's,s' })
  })
})
