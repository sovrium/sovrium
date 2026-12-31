/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { organizationChangedResponseSchema } from './organization-changed'

const accepts = (value: unknown): boolean => Schema.is(organizationChangedResponseSchema)(value)

const answer = {
  success: false,
  error: 'organization_changed',
  message: 'You now work in Copperhill Roofing.',
  code: 'CONFLICT',
}
const copperhill = { id: 'org_2', name: 'Copperhill Roofing' }
const brindle = { id: 'org_1', name: 'Brindle Joinery' }
const said = {
  title: 'You now work in Copperhill Roofing',
  body: 'Nothing was saved. What you typed is still here.',
}
const back = 'Go back to Brindle Joinery'
const again = 'Start again in Copperhill Roofing'
const choose = {
  label: 'Choose an organisation',
  address: '/choose-organization?callbackURL=%2Fjobs%2Fnew',
}

describe('organizationChangedResponseSchema', () => {
  test('names the one she works in and the one the page was drawn in', () => {
    const band = { ...said, back, again }
    expect(accepts({ ...answer, organization: copperhill, drawnIn: brindle, band })).toBe(true)
  })

  test('says that there is no way back, or that she works in none', () => {
    const onward = { ...said, again }
    expect(accepts({ ...answer, organization: copperhill, drawnIn: null, band: onward })).toBe(true)
    const none = { ...said, title: 'You work in no organisation at the moment', choose }
    expect(accepts({ ...answer, organization: null, drawnIn: null, band: none })).toBe(true)
    expect(
      accepts({ ...answer, organization: null, drawnIn: brindle, band: { ...none, back } })
    ).toBe(true)
  })

  test('always carries the words of the band, each button with its own', () => {
    const named = { ...answer, organization: copperhill, drawnIn: brindle }
    expect(accepts(named)).toBe(false)
    expect(accepts({ ...named, band: { title: said.title } })).toBe(false)
    expect(accepts({ ...named, band: { ...said, back: '' } })).toBe(false)
    expect(accepts({ ...named, band: { ...said, choose: { label: choose.label } } })).toBe(false)
  })

  test('is not mistaken for another conflict', () => {
    const known = { ...answer, organization: copperhill, drawnIn: brindle, band: said }
    expect(accepts(known)).toBe(true)
    expect(accepts({ ...known, error: 'conflict' })).toBe(false)
    expect(accepts(answer)).toBe(false)
  })
})
