/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  calledAs,
  calledExactly,
  holdsName,
  namesSaid,
  type NameTiers,
} from './edit-operation-said-name-service'

interface Thing {
  readonly id: string
  readonly names: NameTiers
}

const namesOf = ({ names }: Thing): NameTiers => names

const CLIENTS: Thing = { id: 'clients', names: [['Clients'], ['Entreprises'], ['companies']] }
const PRICES: Thing = { id: 'prices', names: [['Prices'], ['Tarifs'], ['prices']] }
const PRICE_LIST: Thing = { id: 'price-list', names: [['Price list'], [], ['price_list']] }

const found = (said: string, things: readonly Thing[]): readonly string[] =>
  calledAs(things, said, namesOf).map(({ id }) => id)

describe('namesSaid', () => {
  test('gives a name as said first, then without what stands beside it', () => {
    expect(namesSaid('Clients')).toEqual([{ name: 'Clients' }])
    expect(namesSaid('the bills page')).toEqual([
      { name: 'the bills page' },
      { name: 'bills page' },
      { name: 'bills', part: 'page' },
    ])
    expect(namesSaid('la page des appels').at(-1)).toEqual({ name: 'appels', part: 'page' })
    expect(namesSaid('Status field').at(-1)).toEqual({ name: 'status', part: 'detail' })
  })

  test('never reads a word for a part, or an article, alone as nothing', () => {
    expect(namesSaid('page')).toEqual([{ name: 'page' }])
    expect(namesSaid('the')).toEqual([{ name: 'the' }])
  })
})

describe('calledAs', () => {
  test('finds a thing by a word of any language, for one or for several', () => {
    expect(found('entreprise', [CLIENTS, PRICES])).toEqual(['clients'])
    expect(found('les tarifs', [CLIENTS, PRICES])).toEqual(['prices'])
    expect(found('suppliers', [CLIENTS, PRICES])).toEqual([])
  })

  test('takes a name as said before the same name without a word of it', () => {
    expect(found('price list', [PRICES, PRICE_LIST])).toEqual(['price-list'])
    expect(found('price list', [PRICES])).toEqual(['prices'])
  })

  test('takes a word the app shows before a stored name', () => {
    const stored: Thing = { id: 'stored', names: [['Firms'], [], ['clients']] }
    expect(found('Clients', [stored, CLIENTS])).toEqual(['clients'])
  })
})

describe('calledExactly', () => {
  test('never drops a word of the name', () => {
    expect(calledExactly([PRICES], 'Price list', namesOf)).toEqual([])
    expect(calledExactly([PRICES], 'tarif', namesOf)).toEqual([PRICES])
  })
})

describe('holdsName', () => {
  test('finds whole words in order, for one or for several', () => {
    expect(holdsName('Supplier bills', 'bill')).toBe(true)
    expect(holdsName('Supplier bills', 'bills supplier')).toBe(false)
    expect(holdsName('Billing', 'bill')).toBe(false)
  })
})
