/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  entityCalled,
  fieldCalled,
  isOwnName,
  kindOfType,
  kindWordOf,
  readAppParts,
  resolveEntity,
  resolveField,
  resolvePage,
  saysPage,
  screensNamed,
  singularDisplayOf,
  typeOfKind,
} from './edit-operation-app-parts-service'
import { humanize } from './edit-operation-app-words-service'

const PARTS = readAppParts({
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' },
        { id: 2, name: 'due_date', label: 'Due date', type: 'date' },
      ],
    },
    { id: 2, name: 'clients', label: 'Customer', labelPlural: 'Customers', fields: [] },
  ],
  pages: [
    {
      name: 'invoices',
      path: '/invoices',
      components: [{ type: 'table', dataSource: { table: 'invoices' } }],
    },
  ],
})

describe('readAppParts', () => {
  test('name each kind of thing as the app shows it', () => {
    expect(PARTS.entities.map((entity) => entity.display)).toEqual(['Invoices', 'Customers'])
    expect(PARTS.entities[0]?.fields.map((field) => field.display)).toEqual([
      'Reference',
      'Due date',
    ])
  })

  test('read a name written as a translation key as its word, the key kept beside it', () => {
    const { entities, forms } = readAppParts({
      languages: {
        default: 'en',
        translations: {
          en: { one: 'Client', many: 'Clients', phone: 'Phone' },
          fr: { one: 'Entreprise', many: 'Entreprises', phone: 'Téléphone' },
        },
      },
      tables: [
        {
          name: 'companies',
          label: '$t:one',
          labelPlural: '$t:many',
          fields: [
            { name: 'phone', label: '$t:phone' },
            { name: 'due_date', label: '$t:nobody.wrote.it' },
          ],
        },
      ],
      forms: [{ name: 'new-client', title: '$t:one' }],
    })
    expect(entities[0]).toMatchObject({
      display: 'Clients',
      label: 'Client',
      written: { one: '$t:one', many: '$t:many' },
    })
    expect(entities[0]?.fields.map(({ display, written }) => [display, written])).toEqual([
      ['Phone', '$t:phone'],
      ['Due date', '$t:nobody.wrote.it'],
    ])
    expect(forms[0]?.display).toBe('Client')
  })

  test('read a broken or empty document as an app with nothing in it', () => {
    expect(readAppParts(undefined).entities).toEqual([])
    expect(readAppParts({ tables: 'nope' }).entities).toEqual([])
  })
})

describe('resolveEntity and resolveField', () => {
  test('find an entity by its stored name, its label or its singular', () => {
    expect(resolveEntity(PARTS, 'invoice')).toMatchObject({ entity: { name: 'invoices' } })
    expect(resolveEntity(PARTS, 'Customer')).toMatchObject({ entity: { name: 'clients' } })
  })

  test('offer the nearest names when nothing matches', () => {
    expect(resolveEntity(PARTS, 'Invoces')).toEqual({ suggestions: ['Invoices'] })
  })

  test('find a field by label or stored name', () => {
    const invoices = PARTS.entities[0]
    expect(invoices && resolveField(invoices, 'due date')?.name).toBe('due_date')
    expect(invoices && resolveField(invoices, 'Amount')).toBeUndefined()
  })
})

describe('names in each language of the app', () => {
  const parts = readAppParts({
    languages: {
      default: 'en',
      translations: {
        en: { many: 'Clients', phone: 'Phone', page: 'Clients' },
        fr: { many: 'Entreprises', phone: 'Téléphone', page: 'Clients' },
      },
    },
    tables: [
      { name: 'companies', labelPlural: '$t:many', fields: [{ name: 'tel', label: '$t:phone' }] },
    ],
    pages: [
      { name: 'one', path: '/companies', meta: { title: '$t:page' } },
      { name: 'two', path: '/companies-2', meta: { title: 'Clients' } },
    ],
  })
  const [clients] = parts.entities

  test('find a kind of thing and its detail, and know the words it is not to be told apart by', () => {
    expect(entityCalled(parts, 'Entreprise')?.name).toBe('companies')
    expect(entityCalled(parts, 'the clients page')).toBeUndefined()
    const phone = clients && fieldCalled(clients, 'Téléphone')
    expect(phone?.display).toBe('Phone')
    expect(phone && isOwnName(phone, 'Téléphone')).toBe(false)
    expect(phone && isOwnName(phone, 'phone')).toBe(true)
  })

  test('find a page by an address or a shown word, and tell when a page is meant', () => {
    expect(screensNamed(parts.pages, '/companies-2').map(({ name }) => name)).toEqual(['two'])
    expect(screensNamed(parts.pages, 'Clients').map(({ name }) => name)).toEqual(['one', 'two'])
    expect(resolvePage(parts, 'companies-2')?.name).toBe('two')
    expect(saysPage(parts, 'the clients page')).toBe(true)
    expect(saysPage(parts, 'clients')).toBe(false)
  })
})

describe('words and kinds', () => {
  test('humanize a stored name and give the singular display', () => {
    expect(humanize('due_date')).toBe('Due date')
    const clients = PARTS.entities[1]
    expect(clients && singularDisplayOf(clients)).toBe('Customer')
  })

  test('map kinds to field types and back', () => {
    expect(typeOfKind('money')).toBe('currency')
    expect(kindOfType('datetime')).toBe('date-and-time')
    expect(kindOfType('integer')).toBe('number')
    expect(kindWordOf('geolocation')).toBe('another kind')
  })
})
