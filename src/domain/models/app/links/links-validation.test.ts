/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { validateAllLinkRules } from './links-validation'

describe('validateAllLinkRules', () => {
  describe('Valid configurations', () => {
    test('should accept an app declaring no links and no colliding paths', () => {
      expect(validateAllLinkRules({})).toBe(true)
    })

    test('should accept links beside unrelated pages, forms and redirects', () => {
      expect(
        validateAllLinkRules({
          links: [{ slug: 'promo' }],
          pages: [
            { name: 'home', path: '/' },
            { name: 'pricing', path: '/pricing' },
          ],
          forms: [{ name: 'contact', path: '/contact' }],
          redirects: [{ from: '/old' }],
        })
      ).toBe(true)
    })

    test('should accept a page whose path merely starts with the letter l', () => {
      // GIVEN: `/login` is not inside `/l/`. The check must key on the segment
      // boundary, or it would reject a very common path.
      expect(validateAllLinkRules({ pages: [{ name: 'login', path: '/login' }] })).toBe(true)
    })

    test('should accept a form with no public path', () => {
      // GIVEN: `path` is optional — a private form is addressable only at its
      // canonical route, so there is nothing to collide
      expect(validateAllLinkRules({ forms: [{ name: 'internal' }] })).toBe(true)
    })
  })

  describe('Reserved namespace collisions', () => {
    test('should reject a page under /l, which link routes would shadow', () => {
      // GIVEN: link routes are mounted before page resolution, so this page would
      // never render and nothing would say why
      const result = validateAllLinkRules({ pages: [{ name: 'offers', path: '/l/offers' }] })
      expect(result).toContain("Page 'offers'")
      expect(result).toContain("reserved '/l'")
    })

    test('should reject a page at the bare /l segment', () => {
      // GIVEN: the whole namespace is reserved, including the bare segment, so a
      // future link index can be added without stranding a shipped config
      expect(validateAllLinkRules({ pages: [{ name: 'l', path: '/l' }] })).toContain(
        "reserved '/l'"
      )
    })

    test('should reject a form under /l', () => {
      expect(validateAllLinkRules({ forms: [{ name: 'signup', path: '/l/signup' }] })).toContain(
        "Form 'signup'"
      )
    })

    test('should reject a redirect from under /l', () => {
      // GIVEN: links are matched before redirects, so the rule would never fire
      expect(validateAllLinkRules({ redirects: [{ from: '/l/old' }] })).toContain('never fire')
    })

    test('should reject a locale-prefixed page under /l', () => {
      // GIVEN: `/fr/l/offres` strips to `/l/offres`, which is exactly the path the
      // link route answers. Comparing the raw string would miss this entirely.
      const result = validateAllLinkRules({
        languages: { supported: [{ code: 'en' }, { code: 'fr' }] },
        pages: [{ name: 'offres', path: '/fr/l/offres' }],
      })
      expect(result).toContain("reserved '/l'")
    })

    test('should NOT strip a segment that is not a configured language code', () => {
      // GIVEN: `/de/l/x` with no German configured. `de` is a real path segment
      // here, so the page lives at `/de/l/x` and never collides.
      expect(
        validateAllLinkRules({
          languages: { supported: [{ code: 'en' }] },
          pages: [{ name: 'de-page', path: '/de/l/x' }],
        })
      ).toBe(true)
    })

    test('should reject a collision even when NO links are declared', () => {
      // GIVEN: the namespace is reserved by the product, not by the presence of
      // config. Gating on `app.links` would let a `/l/pricing` page ship working
      // and break the day the first link is added, for a reason no diff explains.
      expect(validateAllLinkRules({ pages: [{ name: 'pricing', path: '/l/pricing' }] })).toContain(
        "reserved '/l'"
      )
    })
  })
  describe('The fallback target', () => {
    test('should reject a link whose every target carries a when', () => {
      // GIVEN: a visitor matching none of them has nowhere to go — and they are
      // exactly the one nobody tested. The author checks the mobile case and the
      // iOS case, and never opens the link on a laptop.
      expect(
        validateAllLinkRules({
          links: [
            {
              slug: 'orphan',
              targets: [{ when: { device: ['mobile'] } }, { when: { device: ['desktop'] } }],
            },
          ],
        })
      ).toContain('nowhere to go')
    })

    test('should accept a link that keeps one unpredicated fallback', () => {
      expect(
        validateAllLinkRules({
          links: [{ slug: 'app', targets: [{ when: { device: ['mobile'] } }, {}] }],
        })
      ).toBe(true)
    })

    test('should leave a link with no targets alone, since `to` is its destination', () => {
      expect(validateAllLinkRules({ links: [{ slug: 'plain' }] })).toBe(true)
    })

    test('should leave an entirely unpredicated rotation alone', () => {
      expect(validateAllLinkRules({ links: [{ slug: 'ab', targets: [{}, {}] }] })).toBe(true)
    })
  })
})
