/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  retiredTrackerProviderHint,
  trackerHosts,
  trackersServed,
  type DeclaredTracker,
} from './form-tracker-service'

const ga: DeclaredTracker = {
  provider: 'google-analytics',
  id: 'G-XXXXXXXXXX',
  consent: 'marketing',
}
const meta: DeclaredTracker = { provider: 'meta-pixel', id: '000000000000000', consent: 'ads' }

describe('trackerHosts', () => {
  test('lists exactly the declared providers hosts, once each', () => {
    const hosts = trackerHosts([ga, meta])
    expect(hosts.script).toEqual([
      'https://connect.facebook.net',
      'https://www.googletagmanager.com',
    ])
    expect(trackerHosts([]).script).toEqual([])
  })
})

describe('trackerHosts directives', () => {
  test('names scripts and connections only, never images', () => {
    expect(Object.keys(trackerHosts([ga, meta])).toSorted()).toEqual(['connect', 'script'])
  })
})

describe('trackersServed', () => {
  const form = { analytics: { trackers: [ga, meta] } }
  const plain = { framed: false, draft: false, carriesToken: false }

  test("draws the form's trackers on a plain serve of its own page", () => {
    expect(trackersServed(form, plain)).toEqual([ga, meta])
  })

  test('draws none on a serve carrying a key to answers, a frame or a draft, whatever the config', () => {
    expect(trackersServed(form, { ...plain, carriesToken: true })).toEqual([])
    expect(trackersServed(form, { ...plain, framed: true })).toEqual([])
    expect(trackersServed(form, { ...plain, draft: true })).toEqual([])
  })
})

describe('retiredTrackerProviderHint', () => {
  const document = { forms: [{ name: 'demo-request' }] }
  const at = ['forms', 0, 'analytics', 'trackers', 1] as const

  test('names the form and the provider for Tag Manager', () => {
    expect(retiredTrackerProviderHint('provider', 'google-tag-manager', at, document)).toMatch(
      /demo-request[\s\S]*google-tag-manager[\s\S]*meta\.analytics/
    )
  })

  test('says nothing of another value, another key or another place', () => {
    expect(retiredTrackerProviderHint('provider', 'hotjar', at, document)).toBeUndefined()
    expect(retiredTrackerProviderHint('type', 'google-tag-manager', at, document)).toBeUndefined()
    expect(
      retiredTrackerProviderHint('provider', 'google-tag-manager', ['pages', 0], document)
    ).toBeUndefined()
  })
})
