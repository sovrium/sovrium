/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { asEngineBuiltPage } from './engine-built-page-service'
import {
  askedPageOrLanding,
  isLandingForNoOrganization,
  landingAddress,
  samePageOrLanding,
  workingAs,
} from './page-opened-next-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

const planner = {
  name: 'planner',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    landingPath: '/start',
    organizations: {},
  },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', label: 'English', locale: 'en-GB' },
      { code: 'fr', label: 'Français', locale: 'fr-FR' },
    ],
  },
  forms: [{ name: 'owners-only', access: { require: ['organization:owner'] }, fields: [] }],
  pages: [
    { name: 'home', path: '/', components: [] },
    { name: 'start', path: '/start', access: 'authenticated', components: [] },
    { name: 'jobs', path: '/jobs', access: 'authenticated', components: [] },
    { name: 'new job', path: '/jobs/new', access: 'authenticated', components: [] },
    { name: 'job', path: '/jobs/:id', access: 'authenticated', components: [] },
    { name: 'files', path: '/files/:path*', components: [] },
    { name: 'rates', path: '/rates', access: { require: ['organization:owner'] }, components: [] },
    { name: 'team', path: { en: '/team', fr: '/equipe' }, components: [] },
    { name: 'help', path: '/:lang/help', components: [] },
    { name: 'close', path: '/close', components: [{ type: 'form', formRef: 'owners-only' }] },
  ],
} as unknown as App

const priya: SessionInfo = { userId: 'priya', role: 'member' }
const member = workingAs(priya, 'member')
const owner = workingAs(priya, 'owner')

const CHOOSE = { name: 'choose', path: '/choose-organization' }

/** An app whose `auth` says where a sign-in lands, with one `page` at the choosing address. */
const landingOn = (
  auth: object | undefined,
  page: object = asEngineBuiltPage(CHOOSE, 'choose-organization')
): App =>
  ({
    name: 'atelier',
    ...(auth === undefined ? {} : { auth: { strategies: [], ...auth } }),
    pages: [page],
  }) as unknown as App

/** A landing that sends `role` on to the choosing page. */
const sending = (role: string) => ({
  landingPath: '/start',
  roles: [{ name: role, defaultLanding: CHOOSE.path }],
})

/** Where Priya goes as `role`, having asked for `wayBack`. */
const asked = (role: 'owner' | 'member', wayBack: string | undefined, requestPath = '/jobs') =>
  askedPageOrLanding(planner, priya, role, { wayBack, requestPath })

/** Where `reader` goes from the page at `address`. */
const from = (address: string, reader = member) => samePageOrLanding(planner, reader, address)

describe('workingAs', () => {
  test('holds her role there and none of another organisation, her groups kept', () => {
    const elsewhere = { ...priya, groups: ['crew', 'organization:owner'] }
    expect(workingAs(elsewhere, 'member').groups).toEqual(['crew', 'organization:member'])
    expect(workingAs(priya, 'owner').groups).toEqual(['organization:owner', 'organization:member'])
  })
})

describe('isLandingForNoOrganization', () => {
  test('is a page the engine draws for whoever works in none, its query aside', () => {
    const drawn = landingOn({})
    expect(isLandingForNoOrganization(drawn, CHOOSE.path)).toBe(true)
    expect(isLandingForNoOrganization(drawn, `${CHOOSE.path}?from=start`)).toBe(true)
    expect(isLandingForNoOrganization(drawn, '/403')).toBe(false)
    expect(isLandingForNoOrganization(drawn, undefined)).toBe(false)
  })

  test('is never a page the app declares there', () => {
    expect(isLandingForNoOrganization(landingOn({}, CHOOSE), CHOOSE.path)).toBe(false)
  })
})

describe('landingAddress', () => {
  test('is the landing page the app names, else its root', () => {
    expect(landingAddress(landingOn({ landingPath: '/today' }))).toBe('/today')
    expect(landingAddress(landingOn({}))).toBe('/')
    expect(landingAddress(landingOn(undefined))).toBe('/')
  })

  test('is in the language of the address asked, and as written without one', () => {
    expect(landingAddress(planner, { requestPath: '/fr/jobs' })).toBe('/fr/start')
    expect(landingAddress(planner, { requestPath: '/jobs' })).toBe('/start')
    expect(landingAddress(planner)).toBe('/start')
  })

  test('is the root where the landing sends her on to a page the engine draws', () => {
    const landed = (app: App) => {
      const asked = { wayBack: undefined, requestPath: '/jobs' }
      const address = landingAddress(app, { role: 'member' })
      // Both roads lead there.
      expect(askedPageOrLanding(app, priya, 'member', asked)).toBe(address)
      expect(samePageOrLanding(app, member, '/nowhere')).toBe(address)
      return address
    }
    expect(landed(landingOn(sending('member')))).toBe('/')
    expect(landed(landingOn(sending('admin')))).toBe('/start')
    expect(landed(landingOn({ landingPath: '/start', noAccessPath: CHOOSE.path }))).toBe('/')
    // A page the app declares there is one to be sent on to.
    expect(landed(landingOn(sending('member'), CHOOSE))).toBe('/start')
  })
})

describe('askedPageOrLanding', () => {
  test('is the page asked for when it is open to her there', () => {
    expect(asked('member', '/jobs?view=week')).toBe('/jobs?view=week')
    expect(asked('owner', '/rates')).toBe('/rates')
    expect(asked('owner', '/jobs')).toBe('/jobs')
    expect(asked('member', '/forms/ask')).toBe('/forms/ask')
  })

  test('is the page of a record, which she named herself', () => {
    expect(asked('member', '/jobs/42')).toBe('/jobs/42')
  })

  test('is where a sign-in lands otherwise', () => {
    expect(asked('member', '/rates')).toBe('/start')
    expect(asked('member', undefined)).toBe('/start')
    expect(asked('member', '/rates', '/fr/choose-organization')).toBe('/fr/start')
  })

  test('reads the access of the page, never the forms it holds', () => {
    expect(asked('member', '/close')).toBe('/close')
    expect(asked('owner', '/close')).toBe('/close')
  })
})

describe('samePageOrLanding', () => {
  test('a page open to her is opened again', () => {
    expect(from('/jobs')).toBe('/jobs')
    expect(samePageOrLanding(planner, undefined, '/')).toBe('/')
  })

  test('the page of a record is not, whatever its address looks like', () => {
    expect(from('/jobs/42')).toBe('/start')
    expect(from('/files/plans/ground')).toBe('/start')
    // A page of its own beside it is.
    expect(from('/jobs/new')).toBe('/jobs/new')
  })

  test('only the path is kept, since a query may name a record', () => {
    expect(from('/jobs?open=42#notes')).toBe('/jobs')
  })

  test('her role there decides, on the page and on a form it holds', () => {
    expect(from('/rates')).toBe('/start')
    expect(from('/rates', owner)).toBe('/rates')
    expect(samePageOrLanding(planner, undefined, '/jobs')).toBe('/start')
    expect(from('/close')).toBe('/start')
    expect(from('/close', owner)).toBe('/close')
  })

  test('a language in the address names no record', () => {
    expect(from('/fr/jobs')).toBe('/fr/jobs')
    expect(from('/fr/equipe')).toBe('/fr/equipe')
    expect(from('/fr/help')).toBe('/fr/help')
  })

  test('the landing is as the app writes it, whatever the language of the address', () => {
    expect(from('/fr/jobs/42')).toBe('/start')
  })

  test('an address no page answers, or of another site, opens nothing', () => {
    expect(from('/nowhere')).toBe('/start')
    expect(from('//elsewhere.example/jobs')).toBe('/start')
    expect(from('https://elsewhere.example/jobs')).toBe('/start')
  })
})
