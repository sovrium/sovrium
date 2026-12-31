/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  appTablesOf,
  isComputedAppField,
  isStoredLink,
  labelReaderOf,
  linkedTableOf,
  linksToSeveral,
} from './match-app-service'

const app = {
  languages: {
    default: 'fr',
    translations: { en: { people: 'People' }, fr: { people: 'Personnes' } },
  },
  tables: [
    {
      name: 'contacts',
      label: '$t:people',
      fields: [
        { name: 'name', label: 'Name', type: 'single-line-text' },
        {
          name: 'role',
          type: 'single-select',
          options: ['Owner', { value: 'buyer', label: 'Buyer' }],
        },
        { name: 'company', type: 'relationship', relatedTable: 'companies' },
        { name: 'tags', type: 'relationship', relatedTable: 't', relationType: 'many-to-many' },
        { name: 'deals', type: 'relationship', relatedTable: 'd', relationType: 'one-to-many' },
        { name: 'total', type: 'rollup' },
      ],
    },
    { name: 'outside', source: { kind: 'view' }, fields: [] },
  ],
}

const words = {
  contacts: {
    names: ['client'],
    fields: { name: ['nom', 'first name + last name'] },
    choices: { role: { Owner: ['patron'] } },
  },
}

describe('appTablesOf', () => {
  const tables = appTablesOf(app, words)
  const [contacts] = tables
  const field = (name: string) => contacts!.fields.find((one) => one.name === name)!

  test('leaves out a table whose rows live elsewhere', () => {
    expect(tables.map((one) => one.name)).toEqual(['contacts'])
  })

  test('keeps the names of its own, in every language, apart from the listed words', () => {
    expect([...contacts!.own].toSorted()).toEqual(['contacts', 'people', 'personnes'])
    expect([...contacts!.words]).toEqual(['client'])
    expect(contacts!.label).toContain('Personne')
  })

  test('reads a word made of several parts as parts', () => {
    expect([...field('name').words]).toEqual(['nom'])
    expect(field('name').joins).toEqual([['firstname', 'lastname']])
  })

  test('reads the choices by value and label, and the words of each', () => {
    expect(field('role').choices.map((one) => [one.value, [...one.own]])).toEqual([
      ['Owner', ['owner']],
      ['buyer', ['buyer']],
    ])
    expect(field('role').choiceWords.get('patron')).toBe('Owner')
  })

  test('tells a stored link from its far side and from a computed field', () => {
    expect(isStoredLink(field('company'))).toBe(true)
    expect(linkedTableOf(field('company'))).toBe('companies')
    expect(linksToSeveral(field('tags'))).toBe(true)
    expect(isStoredLink(field('deals'))).toBe(false)
    expect(isComputedAppField(field('deals'))).toBe(true)
    expect(isComputedAppField(field('total'))).toBe(true)
    expect(isComputedAppField(field('name'))).toBe(false)
  })
})

describe('labelReaderOf', () => {
  test('shows the first language, and a key no catalog has as it is', () => {
    const labels = labelReaderOf(app)
    expect(labels.shown('$t:people')).toBe('Personnes')
    expect(labels.shown('$t:missing')).toBe('$t:missing')
    expect(labels.all('Plain')).toEqual(['Plain'])
  })
})
