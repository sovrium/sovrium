/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormTrackers } from './form-tracker-validation'
import type { DeclaredTracker } from './form-tracker-service'

const ga: DeclaredTracker = {
  provider: 'google-analytics',
  id: 'G-XXXXXXXXXX',
  consent: 'marketing',
}
const meta: DeclaredTracker = { provider: 'meta-pixel', id: '000000000000000', consent: 'ads' }

describe('validateFormTrackers', () => {
  const form = { name: 'demo-request', analytics: { trackers: [ga, meta] } }

  test('refuses a purpose the app does not declare, naming the form, provider and purpose', () => {
    expect(
      validateFormTrackers({ consent: { purposes: [{ id: 'marketing' }] }, forms: [form] })
    ).toMatch(/demo-request[\s\S]*meta-pixel[\s\S]*ads/)
  })

  test('refuses trackers on an app without consent', () => {
    expect(validateFormTrackers({ forms: [form] })).toMatch(/demo-request[\s\S]*marketing/)
  })

  test('accepts declared purposes', () => {
    expect(
      validateFormTrackers({
        consent: { purposes: [{ id: 'marketing' }, { id: 'ads' }] },
        forms: [form],
      })
    ).toBe(true)
  })

  test('refuses trackers beside an edit link or save and resume, naming the form and the key', () => {
    const consent = { purposes: [{ id: 'marketing' }, { id: 'ads' }] }
    expect(
      validateFormTrackers({ consent, forms: [{ ...form, editAfterSubmit: { window: '48h' } }] })
    ).toMatch(/demo-request[\s\S]*editAfterSubmit/)
    expect(
      validateFormTrackers({ consent, forms: [{ ...form, saveAndResume: { enabled: true } }] })
    ).toMatch(/demo-request[\s\S]*saveAndResume/)
    expect(
      validateFormTrackers({ consent, forms: [{ ...form, saveAndResume: { enabled: false } }] })
    ).toBe(true)
    expect(
      validateFormTrackers({
        consent,
        forms: [{ name: 'plain', editAfterSubmit: { window: '48h' } }],
      })
    ).toBe(true)
  })
})
