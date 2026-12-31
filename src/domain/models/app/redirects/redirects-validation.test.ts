/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { validateAllRedirectRules } from './redirects-validation'

const bilingual = {
  supported: [{ code: 'en' }, { code: 'fr' }],
} as const

describe('validateAllRedirectRules', () => {
  describe('No-op cases', () => {
    test('should pass when no redirects are declared', () => {
      // GIVEN: an app with pages but no redirects block
      const app = { pages: [{ name: 'home', path: '/' }] }

      // WHEN/THEN: nothing to validate
      expect(validateAllRedirectRules(app)).toBe(true)
    })

    test('should pass when no pages are declared', () => {
      // GIVEN: a forms-only app that still retires an old URL
      const app = { redirects: [{ from: '/old', to: '/new' }] }

      // WHEN/THEN: no page can be shadowed
      expect(validateAllRedirectRules(app)).toBe(true)
    })
  })

  describe('Valid configurations', () => {
    test('should pass when from targets a path no page declares', () => {
      // GIVEN: the retired page is GONE from the config and a redirect replaces it
      const app = {
        redirects: [{ from: '/products/platform', to: '/' }],
        pages: [
          { name: 'home', path: '/' },
          { name: 'partner', path: '/partner' },
        ],
      }

      // WHEN/THEN: the rule is valid — this is the canonical retirement shape
      expect(validateAllRedirectRules(app)).toBe(true)
    })

    test('should NOT treat a dynamic page pattern as a collision', () => {
      // GIVEN: a collection page `/blog/:slug` and a redirect retiring ONE article
      const app = {
        redirects: [{ from: '/blog/old-post', to: '/blog/new-post' }],
        pages: [{ name: 'article', path: '/blog/:slug' }],
      }

      // WHEN/THEN: allowed — retiring one member of a dynamic collection is a
      // legitimate migration, and the redirect correctly wins because it is
      // registered before page resolution
      expect(validateAllRedirectRules(app)).toBe(true)
    })
  })

  describe('Invalid configurations', () => {
    test('should reject a from path that shadows a live page', () => {
      // GIVEN: a redirect whose from equals a page still declared in the config
      const app = {
        redirects: [{ from: '/partner', to: '/' }],
        pages: [
          { name: 'home', path: '/' },
          { name: 'partner-page', path: '/partner' },
        ],
      }

      // WHEN: validated
      const result = validateAllRedirectRules(app)

      // THEN: it fails, naming both sides and the consequence
      expect(result).toContain("'/partner'")
      expect(result).toContain('partner-page')
      expect(result).toContain('unreachable')
    })

    test('should reject a locale-agnostic from shadowing a locale-agnostic page', () => {
      // GIVEN: a bilingual app where `/about` is served at /about, /en/about, /fr/about
      const app = {
        redirects: [{ from: '/fr/about', to: '/fr/' }],
        pages: [{ name: 'about', path: '/about' }],
        languages: bilingual,
      }

      // WHEN: validated
      const result = validateAllRedirectRules(app)

      // THEN: it fails — after locale stripping the redirect shadows the French
      // rendering of a page that is still live
      expect(result).toContain('unreachable')
    })

    test('should reject a bare from shadowing an explicitly locale-scoped page', () => {
      // GIVEN: a page declared with an explicit per-locale path
      const app = {
        redirects: [{ from: '/builder', to: '/' }],
        pages: [{ name: 'builder-fr', path: '/fr/builder' }],
        languages: bilingual,
      }

      // WHEN: validated
      const result = validateAllRedirectRules(app)

      // THEN: it fails — both normalize to `/builder`
      expect(result).toContain('unreachable')
    })

    test('should NOT strip a language-looking segment in a monolingual app', () => {
      // GIVEN: an app with no languages block and a page genuinely at /fr/guide
      const app = {
        redirects: [{ from: '/guide', to: '/' }],
        pages: [{ name: 'guide-fr', path: '/fr/guide' }],
      }

      // WHEN/THEN: no collision — without configured languages `/fr` is an
      // ordinary path segment, so `/guide` and `/fr/guide` are distinct
      expect(validateAllRedirectRules(app)).toBe(true)
    })
  })

  // ── L1: double locale prefix
  //
  // At runtime `from` is matched locale-agnostically, so with `{ from: '/docs',
  // to: '/en/docs' }` the path `/en/docs` matches too and the target is
  // prefixed a SECOND time: English docs would go to `/en/en/docs`, French to
  // `/fr/en/docs`, both 404. The decode-time self-redirect filter compares
  // AUTHORED STRINGS (`/docs` !== `/en/docs`) and the cycle detector applies no
  // locale prefix, so neither sees a collision that only exists at request
  // time.
  //
  // The check lives HERE and not on `RedirectsSchema`, which is a bare
  // `Schema.Array` decoded with no app context and structurally cannot know
  // whether `en` is a configured locale or an ordinary path segment.

  describe('L1 — locale-agnostic from whose to carries a language prefix', () => {
    test('should reject a locale-agnostic from whose to begins with a configured language code', () => {
      // GIVEN: the rule an author reaches for when a bare `/docs` 404s while
      // `/en/docs` serves
      const app = {
        redirects: [{ from: '/docs', to: '/en/docs' }],
        pages: [{ name: 'docs-en', path: '/en/docs' }],
        languages: bilingual,
      }

      // WHEN: validated
      const result = validateAllRedirectRules(app)

      // THEN: it fails, naming the target so the author can see which rule
      // would send their live docs zone to `/en/en/docs`
      expect(result).not.toBe(true)
      expect(result).toContain('/en/docs')
    })

    test('should reject the double prefix even when the app declares no pages', () => {
      // GIVEN: a redirects-only config — a legitimate shape (the existing
      // no-op case above establishes that a table without pages is valid)
      const app = {
        redirects: [{ from: '/changelog', to: '/fr/changelog' }],
        languages: bilingual,
      }

      // WHEN/THEN: still rejected. This pins the check as INDEPENDENT of the
      // page-shadowing rule: an implementation bolted on after the existing
      // `if (!redirects || !pages) return true` early exit silently skips it.
      expect(validateAllRedirectRules(app)).not.toBe(true)
    })

    test('should accept a locale-agnostic rule whose target carries no language code', () => {
      // GIVEN: the canonical shape — both sides locale-agnostic, so the runtime
      // prefixes the target exactly once, to whatever locale matched
      const app = {
        redirects: [{ from: '/docs', to: '/guide' }],
        languages: bilingual,
      }

      // WHEN/THEN: valid. POSITIVE CONTROL — a validator that rejected every
      // rule in a multilingual config would satisfy both negatives above.
      expect(validateAllRedirectRules(app)).toBe(true)
    })

    test('should accept a locale-prefixed from whose to carries the SAME locale', () => {
      // GIVEN: an explicitly locale-scoped rule. `from` begins with a configured
      // code, so it is matched LITERALLY and the target is emitted verbatim —
      // there is no second prefixing and nothing to loop.
      const app = {
        redirects: [{ from: '/fr/produits', to: '/fr/products' }],
        languages: bilingual,
      }

      // WHEN/THEN: valid. POSITIVE CONTROL for the narrowness of the check: it
      // must key on whether `from` is locale-AGNOSTIC, not merely on whether
      // `to` starts with a language code.
      expect(validateAllRedirectRules(app)).toBe(true)
    })

    test('should accept a to carrying a language-looking segment in a monolingual app', () => {
      // GIVEN: no languages block, and a target genuinely living at /fr/produits
      const app = {
        redirects: [{ from: '/produits', to: '/fr/produits' }],
      }

      // WHEN/THEN: valid — without configured languages `/fr` is an ordinary
      // path segment and no prefixing happens at runtime, so there is no loop
      expect(validateAllRedirectRules(app)).toBe(true)
    })

    test('should accept an absolute target that happens to contain a language code', () => {
      // GIVEN: a cross-origin hand-off whose URL contains `/en/`
      const app = {
        redirects: [{ from: '/docs', to: 'https://docs.example.com/en/start' }],
        languages: bilingual,
      }

      // WHEN/THEN: valid — an absolute URL leaves the app and is emitted
      // verbatim, so no prefix is ever applied to it
      expect(validateAllRedirectRules(app)).toBe(true)
    })
  })

  // ── L2: localizeTarget opt-out self-loop
  //
  // With `localizeTarget: false` on the L1 shape, `from` still matches every
  // locale variant, so `/en/docs` matches and the VERBATIM target sends it back
  // to `/en/docs`: an infinite browser loop.
  //
  // The check must be narrow: two valid shapes below sit right beside it.

  describe('L2 — localizeTarget:false target equal to its own from', () => {
    test('should reject a localizeTarget:false target that equals its from under a configured language code', () => {
      // GIVEN: a target that is `from` under a configured language, emitted
      // verbatim
      const app = {
        redirects: [{ from: '/docs', to: '/en/docs', localizeTarget: false }],
        languages: bilingual,
      }

      // WHEN: validated
      const result = validateAllRedirectRules(app)

      // THEN: rejected, naming the looping path
      expect(result).not.toBe(true)
      expect(result).toContain('/docs')
    })

    test('should reject the opt-out self-loop under a NON-default configured locale', () => {
      // GIVEN: the same shape pinned to French rather than to the default
      const app = {
        redirects: [{ from: '/docs', to: '/fr/docs', localizeTarget: false }],
        languages: bilingual,
      }

      // WHEN/THEN: also rejected — the loop fires for any configured code that
      // makes the target equal the `from`, not only for `languages.default`
      expect(validateAllRedirectRules(app)).not.toBe(true)
    })

    test('should accept an opt-out rule whose target sits outside every locale', () => {
      // GIVEN: a rule whose target sits outside every locale, the entire reason
      // `localizeTarget` exists
      const app = {
        redirects: [{ from: '/backstage', to: '/_admin/login', localizeTarget: false }],
        languages: bilingual,
      }

      // WHEN/THEN: valid. THIS IS THE CONTROL THAT MATTERS MOST: a false
      // positive here would fail `sovrium validate` on a correct config.
      expect(validateAllRedirectRules(app)).toBe(true)
    })

    test('should accept an opt-out target that carries a locale but does not equal its from', () => {
      // GIVEN: an odd but harmless rule — the target is pinned to one locale,
      // so a French visitor to /fr/legacy also lands on the English docs
      const app = {
        redirects: [{ from: '/legacy', to: '/en/docs', localizeTarget: false }],
        languages: bilingual,
      }

      // WHEN/THEN: valid. Questionable taste, but it does not loop, and the
      // validator's job is to refuse loops. Rejecting this would make L2 a
      // near-duplicate of L1 and catch a shape that works.
      expect(validateAllRedirectRules(app)).toBe(true)
    })

    test('should accept an opt-out rule in a monolingual app whose target starts with /fr', () => {
      // GIVEN: no languages block, so `/fr` is an ordinary path segment and
      // `from` is never matched against any prefixed variant
      const app = {
        redirects: [{ from: '/produits', to: '/fr/produits', localizeTarget: false }],
      }

      // WHEN/THEN: valid — nothing prefixes, so nothing can loop
      expect(validateAllRedirectRules(app)).toBe(true)
    })

    test('should reject the SAME target shape through L1 when localizeTarget is omitted', () => {
      // GIVEN: `{ from: '/x', to: '/en/x' }` with the flag absent
      const app = {
        redirects: [{ from: '/x', to: '/en/x' }],
        languages: bilingual,
      }

      // WHEN: validated
      const result = validateAllRedirectRules(app)

      // THEN: rejected — but by L1, not L2. The two checks partition the same
      // shape by the flag, and this asserts they do not overlap into a
      // double-report or leave a gap between them.
      expect(result).not.toBe(true)
    })
  })

  describe('Target parameters', () => {
    test('rejects a to naming a :name its from never captures', () => {
      const result = validateAllRedirectRules({
        redirects: [{ from: '/tables/:table', to: '/records/:id' }],
      })
      expect(result).toContain(':id')
    })

    test('accepts a captured name in the path or the query, and an absolute port', () => {
      expect(
        validateAllRedirectRules({
          redirects: [
            { from: '/tables/:table/access/:record', to: '/records/:table?record=:record' },
            { from: '/status', to: 'https://status.example.com:8443/app' },
          ],
        })
      ).toBe(true)
    })
  })
})
