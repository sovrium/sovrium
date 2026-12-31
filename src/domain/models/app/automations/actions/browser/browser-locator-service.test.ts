/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { checkAgentLocator, checkModelLocator, jsonObjectIn } from './browser-locator-service'

describe('checkModelLocator', () => {
  test('accepts each way of finding an element, with its refinements', () => {
    expect(checkModelLocator({ label: 'Amount due (EUR)' })).toEqual({
      ok: true,
      locator: { label: 'Amount due (EUR)' },
    })
    expect(checkModelLocator({ role: 'button', name: 'Send', exact: true }).ok).toBe(true)
    expect(checkModelLocator({ role: 'textbox' }).ok).toBe(true)
    expect(checkModelLocator({ text: 'Help', nth: 1 }).ok).toBe(true)
    expect(checkModelLocator({ selector: '#amount' }).ok).toBe(true)
  })

  test('refuses anything that is not an object', () => {
    expect(checkModelLocator(undefined).ok).toBe(false)
    expect(checkModelLocator('label: Amount').ok).toBe(false)
    expect(checkModelLocator([{ label: 'Amount' }]).ok).toBe(false)
  })

  test('refuses an empty answer, two ways of finding, and a name without a role', () => {
    expect(checkModelLocator({}).ok).toBe(false)
    expect(checkModelLocator({ label: 'Amount', text: 'Amount' }).ok).toBe(false)
    expect(checkModelLocator({ name: 'Send' }).ok).toBe(false)
  })

  test('refuses an unknown key and badly typed refinements', () => {
    expect(checkModelLocator({ label: 'Amount', xpath: '//input' })).toEqual({
      ok: false,
      reason: '`xpath` is not a locator key',
    })
    expect(checkModelLocator({ label: 'Amount', exact: 'yes' }).ok).toBe(false)
    expect(checkModelLocator({ label: 'Amount', nth: -1 }).ok).toBe(false)
    expect(checkModelLocator({ label: 'Amount', nth: 1.5 }).ok).toBe(false)
  })

  test('refuses a template or a $env reference, so no secret can be pulled into a locator', () => {
    expect(checkModelLocator({ label: '{{trigger.data.secret}}' }).ok).toBe(false)
    expect(checkModelLocator({ role: 'button', name: '$env.PORTAL_PASSWORD' }).ok).toBe(false)
    expect(checkModelLocator({ label: '' }).ok).toBe(false)
    expect(checkModelLocator({ label: 42 }).ok).toBe(false)
  })
})

describe('checkAgentLocator', () => {
  test('accepts every way a person names an element', () => {
    expect(checkAgentLocator({ role: 'button', name: 'Send' }).ok).toBe(true)
    expect(checkAgentLocator({ label: 'Email' }).ok).toBe(true)
    expect(checkAgentLocator({ text: 'Statements', nth: 1 }).ok).toBe(true)
    expect(checkAgentLocator({ placeholder: 'Search' }).ok).toBe(true)
    expect(checkAgentLocator({ testId: 'pay' }).ok).toBe(true)
  })

  test('refuses a selector, alone or beside another way, without quoting it', () => {
    for (const target of [
      { selector: 'input[value^="48"]' },
      { selector: 'a[href="/sso"]', label: 'Email' },
      { selector: 42 },
    ]) {
      const checked = checkAgentLocator(target)
      expect(checked.ok).toBe(false)
      const reason = checked.ok ? '' : checked.reason
      expect(reason).toContain('`selector` is not one of them')
      expect(reason).not.toContain('value^=')
      expect(reason).not.toContain('/sso')
    }
  })

  test('lists only the ways the agent has when the shape is wrong', () => {
    const checked = checkAgentLocator({ label: 'Email', text: 'Email' })
    expect(checked).toEqual({
      ok: false,
      reason: 'a locator takes exactly one of `role`, `label`, `text`, `placeholder` and `testId`',
    })
  })

  test('a self-healing suggestion may still name a selector', () => {
    expect(checkModelLocator({ selector: '#period' }).ok).toBe(true)
  })
})

describe('jsonObjectIn', () => {
  test('reads a bare JSON object, or one wrapped in prose or a code fence', () => {
    expect(jsonObjectIn('{"label":"Amount due (EUR)"}')).toEqual({ label: 'Amount due (EUR)' })
    expect(jsonObjectIn('Here it is:\n```json\n{"role":"button","name":"Send"}\n```')).toEqual({
      role: 'button',
      name: 'Send',
    })
  })

  test('answers undefined when there is no object to read', () => {
    expect(jsonObjectIn('I cannot find it.')).toBeUndefined()
    expect(jsonObjectIn('{not json}')).toBeUndefined()
  })
})
