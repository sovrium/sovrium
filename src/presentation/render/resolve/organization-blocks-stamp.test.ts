/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  organizationFactsForPage,
  stampedOrganizationFacts,
  stampOrganizationBlocks,
} from './organization-blocks-stamp'
import type { App } from '@/domain/models/app'
import type { OrganizationPeople } from '@/domain/models/app/auth/organization-people-service'
import type { Page } from '@/domain/models/app/pages'

const own = {
  organizations: [{ id: 'a', name: 'Larkfield Joinery', role: 'member' }],
  active: 'a',
  canCreate: false,
} as const
const people: OrganizationPeople = {
  organization: { id: 'a', name: 'Larkfield Joinery' },
  readerId: 'priya',
  members: [],
  total: 0,
}
const settings = { organization: people.organization, people: 6 }
const apiKeys = {
  organization: people.organization,
  owner: true,
  reader: 'priya@larkfield.example',
  apiKeys: [],
  readAt: '2026-12-24T12:00:00.000Z',
}
const switcher = { own, appName: 'planner' }
const app = { name: 'planner', auth: { organizations: {} } } as unknown as App
const place = (type: string) =>
  [{ type: 'sidebar', children: [{ type }] }] as unknown as Page['components']

const readsOf = async (served: App, components: Page['components']) => {
  const asked: string[] = []
  const answer = await organizationFactsForPage(components, served, undefined, {
    readOrganizationFacts: async (what: 'own' | 'people' | 'settings' | 'apiKeys') => {
      asked.splice(asked.length, 0, what)
      return { own, people, settings, apiKeys }[what]
    },
  } as unknown as Parameters<typeof organizationFactsForPage>[3])
  return { asked, answer }
}

describe('organizationFactsForPage', () => {
  test('reads what each block of the page is drawn from, and no more', async () => {
    expect(await readsOf(app, place('organization-switcher'))).toEqual({
      asked: ['own'],
      answer: { 'organization-switcher': switcher },
    })
    expect(await readsOf(app, place('organization-people'))).toEqual({
      asked: ['people'],
      answer: { 'organization-people': people },
    })
    expect(await readsOf(app, place('organization-settings'))).toEqual({
      asked: ['settings'],
      answer: { 'organization-settings': { ...settings, appName: 'planner' } },
    })
    expect(await readsOf(app, place('organization-api-keys'))).toEqual({
      asked: ['apiKeys'],
      answer: { 'organization-api-keys': apiKeys },
    })
  })

  test('says to the switcher of a page with the settings that its name may change there', async () => {
    const both = [
      ...(place('organization-switcher') ?? []),
      ...(place('organization-settings') ?? []),
    ]
    const { answer } = await readsOf(app, both as unknown as Page['components'])
    expect(answer?.['organization-switcher']).toEqual({ ...switcher, renamable: true })
  })

  test('reads nothing for a page without one, nor in an app without organisations', async () => {
    expect(await readsOf(app, place('text'))).toEqual({ asked: [], answer: undefined })
    const plain = { name: 'planner', auth: {} } as unknown as App
    expect((await readsOf(plain, place('organization-people'))).asked).toEqual([])
  })
})

describe('stampOrganizationBlocks', () => {
  test('marks each block with its own facts, however deep, and nothing else', () => {
    const stamped = stampOrganizationBlocks(
      [
        {
          type: 'tabs',
          items: [
            { children: [{ type: 'organization-switcher' }, { type: 'organization-people' }] },
          ],
        },
      ],
      { 'organization-switcher': switcher, 'organization-people': people }
    )
    const drawn = stamped[0]?.items[0]?.children as unknown as readonly [
      { readonly type: 'organization-switcher' },
      { readonly type: 'organization-people' },
    ]
    expect(stampedOrganizationFacts(drawn[0])).toEqual(switcher)
    expect(stampedOrganizationFacts(drawn[1])).toEqual(people)
    expect(Object.keys(stamped[0] ?? {})).toEqual(['type', 'items'])
  })

  test('leaves a block alone when there is nothing to say in it for this reader', () => {
    const [block] = stampOrganizationBlocks([{ type: 'organization-people' } as const], {
      'organization-switcher': switcher,
    })
    expect(stampedOrganizationFacts(block)).toBeUndefined()
  })

  test('without facts gives back the very same components', () => {
    const components = [{ type: 'organization-switcher' }]
    expect(stampOrganizationBlocks(components, undefined)).toBe(components)
  })
})
