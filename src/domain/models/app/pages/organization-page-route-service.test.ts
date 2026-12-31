/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isSentToOrganizationPages,
  organizationPageAddress,
  wayBackOf,
} from './organization-page-route-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

const app = {
  name: 'atelier',
  auth: { strategies: [], organizations: {} },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
  },
  tables: [{ name: 'jobs' }],
  pages: [
    { name: 'jobs', path: '/jobs', access: ['organization:member'] },
    {
      name: 'office',
      path: '/office',
      access: ['admin'],
      components: [{ type: 'list', table: 'jobs' }],
    },
    { name: 'start', path: '/start', access: 'authenticated' },
    { name: 'choose', path: '/choose-organization', access: 'authenticated' },
  ],
} as unknown as App

const pageAt = (path: string) => app.pages!.find((page) => page.path === path)!

const ada: SessionInfo = { userId: 'u-ada', role: 'member', standing: { kind: 'none' } }

const sent = (path: string, session: SessionInfo | undefined) =>
  isSentToOrganizationPages(app, pageAt(path), session)

describe('isSentToOrganizationPages', () => {
  test('a signed-in person who works in none, from a page that needs one', () => {
    expect(sent('/jobs', ada)).toBe(true)
    expect(sent('/start', ada)).toBe(false)
  })

  test('not from a page closed to her whatever organisation she works in', () => {
    expect(sent('/office', ada)).toBe(false)
  })

  test('nobody else', () => {
    expect(sent('/jobs', undefined)).toBe(false)
    expect(sent('/jobs', { ...ada, userId: 'guest' })).toBe(false)
    expect(sent('/jobs', { ...ada, guestAccount: true })).toBe(false)
    expect(sent('/jobs', { ...ada, heldToOrganization: true })).toBe(false)
    expect(sent('/jobs', { ...ada, role: 'admin', standing: { kind: 'staff' } })).toBe(false)
    expect(sent('/jobs', { ...ada, standing: { kind: 'one', id: 'o', role: 'member' } })).toBe(
      false
    )
  })
})

describe('the way back', () => {
  test('travels encoded, in the language of the address asked', () => {
    const callbackURL = '/fr/jobs?view=week'
    expect(
      organizationPageAddress(app, '/choose-organization', { requestPath: '/fr/jobs', callbackURL })
    ).toBe('/fr/choose-organization?callbackURL=%2Ffr%2Fjobs%3Fview%3Dweek')
    expect(organizationPageAddress(app, '/choose-organization', { requestPath: '/jobs' })).toBe(
      '/choose-organization'
    )
  })

  test('is dropped when it leaves the site or leads back to the two pages', () => {
    expect(wayBackOf(app, '/jobs?view=week')).toBe('/jobs?view=week')
    expect(wayBackOf(app, 'https://elsewhere.example/jobs')).toBeUndefined()
    expect(wayBackOf(app, '//elsewhere.example')).toBeUndefined()
    expect(wayBackOf(app, '/choose-organization?callbackURL=%2Fjobs')).toBeUndefined()
    expect(wayBackOf(app, '/fr/open-organization/')).toBeUndefined()
    expect(wayBackOf(app, undefined)).toBeUndefined()
  })
})
