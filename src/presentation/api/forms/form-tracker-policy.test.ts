/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withTrackerPolicy } from './form-tracker-policy'
import type { Form } from '@/domain/models/app/forms'

const tracked = {
  id: 1,
  name: 'demo-request',
  title: 'Request a demo',
  submitTo: { table: 'demo_requests' },
  fields: [],
  analytics: {
    trackers: [
      { provider: 'google-analytics', id: 'G-XXXXXXXXXX', consent: 'marketing' },
      { provider: 'meta-pixel', id: '000000000000000', consent: 'marketing' },
    ],
  },
} as unknown as Form

const plainServe = { framed: false, carriesToken: false }

describe('withTrackerPolicy', () => {
  test('names the providers for scripts and connections, and restricts no image', () => {
    const policy = withTrackerPolicy(tracked, {}, plainServe)['Content-Security-Policy'] ?? ''
    expect(policy).toMatch(/script-src [^;]*https:\/\/www\.googletagmanager\.com/)
    expect(policy).toMatch(/connect-src [^;]*https:\/\/www\.facebook\.com/)
    expect(policy).not.toContain('img-src')
  })

  test('names no provider host on a serve carrying a key to answers, whatever the config says', () => {
    const headers = { 'Content-Security-Policy': "frame-ancestors 'none'" }
    expect(withTrackerPolicy(tracked, headers, { ...plainServe, carriesToken: true })).toEqual(
      headers
    )
  })

  test('leaves a framed serve and a draft untouched', () => {
    expect(withTrackerPolicy(tracked, {}, { ...plainServe, framed: true })).toEqual({})
    const draft = { ...tracked, availability: { draft: true } } as unknown as Form
    expect(withTrackerPolicy(draft, {}, plainServe)).toEqual({})
  })
})
