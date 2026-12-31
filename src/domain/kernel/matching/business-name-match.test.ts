/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isSameBusinessName,
  nearestBusinessNames,
  normalizeBusinessName,
  pluralOf,
  singularOf,
  storedNameOf,
} from './business-name-match'

describe('normalizeBusinessName', () => {
  test('drops case, accents and separators', () => {
    expect(normalizeBusinessName('  Due_Date ')).toBe('due date')
    expect(normalizeBusinessName('Créé-le')).toBe('cree le')
  })
})

describe('singularOf and pluralOf', () => {
  test.each([
    ['Invoices', 'Invoice'],
    ['Enquiries', 'Enquiry'],
    ['Addresses', 'Address'],
    ['Statuses', 'Status'],
    ['Boxes', 'Box'],
    ['Cases', 'Case'],
    ['Status', 'Status'],
    ['Due dates', 'Due date'],
    ['Series', 'Series'],
    ['Species', 'Species'],
    ['Latest news', 'Latest news'],
  ])('%s → %s', (plural, singular) => {
    expect(singularOf(plural)).toBe(singular)
  })

  test.each([
    ['Client', 'Clients'],
    ['Enquiry', 'Enquiries'],
    ['Status', 'Statuses'],
    ['Clients', 'Clients'],
    ['Day', 'Days'],
    ['Series', 'Series'],
    ['news', 'news'],
  ])('%s → %s', (singular, plural) => {
    expect(pluralOf(singular)).toBe(plural)
  })
})

describe('isSameBusinessName', () => {
  test('matches across case, number and separators', () => {
    expect(isSameBusinessName('invoice', 'Invoices')).toBe(true)
    expect(isSameBusinessName('due date', 'due_date')).toBe(true)
    expect(isSameBusinessName('Client', 'clients')).toBe(true)
  })

  test('matches the singular of a French word that only drops its s', () => {
    expect(isSameBusinessName('tâche', 'Tâches')).toBe(true)
    expect(isSameBusinessName('Adresses', 'Adresse')).toBe(true)
    expect(isSameBusinessName('entreprise', 'Entreprises')).toBe(true)
  })

  test('keeps different names apart', () => {
    expect(isSameBusinessName('invoice', 'clients')).toBe(false)
    expect(isSameBusinessName('new', 'News')).toBe(false)
  })
})

describe('storedNameOf', () => {
  test('lower case with underscores', () => {
    expect(storedNameOf('Due date')).toBe('due_date')
    expect(storedNameOf('Inès Moreau')).toBe('ines_moreau')
  })

  test('refuses a name that does not start with a letter', () => {
    expect(storedNameOf('2026')).toBeUndefined()
    expect(storedNameOf('!!!')).toBeUndefined()
  })
})

describe('nearestBusinessNames', () => {
  const known = ['Clients', 'Invoices', 'Payments']

  test('offers the name most likely meant first', () => {
    expect(nearestBusinessNames('Invoces', known)[0]).toBe('Invoices')
    expect(nearestBusinessNames('invocies', known)[0]).toBe('Invoices')
    expect(nearestBusinessNames('Invoics', known)).toContain('Invoices')
  })

  test('offers nothing for a name unlike any', () => {
    expect(nearestBusinessNames('Suppliers', known)).toEqual([])
  })

  test('offers each name once and at most the limit', () => {
    expect(nearestBusinessNames('a', ['b', 'b', 'c', 'd'], 2)).toEqual(['b', 'c'])
  })
})
