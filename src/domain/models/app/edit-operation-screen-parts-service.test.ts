/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { shownWordsReaderOf } from './edit-operation-app-words-service'
import { readScreens } from './edit-operation-screen-parts-service'

const APP = {
  languages: {
    default: 'en',
    translations: {
      en: { bills: 'Supplier bills', team: 'The team' },
      fr: { bills: 'Factures des fournisseurs', team: "L'équipe" },
    },
  },
  components: [
    {
      name: 'shell',
      type: 'container',
      children: [
        { type: 'sidebar', groups: [{ items: [{ label: '$t:bills', href: '/bills' }] }] },
        { type: 'text', element: 'h1', content: '$heading' },
      ],
    },
  ],
  pages: [
    { name: 'purchases', path: '/bills', meta: { title: 'Bills · Atelier Lune' }, components: [] },
    {
      name: 'people',
      path: '/people',
      components: [{ component: 'shell', vars: { heading: '$t:team' } }],
    },
    {
      name: 'one-bill',
      path: '/bills/:id',
      meta: { title: '$record.name' },
      components: [{ type: 'table', dataSource: { table: 'bills' }, columns: [{ field: 'due' }] }],
    },
  ],
  forms: [
    { name: 'enquiry', title: 'Ask us', submitTo: { table: 'enquiries' } },
    { name: 'survey', path: '/survey' },
  ],
}

const { pages, forms } = readScreens(APP, shownWordsReaderOf(APP))

describe('readScreens', () => {
  test('calls a page by its menu line, then its title, its heading, its stored name', () => {
    expect(pages.map(({ display }) => display)).toEqual(['Supplier bills', 'The team', 'One bill'])
  })

  test('keeps every word shown for a page, in each language', () => {
    expect(pages[0]?.shown.flat()).toEqual([
      'Supplier bills',
      'Supplier bills',
      'Factures des fournisseurs',
      'Bills',
      'Bills · Atelier Lune',
    ])
    expect(pages[1]?.shown.flat()).toContain("L'équipe")
  })

  test('reads what a page shows, and the address of a form that names none', () => {
    expect(pages[2]?.shows.get('bills')).toEqual(['due'])
    expect(forms.map(({ path, display }) => [path, display])).toEqual([
      ['/forms/enquiry', 'Ask us'],
      ['/survey', 'Survey'],
    ])
    expect(forms[0]?.shows.get('enquiries')).toBe('all')
  })
})
