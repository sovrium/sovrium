/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { linkKey, pairLinks } from './link-pairing-service'
import { appTablesOf } from './match-app-service'
import { placeLinks } from './match-links-service'
import { placeTables } from './match-tables-service'
import type { CanonicalBase, CanonicalField } from './canonical-base'

const link = (name: string, to: string, inverse?: string): CanonicalField => ({
  sourceId: name,
  name,
  sourceType: 'multipleRecordLinks',
  options: {
    linkedTableId: to,
    ...(inverse === undefined ? {} : { inverseLinkFieldId: inverse }),
  },
})

const stored = (name: string, relatedTable: string) => ({
  name,
  type: 'relationship',
  relatedTable,
  relationType: 'many-to-one',
})

/** Each link of a base of companies and contacts, and where it goes. */
const placed = (input: {
  readonly companies?: readonly CanonicalField[]
  readonly contacts?: readonly CanonicalField[]
  readonly own?: Readonly<Record<string, readonly unknown[]>>
  readonly words?: Readonly<Record<string, readonly string[]>>
}) => {
  const { companies = [], contacts = [], own = {}, words = {} } = input
  const base: CanonicalBase = {
    tool: 'airtable',
    sourceId: 'b',
    name: 'b',
    users: [],
    neverImportable: [],
    tables: [
      { sourceId: 'Companies', name: 'Companies', fields: companies, views: [], records: [] },
      { sourceId: 'Contacts', name: 'Contacts', fields: contacts, views: [], records: [] },
    ],
  }
  const app = appTablesOf(
    {
      tables: [
        { name: 'companies', fields: own['companies'] ?? [] },
        { name: 'contacts', fields: own['contacts'] ?? [] },
      ],
    },
    { companies: { fields: words }, contacts: { fields: words } }
  )
  const places = placeTables({
    base,
    app,
    decisions: [],
    from: 'crm',
    worded: new Set(),
    taken: new Set(),
    into: EMPTY_APP,
  })
  const links = placeLinks(
    places,
    pairLinks(base, () => true)
  )
  return (table: string, field: string) => {
    const place = links.get(linkKey(table, field))
    if (place?.kind === 'link') return `link ${place.target.name}`
    return place?.kind === 'own'
      ? ['own', ...place.couldBe.map((one) => one.name)].join(' ')
      : place?.kind
  }
}

describe('placeLinks', () => {
  test('fills the one link between two tables, whatever it is called, its other end left out', () => {
    const at = placed({
      companies: [link('Staff', 'Contacts', 'Employer')],
      contacts: [link('Employer', 'Companies', 'Staff')],
      own: { contacts: [stored('company', 'companies')] },
    })
    expect(at('Contacts', 'Employer')).toBe('link company')
    expect(at('Companies', 'Staff')).toBe('far-side')
  })

  test('places one of several links by its name alone', () => {
    const at = placed({
      contacts: [link('Company', 'Companies'), link('Introduced by', 'Companies')],
      own: { contacts: [stored('company', 'companies')] },
    })
    expect(at('Contacts', 'Company')).toBe('link company')
    expect(at('Contacts', 'Introduced by')).toBe('own')
  })

  test('never fills a link of a table to itself because it is the only one', () => {
    const own = { companies: [stored('delivered_with', 'companies')] }
    const companies = [link('Parent company', 'Companies')]
    expect(placed({ companies, own })('Companies', 'Parent company')).toBe('own delivered_with')
    const words = { delivered_with: ['parent company'] }
    expect(placed({ companies, own, words })('Companies', 'Parent company')).toBe(
      'link delivered_with'
    )
  })
})
