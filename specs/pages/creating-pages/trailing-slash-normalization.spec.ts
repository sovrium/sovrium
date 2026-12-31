/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Trailing-Slash Normalization
 *
 * Source: docs/user-stories/as-developer/pages/creating-pages.md
 * User Story: US-PAGES-CREATING-PAGES-TRAILING-SLASH
 *
 * Test Organization:
 * 1. @spec tests - 11 tests covering individual acceptance criteria
 * 2. @regression tests - two split siblings: the canonicalization workflow
 *    (APP-PAGES-PATH-021..030) and the access gate on it (031)
 *
 * The seam with `page-paths-routing.spec.ts` is URL CANONICALIZATION (DEC-079) versus path
 * DECLARATION: the sibling file answers "which page does this path declare?", this one answers
 * "which URL is the canonical spelling of that path?".
 *
 * These live with PAGE ROUTING rather than with i18n on purpose:
 * APP-PAGES-PATH-021 boots an app with NO `languages` block at all. Only the two-hop composition
 * and the root `Vary` header are language concerns, and those live in
 * specs/internationalization/language-url-routing.spec.ts as
 * APP-LANGUAGES-050..052.
 */

test.describe('US-PAGES-CREATING-PAGES-TRAILING-SLASH: Trailing-Slash Normalization', () => {
  // ─── Trailing-slash normalization (APP-PAGES-PATH-021..030) ──────────────
  //
  // See DEC-079. Hono runs at its default `strict: true` and `matchRoute` is raw string equality,
  // so the trailing slash of `/about/`, `/en/docs/` or `/en/manifesto/` is normalized in
  // `url-canonicalization-routes.ts` and nowhere else.
  //
  // These live with PAGE ROUTING rather than with i18n on purpose:
  // APP-PAGES-PATH-021 boots an app with NO `languages` block at all. Only the two-hop composition
  // and the root `Vary` header are language concerns (APP-LANGUAGES-050..052).
  //
  // 024 and 026 are DISJOINT probes of the two guards that a naive
  // implementation gets wrong, so neither can mask the other:
  //   - 024 probes `/en/`, which only the bare-language-root carve-out saves —
  //     a blanket strip 301s it to `/en`, which the APP-LANGUAGES-030 rule 301s straight back,
  //     looping the browser forever.
  //   - 026 probes `/nope/`, which only the resolve gate saves — without it the
  //     normalizer emits a 301 into a 404.
  // 025 and 030 are positive controls: they fail against an implementation that
  // redirects too eagerly, which every driver above would otherwise accept.

  /**
   * A monolingual app — NO `languages` block. Load-bearing: it is the proof
   * that trailing-slash normalization is page routing and not i18n, and it is
   * the configuration in which `Vary` must NOT be emitted (no branch reads the
   * header).
   */
  const NO_LANGUAGES_APP = {
    name: 'test-app',
    pages: [
      { name: 'Home', path: '/', meta: { lang: 'en-US', title: 'Home' }, components: [] },
      {
        name: 'Manifesto',
        path: '/manifesto',
        meta: { lang: 'en-US', title: 'Manifesto' },
        components: [{ type: 'text' as const, element: 'h1' as const, content: 'Our manifesto' }],
      },
    ],
  }

  /**
   * A bilingual app whose docs pages exist ONLY under a locale prefix, mirroring
   * how a public website binds a different `contentDir.directory` per locale.
   * `/docs` resolves to nothing here — only `/en/docs` does — which is why the
   * normalizer's resolve gate must accept "resolves via the language fallback"
   * and not only "resolves directly".
   */
  const PREFIXED_DOCS_APP = {
    name: 'test-app',
    languages: {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
        { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
      ],
    },
    pages: [
      { name: 'Home', path: '/', meta: { title: 'Home' }, components: [] },
      {
        name: 'DocsEn',
        path: '/en/docs',
        meta: { title: 'Documentation' },
        components: [{ type: 'text' as const, element: 'h1' as const, content: 'Documentation' }],
      },
      {
        name: 'DocsFr',
        path: '/fr/docs',
        meta: { title: 'Documentation' },
        components: [
          { type: 'text' as const, element: 'h1' as const, content: 'Documentation FR' },
        ],
      },
    ],
  }

  test(
    'APP-PAGES-PATH-021: a trailing-slash URL 301-redirects to the slash-free path in an app declaring no languages',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An app with a single ordinary page and NO languages configured
      await startServerWithSchema(NO_LANGUAGES_APP)

      // WHEN: A visitor arrives on the trailing-slash form of that page
      const response = await page.request.get('/manifesto/', { maxRedirects: 0 })

      // THEN: It permanently redirects to the canonical slash-free path. 301 and
      //       not 302: the mapping is a pure function of the URL, no request
      //       header participates, so a browser or CDN may cache it forever.
      //
      //       The absence of a `languages` block is the point of this spec: normalization belongs
      //       to page routing, with no i18n involved at all.
      expect(response.status()).toBe(301)
      expect(new URL(response.headers()['location']!, 'http://localhost').pathname).toBe(
        '/manifesto'
      )

      // AND: following it lands on the real page rather than another redirect.
      //      The harness defaults `page.request` to `maxRedirects: 0` (see
      //      specs/fixtures.ts), so the follow is opted into explicitly.
      const landed = await page.request.get('/manifesto/', { maxRedirects: 20 })
      expect(landed.status()).toBe(200)
      expect(await landed.text()).toContain('Our manifesto')
    }
  )

  test(
    'APP-PAGES-PATH-022: a trailing-slash URL whose page exists only under a locale prefix 301-redirects to the slash-free path',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An app whose docs pages are declared ONLY as `/en/docs` and
      //        `/fr/docs`, so the bare `/docs` resolves to no page at all
      await startServerWithSchema(PREFIXED_DOCS_APP)

      // WHEN: A visitor arrives on `/docs/`
      const response = await page.request.get('/docs/', { maxRedirects: 0 })

      // THEN: It still normalizes to `/docs`, from where the language fallback
      //       takes over (APP-LANGUAGES-050 pins that second hop).
      //
      //       This is the case that forces the resolve gate to be a DISJUNCTION:
      //       `/docs` resolves directly to nothing, so an implementation gating
      //       only on direct resolution leaves `/docs/` a plain 404. It must also accept "resolves
      //       via the
      //       language fallback".
      expect(response.status()).toBe(301)
      expect(new URL(response.headers()['location']!, 'http://localhost').pathname).toBe('/docs')
    }
  )

  test(
    'APP-PAGES-PATH-023: a locale-prefixed trailing-slash URL 301-redirects to the slash-free path under the same locale',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The same app, whose `/fr/docs` page resolves directly
      await startServerWithSchema(PREFIXED_DOCS_APP)

      // WHEN: A visitor arrives on the trailing-slash form of an already
      //       locale-prefixed URL
      const response = await page.request.get('/fr/docs/', { maxRedirects: 0 })

      // THEN: The slash is stripped and the LOCALE THE VISITOR ARRIVED UNDER is
      //       preserved. Never `/docs` and never `/en/docs`: normalization is a
      //       string operation on the path, and re-running locale detection here
      //       would silently move a French reader to English.
      expect(response.status()).toBe(301)
      expect(new URL(response.headers()['location']!, 'http://localhost').pathname).toBe('/fr/docs')

      // AND: the landing page really is the French one. `maxRedirects: 20` is
      //      explicit because the harness defaults `page.request` to `0`.
      const landed = await page.request.get('/fr/docs/', { maxRedirects: 20 })
      expect(landed.status()).toBe(200)
      expect(await landed.text()).toContain('Documentation FR')
    }
  )

  test(
    'APP-PAGES-PATH-024: the bare language root keeps its trailing slash and is served 200, never redirected',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A bilingual app, where `/en/` is the canonical language homepage
      await startServerWithSchema(PREFIXED_DOCS_APP)

      // WHEN: A visitor requests the bare language root
      const response = await page.request.get('/en/', { maxRedirects: 0 })

      // THEN: It is served in place. The bare language root is the ONE path
      //       whose canonical form CARRIES the slash, and this exemption is the
      //       single point of failure of the whole feature: `APP-LANGUAGES-030` answers a 301 from
      //       `/en` TO `/en/`, so a blanket strip
      //       answers `/en/` with a 301 back to `/en`, which that shipped rule
      //       sends straight forward again — an infinite browser loop.
      //
      //       The guard must test `segments.length === 1` and not merely "starts
      //       with a language code": `validateLanguageSubdirectory` also returns
      //       `'en'` for `/en/docs/`, so dropping that conjunct exempts every
      //       prefixed path and the feature becomes a no-op for its own
      //       motivating case (which APP-PAGES-PATH-023 then catches).
      expect(response.status()).toBe(200)
      expect(response.headers()['location']).toBeUndefined()
    }
  )

  test(
    'APP-PAGES-PATH-025: a path carrying no trailing slash is served in place and never redirected',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The monolingual app
      await startServerWithSchema(NO_LANGUAGES_APP)

      // WHEN: A visitor requests the already-canonical form of the page
      const response = await page.request.get('/manifesto', { maxRedirects: 0 })

      // THEN: It renders directly, with no redirect hop. This is the fast exit
      //       that carries essentially all real traffic, and it is a POSITIVE
      //       CONTROL: without it, an implementation that redirected
      //       unconditionally would satisfy every driver spec above while adding
      //       a pointless hop to every page on the site.
      expect(response.status()).toBe(200)
      expect(response.headers()['location']).toBeUndefined()
      expect(await response.text()).toContain('Our manifesto')
    }
  )

  test(
    'APP-PAGES-PATH-026: a trailing-slash URL that resolves under no page stays a clean 404 with no Location',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The monolingual app, which declares no `/nope` page
      await startServerWithSchema(NO_LANGUAGES_APP)

      // WHEN: A visitor requests the trailing-slash form of a path that exists
      //       nowhere in the config
      const response = await page.request.get('/nope/', { maxRedirects: 0 })

      // THEN: An honest 404 with no `Location`. Only the resolve gate produces
      //       this: strip-then-redirect unconditionally would emit a 301 to
      //       `/nope`, which 404s anyway — burning the redirect, still failing,
      //       and walking a crawler into a dead end.
      //
      //       This is the DISJOINT partner of APP-PAGES-PATH-024: that one is
      //       saved only by the language-root carve-out, this one only by the
      //       resolve gate, so an implementation missing either guard fails
      //       exactly one of the two and the failure names the missing guard.
      expect(response.status()).toBe(404)
      expect(response.headers()['location']).toBeUndefined()
    }
  )

  test(
    'APP-PAGES-PATH-027: reserved asset and API namespaces are never normalized by the trailing-slash redirect',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The monolingual app
      await startServerWithSchema(NO_LANGUAGES_APP)

      // WHEN: The compiled stylesheet is fetched at its real path — the positive
      //       control proving the asset namespace is actually live, so the 404
      //       asserted below cannot be satisfied by the asset simply not existing
      const asset = await page.request.get('/assets/output.css', { maxRedirects: 0 })
      expect(asset.status()).toBe(200)

      // WHEN: the same paths are requested with a trailing slash
      const assetWithSlash = await page.request.get('/assets/output.css/', { maxRedirects: 0 })
      const api = await page.request.get('/api/nope/', { maxRedirects: 0 })

      // THEN: Neither is normalized. The reserved-prefix guard runs BEFORE the
      //       strip, so `/assets/output.css/` must NOT 301 to the live
      //       stylesheet: a normalizer that swallowed these namespaces would
      //       turn every mistyped asset URL into a redirect, and could shadow
      //       `/api/*` and `/_admin/*` entirely.
      expect(assetWithSlash.status()).toBe(404)
      expect(assetWithSlash.headers()['location']).toBeUndefined()
      expect(api.status()).toBe(404)
      expect(api.headers()['location']).toBeUndefined()
    }
  )

  test(
    'APP-PAGES-PATH-028: the trailing-slash redirect preserves the incoming query string byte-identically',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The monolingual app
      await startServerWithSchema(NO_LANGUAGES_APP)

      // WHEN: A visitor arrives from a campaign link whose query is deliberately
      //       NOT in alphabetical order and carries a percent-encoded space
      const response = await page.request.get('/manifesto/?utm_source=news%20letter&b=2&a=1', {
        maxRedirects: 0,
      })

      // THEN: The emitted `Location` carries the query through UNCHANGED —
      //       same key order, same encoding. Asserted as a raw string rather
      //       than through `searchParams`, because re-serializing
      //       `c.req.query()` would reorder keys and normalize `%20` to `+`
      //       while still satisfying a parsed comparison. That silent rewrite
      //       breaks attribution on every inbound link.
      expect(response.status()).toBe(301)
      expect(response.headers()['location']).toBe('/manifesto?utm_source=news%20letter&b=2&a=1')
    }
  )

  test(
    'APP-PAGES-PATH-029: repeated trailing slashes collapse to the slash-free path in a single redirect hop',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The monolingual app
      await startServerWithSchema(NO_LANGUAGES_APP)

      // WHEN: A visitor arrives on a path with more than one trailing slash —
      //       what a naive string join in a CMS or a newsletter template emits
      const response = await page.request.get('/manifesto//', { maxRedirects: 0 })

      // THEN: All trailing slashes are removed in ONE hop. Stripping a single
      //       character would emit `/manifesto/`, which still ends in a slash
      //       and re-fires the handler — a second, entirely avoidable round trip
      //       that also makes the emitted `Location` itself non-canonical.
      expect(response.status()).toBe(301)
      const location = response.headers()['location']!
      expect(new URL(location, 'http://localhost').pathname).toBe('/manifesto')
      expect(location.endsWith('/')).toBe(false)
    }
  )

  test(
    'APP-PAGES-PATH-030: a page authored with a trailing slash in its path is served at that URL, not redirected',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An app that deliberately authors a page path WITH a trailing
      //        slash. `PathSchema` is `/^\/[a-z0-9-_/:*]*$/`, so this is a legal config an app may
      //        depend on.
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          { name: 'Home', path: '/', meta: { lang: 'en-US', title: 'Home' }, components: [] },
          {
            name: 'Docs',
            path: '/docs/',
            meta: { lang: 'en-US', title: 'Docs' },
            components: [{ type: 'text', element: 'h1', content: 'Docs index' }],
          },
        ],
      })

      // WHEN: A visitor requests exactly the authored URL
      const response = await page.request.get('/docs/', { maxRedirects: 0 })

      // THEN: It is served in place, never stripped. The declared config is the
      //       authority: normalizing here would 301 an author's own page into a
      //       404 — the most destructive possible failure of this feature, and
      //       the reason the resolve check runs against the path WITH its slash
      //       before any stripping is attempted.
      expect(response.status()).toBe(200)
      expect(response.headers()['location']).toBeUndefined()
      expect(await response.text()).toContain('Docs index')
    }
  )

  // ─── Access gate on the trailing-slash redirect (APP-PAGES-PATH-031) ─────
  //
  // `resolvesToDeclaredPage` matches the declared PATTERN, not the access
  // decision, so the normalizer asks the access gate too: the trailing-slash
  // form of a page an anonymous visitor may not read (`/vault/`,
  // `/en/private/`) answers 404 as an undeclared one (`/nope/`) does. Standing
  // rule S1 requires the two to stay indistinguishable (DEC-079).

  /**
   * An app whose pages span the four combinations the gate has to separate:
   * public-vs-gated crossed with resolves-directly-vs-only-under-a-prefix.
   * `auth` is required, not decoration — without it `checkPageAccess` short-circuits
   * to an `error` action ("auth must be configured to use access control") and the
   * gated pages would answer 500-ish content instead of the 404 this spec is about.
   */
  const GATED_PAGES_APP = {
    name: 'test-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] as const },
    languages: {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
        { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
      ],
    },
    pages: [
      { name: 'Home', path: '/', meta: { title: 'Home' }, components: [] },
      {
        name: 'Manifesto',
        path: '/manifesto',
        meta: { title: 'Manifesto' },
        components: [{ type: 'text' as const, element: 'h1' as const, content: 'Our manifesto' }],
      },
      {
        name: 'Vault',
        path: '/vault',
        access: ['admin'],
        meta: { title: 'Vault' },
        components: [{ type: 'text' as const, element: 'h1' as const, content: 'Vault' }],
      },
      {
        name: 'PrivateEn',
        path: '/en/private',
        access: ['admin'],
        meta: { title: 'Private' },
        components: [{ type: 'text' as const, element: 'h1' as const, content: 'Private EN' }],
      },
    ],
  }

  test(
    'APP-PAGES-PATH-031: a trailing-slash URL whose page is not anonymously readable stays a clean 404 with no Location',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An app mixing public and admin-gated pages, with auth configured
      await startServerWithSchema(GATED_PAGES_APP)

      // WHEN: An anonymous visitor probes the trailing-slash form of a gated page
      //       — once where the page resolves directly (`/vault`), once where it
      //       resolves only under a locale prefix (`/en/private`) — alongside a
      //       path that is declared nowhere at all
      const gatedDirect = await page.request.get('/vault/', { maxRedirects: 0 })
      const gatedPrefixed = await page.request.get('/en/private/', { maxRedirects: 0 })
      const undeclared = await page.request.get('/nope/', { maxRedirects: 0 })

      // THEN: All three answer identically — 404, no `Location`. A gated page's
      //       trailing-slash form must be INDISTINGUISHABLE from an undeclared
      //       one, or the redirect leaks the page's existence to a visitor the
      //       404 was written to keep in the dark (S1). Both resolution branches
      //       are asserted because both leak: `/vault/` reaches the `direct` half
      //       of the gate's disjunction and `/en/private/` the locale-prefixed
      //       half, so an implementation that gates only one still fails here.
      expect(gatedDirect.status()).toBe(404)
      expect(gatedDirect.headers()['location']).toBeUndefined()
      expect(gatedPrefixed.status()).toBe(404)
      expect(gatedPrefixed.headers()['location']).toBeUndefined()
      expect(undeclared.status()).toBe(404)
      expect(undeclared.headers()['location']).toBeUndefined()

      // AND: the public page in the SAME app still normalizes. This is the
      //      positive control, and without it every assertion above is satisfied
      //      by a normalizer that simply stopped working — the cheapest possible
      //      way to make a 404-only spec pass.
      const publicPage = await page.request.get('/manifesto/', { maxRedirects: 0 })
      expect(publicPage.status()).toBe(301)
      expect(new URL(publicPage.headers()['location']!, 'http://localhost').pathname).toBe(
        '/manifesto'
      )
    }
  )

  // ─── Merged @regression ─────────────────────────────────────────────

  /**
   * Regression for the trailing-slash normalization (APP-PAGES-PATH-021..030, DEC-079). Kept
   * SEPARATE from `APP-PAGES-ROUTING-REGRESSION`, which lives in the sibling
   * `page-paths-routing.spec.ts` and guards path declaration. It keeps the `-2` ordinal because
   * coverage of the `APP-PAGES-ROUTING-REGRESSION` family is checked COLLECTIVELY per FILE, and
   * renumbering it would rewrite an ID that DEC-079 and the user story both name.
   */
  test(
    'APP-PAGES-ROUTING-REGRESSION-2: trailing-slash URLs reach their canonical path without disturbing any existing route',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // ── Group 1: monolingual app — no i18n involved ────────
      await test.step('Setup: start a monolingual app with no languages block', async () => {
        await startServerWithSchema(NO_LANGUAGES_APP)
      })

      await test.step('APP-PAGES-PATH-021: a trailing-slash URL 301s to the slash-free path', async () => {
        const response = await page.request.get('/manifesto/', { maxRedirects: 0 })
        expect(response.status()).toBe(301)
        expect(new URL(response.headers()['location']!, 'http://localhost').pathname).toBe(
          '/manifesto'
        )
      })

      await test.step('APP-PAGES-PATH-025: a path with no trailing slash is served in place', async () => {
        const response = await page.request.get('/manifesto', { maxRedirects: 0 })
        expect(response.status()).toBe(200)
        expect(response.headers()['location']).toBeUndefined()
      })

      await test.step('APP-PAGES-PATH-026: a trailing-slash URL resolving to no page stays a clean 404', async () => {
        const response = await page.request.get('/nope/', { maxRedirects: 0 })
        expect(response.status()).toBe(404)
        expect(response.headers()['location']).toBeUndefined()
      })

      await test.step('APP-PAGES-PATH-027: reserved asset and API namespaces are never normalized', async () => {
        expect((await page.request.get('/assets/output.css', { maxRedirects: 0 })).status()).toBe(
          200
        )
        const assetWithSlash = await page.request.get('/assets/output.css/', { maxRedirects: 0 })
        expect(assetWithSlash.status()).toBe(404)
        expect(assetWithSlash.headers()['location']).toBeUndefined()
        const api = await page.request.get('/api/nope/', { maxRedirects: 0 })
        expect(api.status()).toBe(404)
        expect(api.headers()['location']).toBeUndefined()
      })

      await test.step('APP-PAGES-PATH-028: the redirect preserves the query string byte-identically', async () => {
        const response = await page.request.get('/manifesto/?utm_source=news%20letter&b=2&a=1', {
          maxRedirects: 0,
        })
        expect(response.headers()['location']).toBe('/manifesto?utm_source=news%20letter&b=2&a=1')
      })

      await test.step('APP-PAGES-PATH-029: repeated trailing slashes collapse in a single hop', async () => {
        const response = await page.request.get('/manifesto//', { maxRedirects: 0 })
        expect(response.status()).toBe(301)
        expect(response.headers()['location']!.endsWith('/')).toBe(false)
      })

      // ── Group 2: bilingual app — locale preservation and the root carve-out ─
      await test.step('Setup: start a bilingual app whose docs pages are locale-prefixed only', async () => {
        await startServerWithSchema(PREFIXED_DOCS_APP)
      })

      await test.step('APP-PAGES-PATH-022: a path resolving only under a prefix still normalizes', async () => {
        const response = await page.request.get('/docs/', { maxRedirects: 0 })
        expect(response.status()).toBe(301)
        expect(new URL(response.headers()['location']!, 'http://localhost').pathname).toBe('/docs')
      })

      await test.step('APP-PAGES-PATH-023: a locale-prefixed URL keeps the locale it arrived under', async () => {
        const response = await page.request.get('/fr/docs/', { maxRedirects: 0 })
        expect(response.status()).toBe(301)
        expect(new URL(response.headers()['location']!, 'http://localhost').pathname).toBe(
          '/fr/docs'
        )
      })

      await test.step('APP-PAGES-PATH-024: the bare language root keeps its slash and is served 200', async () => {
        const response = await page.request.get('/en/', { maxRedirects: 0 })
        expect(response.status()).toBe(200)
        expect(response.headers()['location']).toBeUndefined()
      })

      // ── Group 3: a page whose own config path carries the slash ────────────
      await test.step('Setup: start an app authoring a page path with a trailing slash', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            { name: 'Home', path: '/', meta: { lang: 'en-US', title: 'Home' }, components: [] },
            {
              name: 'Docs',
              path: '/docs/',
              meta: { lang: 'en-US', title: 'Docs' },
              components: [{ type: 'text', element: 'h1', content: 'Docs index' }],
            },
          ],
        })
      })

      await test.step('APP-PAGES-PATH-030: an authored trailing-slash path is served, not redirected', async () => {
        const response = await page.request.get('/docs/', { maxRedirects: 0 })
        expect(response.status()).toBe(200)
        expect(response.headers()['location']).toBeUndefined()
        expect(await response.text()).toContain('Docs index')
      })

      {
        await test.step('APP-PAGES-ROUTING-REGRESSION-3: trailing-slash normalization never discloses a page the visitor may not read — Setup: start an app mixing public and admin-gated pages', async () => {
          await startServerWithSchema(GATED_PAGES_APP, { freshDatabase: true })
        })

        await test.step('APP-PAGES-PATH-031: a gated page is indistinguishable from an undeclared one', async () => {
          for (const path of ['/vault/', '/en/private/', '/nope/']) {
            const response = await page.request.get(path, { maxRedirects: 0 })
            expect(response.status(), `${path} must answer 404`).toBe(404)
            expect(response.headers()['location'], `${path} must emit no Location`).toBeUndefined()
          }
        })

        await test.step('Control: the public page in the same app still normalizes', async () => {
          const response = await page.request.get('/manifesto/', { maxRedirects: 0 })
          expect(response.status()).toBe(301)
          expect(new URL(response.headers()['location']!, 'http://localhost').pathname).toBe(
            '/manifesto'
          )
        })
      }
    }
  )
})
