/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { organizationLabelsOf } from './organization-labels'

const open = {
  name: 'Brindle Joinery',
  status: 'open' as const,
  memberCount: 2,
  owners: ['ada@x.test'],
}

const counted = (memberCount: number, language: 'en' | 'fr') =>
  organizationLabelsOf({ ...open, memberCount, ownerCount: 1 }, language, undefined)
    .memberCountLabel

describe('the words of an organisation', () => {
  test('one owner is her address, several the first and how many more', () => {
    expect(organizationLabelsOf({ ...open, ownerCount: 1 }, 'en', undefined)).toEqual({
      nameLabel: 'Brindle Joinery',
      statusLabel: 'Open',
      memberCountLabel: '2 people',
      ownersLabel: 'ada@x.test',
    })
    expect(organizationLabelsOf({ ...open, ownerCount: 2 }, 'en', undefined).ownersLabel).toBe(
      'ada@x.test, 1 more'
    )
    expect(organizationLabelsOf({ ...open, ownerCount: 2 }, 'fr', undefined).ownersLabel).toBe(
      'ada@x.test, 1 de plus'
    )
  })

  test('counts its people, one, several or none, in the reader’s language', () => {
    expect([1, 2].map((count) => counted(count, 'en'))).toEqual(['1 person', '2 people'])
    expect([0, 1, 2].map((count) => counted(count, 'fr'))).toEqual([
      '0 personne',
      '1 personne',
      '2 personnes',
    ])
  })

  test('nobody owns it, or nobody with an address', () => {
    const none = { ...open, owners: [] }
    expect(organizationLabelsOf({ ...none, ownerCount: 0 }, 'fr', undefined).ownersLabel).toBe(
      'Aucun propriétaire'
    )
    expect(organizationLabelsOf({ ...none, ownerCount: 1 }, 'en', undefined).ownersLabel).toBe(
      '1 owner'
    )
  })

  test('an erased one says so, and says nothing of its owners', () => {
    const erased = {
      name: null,
      status: 'erased' as const,
      memberCount: 0,
      owners: [],
      ownerCount: 0,
    }
    expect(organizationLabelsOf(erased, 'en', undefined)).toEqual({
      nameLabel: 'Name erased',
      statusLabel: 'Erased',
      memberCountLabel: '0 people',
      ownersLabel: '',
    })
    expect(organizationLabelsOf(erased, 'fr', undefined).nameLabel).toBe('Nom effacé')
  })

  test('an erased one is called what the app calls it, in that language alone', () => {
    const erased = {
      name: null,
      status: 'erased' as const,
      memberCount: 0,
      owners: [],
      ownerCount: 0,
    }
    const languages = {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English' },
        { code: 'fr', locale: 'fr-FR', label: 'Français' },
      ],
      translations: { en: { 'sovrium.organizations.records.nameErased': 'Former customer' } },
    }
    expect(organizationLabelsOf(erased, 'en', languages).nameLabel).toBe('Former customer')
    expect(organizationLabelsOf(erased, 'fr', languages).nameLabel).toBe('Nom effacé')
  })
})
