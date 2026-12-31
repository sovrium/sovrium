/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { drawnInAnotherOrganization } from './drawn-in-another-organization'

/** Whether a page whose region names `region` is elsewhere, in a browser holding `cookie`. */
const elsewhere = (region: string | undefined, cookie: string): boolean =>
  drawnInAnotherOrganization({
    cookie,
    querySelector: () => (region === undefined ? null : { dataset: { sovriumMark: region } }),
  } as unknown as Document)

describe('a page drawn in another organisation than its reader works in now', () => {
  test('is told by the two marks, whichever name the browser holds its own under', () => {
    expect(elsewhere('ada.acme', 'a=b; sovrium-session-mark=ada.first')).toBe(true)
    expect(elsewhere('ada.acme', '__Host-sovrium-session-mark=ada.first')).toBe(true)
    expect(elsewhere('ada.acme', 'a=b; sovrium-session-mark=ada.acme')).toBe(false)
  })

  test('is one whose reader works in none any more, or is signed out', () => {
    expect(elsewhere('ada.acme', 'sovrium-session-mark=ada')).toBe(true)
    expect(elsewhere('ada.acme', 'a=b')).toBe(true)
  })

  test('is not one whose reader signed in again and works where it was drawn', () => {
    expect(elsewhere('ada.acme', 'sovrium-session-mark=later.acme')).toBe(false)
  })

  test('is no page naming no organisation, whatever the browser holds', () => {
    expect(elsewhere('ada', 'sovrium-session-mark=ada.acme')).toBe(false)
    expect(elsewhere('', '')).toBe(false)
    expect(elsewhere(undefined, 'sovrium-session-mark=ada.acme')).toBe(false)
  })
})
