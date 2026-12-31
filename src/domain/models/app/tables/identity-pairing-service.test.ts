/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { entryNumbers, pairDetails, pairKinds } from './identity-pairing-service'

interface Detail {
  readonly id?: number
  readonly name: string
}

const numbered = (...names: readonly string[]): readonly Detail[] =>
  names.map((name, index) => ({ id: index + 1, name }))
const unnumbered = (...names: readonly string[]): readonly Detail[] =>
  names.map((name) => ({ name }))

/** Each detail of `before`, and the name it has in `after`; `undefined` when it goes. */
const pairs = (before: readonly Detail[], after: readonly Detail[]) => {
  const paired = pairDetails(before, after)
  return Object.fromEntries(before.map((detail) => [detail.name, paired.get(detail)?.name]))
}

describe('entryNumbers', () => {
  test('gives what the decode gives: the highest written, plus one, in list order', () => {
    expect(entryNumbers([{ name: 'a' }, { id: 7, name: 'b' }, { name: 'c' }])).toEqual([8, 7, 9])
    expect(entryNumbers(unnumbered('a', 'b'))).toEqual([1, 2])
  })
})

describe('pairDetails', () => {
  test('one detail out and the others numbered again: that one goes, the others stay', () => {
    expect(
      pairs(numbered('company', 'city', 'phone', 'note'), numbered('company', 'phone', 'note'))
    ).toEqual({ company: 'company', city: undefined, phone: 'phone', note: 'note' })
  })

  test('one given another number while another takes its old one: each stays itself', () => {
    const before = numbered('company', 'phone', 'note')
    const after = [
      { id: 1, name: 'company' },
      { id: 3, name: 'phone' },
      { id: 9, name: 'note' },
    ]
    expect(pairs(before, after)).toEqual({ company: 'company', phone: 'phone', note: 'note' })
  })

  test('numbers written for the first time change nothing', () => {
    const names = ['company', 'city', 'note'] as const
    expect(pairs(unnumbered(...names), numbered(...names))).toEqual({
      company: 'company',
      city: 'city',
      note: 'note',
    })
    expect(pairs(unnumbered(...names), numbered('company', 'note'))).toEqual({
      company: 'company',
      city: undefined,
      note: 'note',
    })
  })

  test('another name on the same written number is the same detail', () => {
    expect(pairs(numbered('company', 'note'), numbered('company', 'remark'))).toEqual({
      company: 'company',
      note: 'remark',
    })
  })

  test('another name with no number written is the same detail, by the number the app gives', () => {
    expect(pairs(unnumbered('company', 'note'), unnumbered('company', 'remark'))).toEqual({
      company: 'company',
      note: 'remark',
    })
  })

  test('written and unwritten numbers together: read as the app numbers them, never by place', () => {
    const before = [{ name: 'company' }, { id: 7, name: 'city' }, { name: 'note' }]
    // The app gives company 8 and note 9.
    expect(
      pairs(before, [
        { id: 7, name: 'city' },
        { id: 9, name: 'remark' },
      ])
    ).toEqual({
      company: undefined,
      city: 'city',
      note: 'remark',
    })
    expect(
      pairs(before, [
        { id: 7, name: 'city' },
        { id: 3, name: 'remark' },
      ])
    ).toEqual({
      company: undefined,
      city: 'city',
      note: undefined,
    })
  })

  test('two details exchanging names stay under their names', () => {
    expect(
      pairs(numbered('phone', 'mobile'), [
        { id: 1, name: 'mobile' },
        { id: 2, name: 'phone' },
      ])
    ).toEqual({ phone: 'phone', mobile: 'mobile' })
  })

  test('a detail that goes is not the new one added with a number of its own', () => {
    expect(
      pairs(numbered('company', 'note'), [
        { id: 1, name: 'company' },
        { id: 1_500_000_000, name: 'delivery' },
      ])
    ).toEqual({ company: 'company', note: undefined })
  })

  test('entries with no name are paired by number alone', () => {
    const before = [{ id: 1 }, { id: 2 }]
    const after = [{ id: 2 }]
    const paired = pairDetails(before, after)
    expect(before.map((detail) => paired.get(detail))).toEqual([undefined, after[0]])
  })

  test('a detail that holds values does not go on as a worked-out one', () => {
    const note = { id: 3, name: 'note', type: 'single-line-text' }
    const kept = { id: 1, name: 'company', type: 'single-line-text' }
    const goesFor = (now: Readonly<Record<string, unknown>>) =>
      pairDetails([kept, note], [kept, now]).get(note) === undefined
    for (const type of ['formula', 'lookup', 'rollup', 'count', 'button']) {
      expect(goesFor({ id: 3, name: 'note', type })).toBe(true)
      expect(goesFor({ id: 9, name: 'note', type })).toBe(true)
      expect(goesFor({ id: 3, name: 'summary', type })).toBe(true)
    }
    expect(goesFor({ id: 3, name: 'note', type: 'long-text' })).toBe(false)
    const link = { id: 3, name: 'note', type: 'relationship' }
    expect(goesFor({ ...link, relationType: 'many-to-one' })).toBe(false)
    expect(goesFor({ ...link, relationType: 'one-to-many' })).toBe(true)
    expect(goesFor({ ...link, relationType: 'many-to-many' })).toBe(true)
  })

  test('a worked-out detail goes on as another worked-out one, never as one that holds values', () => {
    const before = { id: 3, name: 'total', type: 'formula' }
    const count = { id: 3, name: 'total', type: 'count' }
    expect(pairDetails([before], [count]).get(before)).toBe(count)
    expect(pairDetails([before], [{ ...count, name: 'visits' }]).size).toBe(1)
    for (const written of [
      { id: 3, name: 'total', type: 'integer' },
      { id: 9, name: 'total', type: 'integer' },
      { id: 3, name: 'amount', type: 'integer' },
    ]) {
      expect(pairDetails([before], [written]).size).toBe(0)
    }
  })
})

/** Each kind of thing of `before`, and the name it has in `after`. */
const kinds = (before: readonly Detail[], after: readonly Detail[]) => {
  const paired = pairKinds(before, after)
  return Object.fromEntries(before.map((kind) => [kind.name, paired.get(kind)?.name]))
}

describe('pairKinds', () => {
  test('one of the same name stays itself, whatever the numbers written', () => {
    expect(
      kinds(numbered('clients', 'articles'), [
        { id: 2, name: 'clients' },
        { id: 1, name: 'articles' },
      ])
    ).toEqual({ clients: 'clients', articles: 'articles' })
    expect(
      kinds(numbered('clients', 'articles'), [
        { id: 1, name: 'visits' },
        { id: 2, name: 'clients' },
        { id: 3, name: 'articles' },
      ])
    ).toEqual({ clients: 'clients', articles: 'articles' })
  })

  test('another name on a written number is the same one, when both names agree', () => {
    expect(kinds(numbered('clients'), numbered('customers'))).toEqual({ clients: 'customers' })
    expect(kinds(unnumbered('clients'), numbered('customers'))).toEqual({ clients: 'customers' })
  })

  test('another name with no number written is another one', () => {
    expect(kinds(numbered('clients'), unnumbered('customers'))).toEqual({ clients: undefined })
  })

  test('the numbers written are told apart from those the decode gave', () => {
    const before = numbered('clients')
    const after = numbered('customers')
    expect(pairKinds(before, after, () => undefined).size).toBe(0)
    expect(pairKinds(before, after, ({ id }) => id).size).toBe(1)
  })
})
