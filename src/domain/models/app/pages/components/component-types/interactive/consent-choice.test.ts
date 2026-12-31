/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComponentSchema } from '../../component'
import { ConsentChoiceTypeLiteral, consentChoiceFields } from './consent-choice'

const Branch = Schema.Struct({ type: ConsentChoiceTypeLiteral, ...consentChoiceFields })

describe('ConsentChoiceTypeLiteral', () => {
  test('decodes the literal value "consent-choice"', () => {
    expect(Schema.decodeSync(ConsentChoiceTypeLiteral)('consent-choice')).toBe('consent-choice')
  })

  test('rejects a near miss', () => {
    expect(() => Schema.decodeUnknownSync(ConsentChoiceTypeLiteral)('analytics-opt-out')).toThrow()
  })
})

describe('consentChoiceFields', () => {
  test('accepts the analytics purpose with every label set', () => {
    const decoded = Schema.decodeSync(Branch)({
      type: 'consent-choice',
      purpose: 'analytics',
      label: '$t:privacy.measureVisits',
      grantedText: '$t:privacy.measured',
      deniedText: '$t:privacy.notMeasured',
      signalText: '$t:privacy.signal',
      noScriptText: '$t:privacy.noScript',
    })
    expect(decoded.purpose).toBe('analytics')
    expect(decoded.label).toBe('$t:privacy.measureVisits')
    expect(decoded.noScriptText).toBe('$t:privacy.noScript')
  })

  test('leaves every label optional, so the engine defaults apply', () => {
    const decoded = Schema.decodeSync(Branch)({ type: 'consent-choice', purpose: 'analytics' })
    expect(decoded.label).toBeUndefined()
    expect(decoded.grantedText).toBeUndefined()
    expect(decoded.deniedText).toBeUndefined()
    expect(decoded.signalText).toBeUndefined()
  })

  test('requires a purpose', () => {
    expect(() => Schema.decodeUnknownSync(Branch)({ type: 'consent-choice' })).toThrow()
  })

  test('accepts any purpose id, the app-level consent check resolving it', () => {
    const decoded = Schema.decodeSync(Branch)({ type: 'consent-choice', purpose: 'support-chat' })
    expect(decoded.purpose).toBe('support-chat')
  })

  test('refuses a purpose that is not a purpose id', () => {
    expect(() =>
      Schema.decodeSync(Branch)({ type: 'consent-choice', purpose: 'Support Chat' })
    ).toThrow()
  })
})

describe('consent-choice in the component union', () => {
  test('decodes through ComponentSchema', () => {
    const decoded = Schema.decodeSync(ComponentSchema)({
      type: 'consent-choice',
      purpose: 'analytics',
    }) as { readonly type: string }
    expect(decoded.type).toBe('consent-choice')
  })
})

describe('consent-choice display and button labels', () => {
  test('decodes two buttons with their labels', () => {
    const decoded = Schema.decodeSync(Branch)({
      type: 'consent-choice',
      purpose: 'analytics',
      display: 'buttons',
      grantLabel: 'Measure my visits',
      refuseLabel: 'Do not measure',
    })
    expect(decoded.display).toBe('buttons')
    expect(decoded.grantLabel).toBe('Measure my visits')
    expect(decoded.refuseLabel).toBe('Do not measure')
  })

  test('leaves the display unset when absent, which draws the toggle', () => {
    const decoded = Schema.decodeSync(Branch)({ type: 'consent-choice', purpose: 'analytics' })
    expect(decoded.display).toBeUndefined()
  })

  test('refuses a display it does not draw', () => {
    expect(() =>
      Schema.decodeUnknownSync(Branch)({
        type: 'consent-choice',
        purpose: 'analytics',
        display: 'state',
      })
    ).toThrow()
  })
})
