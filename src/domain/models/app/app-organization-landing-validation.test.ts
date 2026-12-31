/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  deviceLandingWarnings,
  validateOrganizationLanding,
} from './app-organization-landing-validation'
import type { App } from './app'

const judge = (auth: object, part: object = {}): readonly string[] =>
  validateOrganizationLanding({ name: 'jobs', auth, ...part } as unknown as App)

const landing = (landingPath: string, extra: object = {}, part?: object) =>
  judge({ organizations: {}, landingPath, ...extra }, part)

describe('validateOrganizationLanding', () => {
  for (const path of ['/choose-organization', '/open-organization', '/join-organization']) {
    test(`refuses a landing on ${path}, and says where to name it`, () => {
      const [refusal, ...others] = landing(path)
      expect(others).toEqual([])
      expect(refusal).toContain(`auth.landingPath is "${path}"`)
      expect(refusal).toContain('defaultLanding')
    })
  }

  test('a page of the app at that address changes nothing', () => {
    const pages = [{ name: 'choose', path: '/choose-organization', components: [] }]
    expect(landing('/choose-organization', {}, { pages })).toHaveLength(1)
  })

  test('refuses the page approving a program only where the app serves one', () => {
    expect(landing('/device', { deviceAuthorization: true })).toHaveLength(1)
    expect(landing('/device')).toEqual([])
    expect(landing('/device', { deviceAuthorization: false })).toEqual([])
  })

  test('reads the address in any language of the app, its query and closing slash aside', () => {
    const languages = { default: 'en', supported: [{ code: 'en' }, { code: 'fr' }] }
    expect(landing('/fr/choose-organization', {}, { languages })).toHaveLength(1)
    expect(landing('/fr/choose-organization')).toEqual([])
    expect(landing('/open-organization/?from=mail')).toHaveLength(1)
  })

  test('leaves every other landing alone', () => {
    expect(landing('/jobs')).toEqual([])
    expect(landing('/')).toEqual([])
    expect(judge({ organizations: {} })).toEqual([])
    expect(judge({ landingPath: '/choose-organization' })).toEqual([])
    const roles = [{ name: 'member', defaultLanding: '/choose-organization' }]
    expect(landing('/start', { roles })).toEqual([])
  })
})

const warned = (auth: object, part: object = {}) =>
  deviceLandingWarnings({ name: 'jobs', auth, ...part } as unknown as App)

describe('deviceLandingWarnings', () => {
  const there = { landingPath: '/device', deviceAuthorization: true }

  test('says that one address cannot be both, and the way out', () => {
    expect(warned(there)).toEqual([
      'auth.landingPath is "/device", the page that approves the command line. One address cannot be both: either a signed-in person is sent on from it before she can approve, or her sign-in ends on a page asking for a code. Set auth.landingPath to another page of the app, and name "/device" as the defaultLanding of a role in auth.roles if she should arrive there.',
    ])
  })

  test('says it of a page of the app at that address, and of its other spellings', () => {
    const pages = [{ name: 'device', path: '/device', components: [] }]
    const languages = { default: 'en', supported: [{ code: 'en' }] }
    expect(warned(there, { pages })).toHaveLength(1)
    expect(warned({ ...there, landingPath: '/device/' })).toHaveLength(1)
    expect(warned({ ...there, landingPath: '/en/device' }, { languages })).toHaveLength(1)
  })

  test('says nothing of an app that refuses it, approves nothing or lands elsewhere', () => {
    expect(warned({ ...there, organizations: {} })).toEqual([])
    expect(warned({ landingPath: '/device' })).toEqual([])
    expect(warned({ ...there, landingPath: '/jobs' })).toEqual([])
    const roles = [{ name: 'member', defaultLanding: '/device' }]
    expect(warned({ ...there, landingPath: '/start', roles })).toEqual([])
  })
})
