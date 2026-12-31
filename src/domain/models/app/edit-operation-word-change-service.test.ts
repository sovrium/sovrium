/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { changeWord, formsOf, inCaseOf } from './edit-operation-word-change-service'

const changing = (from: string, to: string, language?: string) => (text: string) =>
  changeWord(text, { from: formsOf(from), to: formsOf(to), language })

describe('changeWord', () => {
  const customers = changing('Clients', 'Customers')

  test.each([
    ['Clients', 'Customers'],
    ['Client', 'Customer'],
    ['Add a client', 'Add a customer'],
    ['Clients · Atelier Lune', 'Customers · Atelier Lune'],
    ['ALL CLIENTS', 'ALL CUSTOMERS'],
    ['The client’s page', 'The customer’s page'],
    ['Delete this client?', 'Delete this customer?'],
  ])('%s → %s', (text, expected) => {
    expect(customers(text)).toEqual({ text: expected, isLeft: false })
  })

  test('leaves what is no word: a value filled in, a key, an address, a part of a word', () => {
    for (const text of [
      '$record.client',
      '{{record.client}}',
      '{client}',
      '$t:client.name',
      '/client/new',
      'client@atelier.example',
      'Clientele',
      'client_reference',
      'Client-side',
    ])
      expect(customers(text)).toEqual({ text, isLeft: false })
    expect(customers('Client: {{record.client}}').text).toBe('Customer: {{record.client}}')
  })

  test('leaves a sentence of more than six words, and says so', () => {
    const six = 'Write to every client this week'
    expect(customers(six).text).toBe('Write to every customer this week')
    const seven = 'Write to every client later this week'
    expect(customers(seven)).toEqual({ text: seven, isLeft: true })
    expect(customers('These are the people we work with now').isLeft).toBe(false)
  })

  test('keeps the article right', () => {
    expect(changing('Invoices', 'Bills')('Add an invoice').text).toBe('Add a bill')
    expect(changing('Bills', 'Invoices')('A bill').text).toBe('An invoice')
    expect(changing('Bills', 'Units')('Add a bill').text).toBe('Add a unit')
    expect(changing('Deals', 'Hours')('Add a deal').text).toBe('Add an hour')
  })

  test('elides in French, and leaves a text whose gender would have to be known', () => {
    const contacts = changing('Entreprises', 'Clients', 'fr')
    expect(contacts('Liste d’entreprises').text).toBe('Liste de clients')
    expect(contacts('L’entreprise')).toEqual({ text: 'L’entreprise', isLeft: true })
    expect(changing('Clients', 'Entreprises', 'fr')('Voir le client').text).toBe(
      'Voir l’entreprise'
    )
  })

  test('reads a small word in the language of the text', () => {
    expect(changing('Factures', 'Avoirs', 'fr')('Il a factures').text).toBe('Il a avoirs')
  })

  test('says a word that is the same for one and for several', () => {
    expect(changing('Campaigns', 'Series')('Add a campaign').text).toBe('Add a series')
    const campaigns = changing('Series', 'Campaigns')
    expect(campaigns('Series').text).toBe('Campaigns')
    expect(campaigns('New series').text).toBe('New campaign')
  })
})

describe('inCaseOf', () => {
  test('writes a word as another is written, keeping initials', () => {
    expect(inCaseOf('customer', 'Client')).toBe('Customer')
    expect(inCaseOf('Key Accounts', 'clients')).toBe('key accounts')
    expect(inCaseOf('VIP guest', 'client')).toBe('VIP guest')
  })
})

describe('formsOf', () => {
  test('gives one and several, a known form kept', () => {
    expect(formsOf('Customer')).toEqual({ one: 'Customer', many: 'Customers' })
    expect(formsOf('People', { one: 'Person', many: 'People' })).toEqual({
      one: 'Person',
      many: 'People',
    })
  })
})
