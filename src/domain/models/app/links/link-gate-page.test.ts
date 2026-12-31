/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { renderLinkGatePage } from './link-gate-page'

describe('renderLinkGatePage', () => {
  test('should post back to the link it is gating', () => {
    expect(renderLinkGatePage('board-deck', false)).toContain('action="/l/board-deck"')
  })

  test('should ask for a password without announcing a failure that has not happened', () => {
    const fresh = renderLinkGatePage('deck', false)
    expect(fresh).toContain('name="password"')
    expect(fresh).not.toContain('link-gate-error')
  })

  test('should say so when a wrong password was just submitted', () => {
    expect(renderLinkGatePage('deck', true)).toContain('link-gate-error')
  })

  test('should be given no way to leak the destination', () => {
    // GIVEN: a gate that leaked the URL in a Location header, a form action, or
    // a comment would protect nothing while looking like it did. This function
    // is never TOLD the destination, so the property holds by construction —
    // the test pins the construction, not a filter over the output.
    expect(renderLinkGatePage.length).toBe(2)
    expect(renderLinkGatePage('deck', false)).not.toContain('http')
  })

  test('should tell crawlers not to index a page that exists only to refuse', () => {
    expect(renderLinkGatePage('deck', false)).toContain('name="robots"')
  })

  test('should escape a slug rather than let it break out of the form action', () => {
    // GIVEN: the slug charset forbids these characters, so this can only be
    // reached by a database row that predates the charset — which is exactly
    // when an escaping bug is least likely to be noticed
    const html = renderLinkGatePage('a"><script>x</script>', false)
    expect(html).not.toContain('<script>x</script>')
  })
})
