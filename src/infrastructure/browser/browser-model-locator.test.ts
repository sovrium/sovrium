/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { comparesWords, matchesThroughSecrets } from './browser-model-locator'
import { REPORTED_TEXT_MAX } from './browser-page-runtime'

const CODE = '4821'

describe('a model locator matches the page as the model reads it', () => {
  test('text that reads *** matches nothing, for every way of naming by words', () => {
    const shown = [['Your code is 4821, keep it safe']]
    for (const locator of [
      { text: 'code is 48' },
      { label: 'is 482' },
      { placeholder: '4821' },
      { role: 'button', name: 'code is 4' },
    ]) {
      expect(matchesThroughSecrets(locator, shown, [CODE])).toEqual([0])
    }
  })

  test('words outside the hidden span still match, and so does *** as the model reads it', () => {
    const shown = [['Your code is 4821, keep it safe']]
    expect(matchesThroughSecrets({ text: 'keep it safe' }, shown, [CODE])).toEqual([])
    expect(matchesThroughSecrets({ text: 'code is ***' }, shown, [CODE])).toEqual([])
  })

  test('exact words compare the whole text as the model reads it', () => {
    expect(matchesThroughSecrets({ label: '4821', exact: true }, [['4821']], [CODE])).toEqual([0])
    expect(matchesThroughSecrets({ label: '***', exact: true }, [['4821']], [CODE])).toEqual([])
    expect(matchesThroughSecrets({ label: 'Code', exact: true }, [['Code ***']], [])).toEqual([])
  })

  test('a text locator vetoes by part even when exact: the elements around the innermost one are reported too', () => {
    // The paragraph holding the line is reported beside it; it must not be vetoed for being longer.
    const texts = [['Total 120 EUR'], ['Invoice 4821 Total 120 EUR']]
    expect(matchesThroughSecrets({ text: 'Total 120 EUR', exact: true }, texts, [CODE])).toEqual([])
    expect(matchesThroughSecrets({ text: 'Invoice 48', exact: true }, texts, [CODE])).toEqual([
      0, 1,
    ])
  })

  test('only the matches found through a secret are left out, in their order', () => {
    const texts = [['Order 4821'], ['Order 4822'], ['Order 4821 (copy)']]
    expect(matchesThroughSecrets({ text: 'Order 48' }, texts, [CODE])).toEqual([0, 2])
  })

  test('a label matches when any of its texts still matches as read', () => {
    const texts = [['Code 4821', 'Code for the card']]
    expect(matchesThroughSecrets({ label: 'Code' }, texts, [CODE])).toEqual([])
    expect(matchesThroughSecrets({ label: 'Code 48' }, texts, [CODE])).toEqual([0])
  })

  test('a secret is found as the outline finds it: spaces ignored', () => {
    expect(matchesThroughSecrets({ text: '4 8 2' }, [['code 4 8 2 1']], [CODE])).toEqual([0])
  })

  test('a text cut by the page is not taken as matching', () => {
    const long = `Terms ${'x'.repeat(REPORTED_TEXT_MAX)}`
    expect(matchesThroughSecrets({ text: 'Terms' }, [[long]], [CODE])).toEqual([0])
  })

  test('nothing is left out with no secret remembered, or with no words compared', () => {
    expect(matchesThroughSecrets({ text: '48' }, [['4821']], [])).toEqual([])
    expect(matchesThroughSecrets({ role: 'button' }, [[]], [CODE])).toEqual([])
    expect(comparesWords({ role: 'button' })).toBe(false)
    expect(comparesWords({ testId: '4821' })).toBe(false)
    expect(comparesWords({ role: 'link', name: 'Statements' })).toBe(true)
  })
})
