/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { BrowserStepLocatorSchema, LOCATOR_KINDS } from './step-locator'

const decode = Schema.decodeUnknownSync(BrowserStepLocatorSchema)

describe('BrowserStepLocatorSchema', () => {
  test('accepts each way of finding an element on its own', () => {
    expect(decode({ role: 'button', name: 'Submit' }).role).toBe('button')
    expect(decode({ label: 'Email address' }).label).toBe('Email address')
    expect(decode({ text: 'Invoices' }).text).toBe('Invoices')
    expect(decode({ placeholder: 'Search…' }).placeholder).toBe('Search…')
    expect(decode({ testId: 'submit-declaration' }).testId).toBe('submit-declaration')
    expect(decode({ selector: 'form#declaration button[type=submit]' }).selector).toBe(
      'form#declaration button[type=submit]'
    )
  })

  test('accepts a role without a name, and the exact / nth refinements', () => {
    const locator = decode({ role: 'row', exact: true, nth: 2 })
    expect(locator.nth).toBe(2)
    expect(locator.exact).toBe(true)
  })

  test('accepts a templated label', () => {
    expect(decode({ label: '{{trigger.data.fieldLabel}}' }).label).toBe(
      '{{trigger.data.fieldLabel}}'
    )
  })

  test('refuses a locator naming no way of finding the element', () => {
    expect(() => decode({})).toThrow(/exactly one/)
    expect(() => decode({ exact: true })).toThrow(/exactly one/)
  })

  test('refuses a locator naming two ways at once', () => {
    expect(() => decode({ label: 'Email', text: 'Email' })).toThrow(/exactly one/)
    expect(() => decode({ role: 'button', selector: 'button' })).toThrow(/exactly one/)
  })

  test('refuses `name` without `role`', () => {
    expect(() => decode({ label: 'Email', name: 'Email' })).toThrow(/`name` requires `role`/)
  })

  test('accepts the roles a form flow reports and lays out with', () => {
    for (const role of [
      'status',
      'alertdialog',
      'progressbar',
      'tabpanel',
      'grid',
      'gridcell',
      'main',
      'region',
    ]) {
      expect(String(decode({ role }).role)).toBe(role)
    }
  })

  test('refuses a role outside the supported list', () => {
    expect(() => decode({ role: 'banner-ad' })).toThrow()
  })

  test('refuses a negative or fractional nth, and empty test ids or selectors', () => {
    expect(() => decode({ text: 'Row', nth: -1 })).toThrow()
    expect(() => decode({ text: 'Row', nth: 1.5 })).toThrow()
    expect(() => decode({ testId: '' })).toThrow()
    expect(() => decode({ selector: '' })).toThrow()
  })

  test('the six kinds are the ones the check counts', () => {
    expect([...LOCATOR_KINDS]).toEqual([
      'role',
      'label',
      'text',
      'placeholder',
      'testId',
      'selector',
    ])
  })
})
