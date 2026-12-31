/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { maskQuotedCopy } from './quoted-copy'

const DASH = '—'
const FILL = '\u0001'

/** What survives the mask, with the filler shown as `#`. */
const visible = (text: string): string => maskQuotedCopy(text).replaceAll(FILL, '#')

/** `quote` is masked whole, the prose around it is not. */
const expectMasked = (before: string, quote: string, after: string): void => {
  expect(visible(`${before}${quote}${after}`)).toBe(`${before}${'#'.repeat(quote.length)}${after}`)
}

describe('maskQuotedCopy', () => {
  test('keeps the length, so indices and lines still point at the source', () => {
    const text = `A "quoted ${DASH} copy" and prose ${DASH} after.`
    expect(maskQuotedCopy(text)).toHaveLength(text.length)
  })

  test('plain prose is untouched', () => {
    const text = `The operator saves ${DASH} then the form closes.`
    expect(maskQuotedCopy(text)).toBe(text)
  })

  test('a straight double-quoted string is masked, delimiters included', () => {
    expectMasked('It says ', `"Session ended ${DASH} sign in."`, ' and stops.')
  })

  test('curly double quotes and guillemets are masked', () => {
    expectMasked('Shows ', `\u201CA ${DASH} B\u201D`, ' now')
    expectMasked('Tab ', `\u00AB <app> ${DASH} Records \u00BB`, ' here')
  })

  test('a nested single quote rides inside its double quote', () => {
    expectMasked('WARNING: ', `"Model 'gpt-4o' is unknown ${DASH} verify"`, ' logged')
  })

  test('single quotes pair at word boundaries only', () => {
    expectMasked('It reads ', `'Done ${DASH} saved'`, ' on save')
    expectMasked('', `'Don't save ${DASH} yet'`, ' it says')
    // An apostrophe inside a word neither opens nor closes a quote.
    const apostrophes = `The operator's list ${DASH} and the users' rows`
    expect(maskQuotedCopy(apostrophes)).toBe(apostrophes)
  })

  test('the prose BETWEEN two quotes stays visible', () => {
    expect(visible(`"A" ${DASH} "B"`)).toBe(`### ${DASH} ###`)
  })

  test('an unclosed quote masks nothing', () => {
    const text = `He said "wait ${DASH} and left`
    expect(maskQuotedCopy(text)).toBe(text)
  })

  test('a straight quote must hug its words', () => {
    // `" ${DASH} "` is two stray marks around prose, not a quotation.
    const text = `width 5" ${DASH} height 3" here`
    expect(maskQuotedCopy(text)).toBe(text)
  })
})
