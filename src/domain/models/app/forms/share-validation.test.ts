/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllShareRules } from './share-validation'

const LOCALES = {
  default: 'en',
  supported: [{ code: 'en' }, { code: 'fr' }],
}

describe('validateAllShareRules', () => {
  describe('accepts configs that stay out of the namespace', () => {
    test('an empty config is valid', () => {
      expect(validateAllShareRules({})).toBe(true)
    })

    /**
     * The whole reason the prefix test is `'/s/'` and not `'/s'`. A naive
     * `startsWith('/s')` reserves every path beginning with the letter s — and
     * a style guide is the single most likely page for an operator to write
     * beside a design system, so this is the collision that would actually
     * happen.
     */
    test('a path merely starting with the letter s is untouched', () => {
      expect(validateAllShareRules({ pages: [{ name: 'styleguide', path: '/styleguide' }] })).toBe(
        true
      )
      expect(validateAllShareRules({ pages: [{ name: 'search', path: '/search' }] })).toBe(true)
      expect(validateAllShareRules({ redirects: [{ from: '/support' }] })).toBe(true)
    })

    test('a form with no path is not a claim on anything', () => {
      expect(validateAllShareRules({ forms: [{ name: 'internal' }] })).toBe(true)
    })

    test('a localized path outside the namespace is valid', () => {
      expect(
        validateAllShareRules({
          languages: LOCALES,
          pages: [{ name: 'charte', path: '/fr/charte' }],
        })
      ).toBe(true)
    })
  })

  describe('refuses every declaration inside the namespace', () => {
    test('a page under /s is refused, and the message names the path', () => {
      const result = validateAllShareRules({ pages: [{ name: 'charte', path: '/s/charte' }] })
      expect(result).toContain('/s/charte')
      expect(result).toContain("'/s'")
      expect(result).toContain('never render')
    })

    /** The bare segment is reserved too, so a future `/s` index cannot collide. */
    test('the bare /s segment is refused', () => {
      expect(validateAllShareRules({ pages: [{ name: 's', path: '/s' }] })).toContain(
        'never render'
      )
    })

    test('a form under /s is refused', () => {
      expect(validateAllShareRules({ forms: [{ name: 'signup', path: '/s/signup' }] })).toContain(
        'unreachable'
      )
    })

    test('a redirect from inside /s is refused', () => {
      expect(validateAllShareRules({ redirects: [{ from: '/s/old' }] })).toContain('never fire')
    })

    /**
     * `/fr/s/charte` resolves to `/s/charte` once the locale segment is
     * stripped, which is exactly what the share route answers. Comparing raw
     * strings would miss it.
     */
    test('a language prefix does not smuggle a path into the namespace', () => {
      expect(
        validateAllShareRules({
          languages: LOCALES,
          pages: [{ name: 'charte', path: '/fr/s/charte' }],
        })
      ).toContain('never render')
    })

    /**
     * A locale code that is not declared is not a locale — it is the first
     * segment of the path. `/de/s/x` must stay VALID on an app with no German,
     * or the stripper would be inventing prefixes.
     */
    test('an undeclared language segment is not stripped', () => {
      expect(
        validateAllShareRules({
          languages: LOCALES,
          pages: [{ name: 'charte', path: '/de/s/charte' }],
        })
      ).toBe(true)
    })
  })

  /**
   * The reservation is a property of the product, not of the presence of a
   * share. There is no `design.shares[]` to gate the check on — and if there
   * were, a `/s/pricing` page would work right up until the first mint and then
   * break for a reason no diff explains.
   */
  test('the check does not depend on any share being configured', () => {
    expect(validateAllShareRules({ pages: [{ name: 'x', path: '/s/x' }] })).not.toBe(true)
  })
})
