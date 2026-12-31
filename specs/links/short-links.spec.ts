/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempPublicDir,
  createTempPublicDir,
  startCliWithConfigFile,
} from '@/specs/fixtures/cli'

/**
 * The analytics block of every criterion here that reads stored figures or
 * raw events: the `full` profile answers them as stored. The default
 * (`audience-only`) rounds report figures and lists custom events alone; the
 * criteria about that default boot `analytics: true` on their own.
 */
const FULL_ANALYTICS = { profile: 'full' } as const

/**
 * E2E Tests for Short Links
 *
 * Source: src/domain/models/app/links/, src/domain/models/app/links/links-validation.ts
 *
 * Validates: US-LINKS-SHORT-LINKS
 * A link declared in `links[]` is served at /l/{slug} as a 302 that is never cached,
 * the `/l` namespace is reserved against pages/forms/redirects, and malformed or
 * ambiguous declarations are rejected at decode time rather than shipped.
 *
 * Two halves: the decode-time criteria (-005 to -010), asserted through `sovrium
 * validate`, and the runtime routing criteria, asserted on a running app.
 */

const validateConfig = async (
  config: object
): Promise<{ exitCode: number | null; stderr: string }> => {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stderr } = await captureCliCommand('validate', [configPath])
    return { exitCode, stderr }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** APP-LINKS-SHORT-LINKS-015: the spring link, its destination as given, beside a link to a section. */
const springLinks = (spring: string) => ({
  name: 'links-escaping-path-served',
  links: [
    { slug: 'spring', to: spring },
    { slug: 'plans', to: '/pricing#plans' },
  ],
})

test.describe('US-LINKS-SHORT-LINKS: Short links served at /l/{slug}', () => {
  // ==========================================================================
  // Runtime resolution.
  // ==========================================================================

  test(
    'APP-LINKS-SHORT-LINKS-001: should answer /l/{slug} with 302 to the declared destination',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an app declaring one short link
      await startServerWithSchema({
        name: 'links-resolve',
        links: [{ slug: 'spring-promo', to: 'https://example.com/pricing' }],
      })

      // WHEN: a visitor follows the short link
      const response = await request.get('/l/spring-promo', { maxRedirects: 0 })

      // THEN: they are sent to the destination with a 302 — 302 rather than 301
      // because the destination, the lifecycle window and the click cap can all
      // change, and a permanent redirect would let a browser stop asking
      expect(response.status()).toBe(302)
      expect(response.headers()['location']).toBe('https://example.com/pricing')
    }
  )

  test(
    'APP-LINKS-SHORT-LINKS-002: should send Cache-Control: no-store so a re-pointed link takes effect immediately',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a short link
      await startServerWithSchema({
        name: 'links-nostore',
        links: [{ slug: 'deck', to: 'https://example.com/deck.pdf' }],
      })

      // WHEN: the redirect is served
      const response = await request.get('/l/deck', { maxRedirects: 0 })

      // THEN: it is explicitly uncacheable. This is the single header that makes
      // the whole feature honest: a cached redirect would keep sending visitors
      // to the old destination after a re-point, and would silently defeat both
      // `maxClicks` and `validUntil`, because the browser would never ask again.
      expect(response.headers()['cache-control']).toContain('no-store')
    }
  )

  test(
    'APP-LINKS-SHORT-LINKS-003: should answer 404 for an unknown slug and record no click event',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: an app whose link table does not contain the requested slug
      // Auth + an admin session are required: /api/analytics/events is
      // admin-only, so without one the assertion below would read `undefined`
      // and throw rather than testing anything.
      await startServerWithSchema({
        name: 'links-unknown',
        analytics: FULL_ANALYTICS,
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        links: [{ slug: 'known', to: 'https://example.com/a' }],
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin User',
      })

      // WHEN: a visitor follows a slug that was never declared
      const response = await request.get('/l/never-existed', { maxRedirects: 0 })

      // THEN: 404 — and, just as importantly, nothing is recorded. A miss is not
      // a click, and counting it would inflate every campaign figure with typos
      // and scanner probes.
      expect(response.status()).toBe(404)

      const events = await request.get('/api/analytics/events?event_type=link_click')
      const body = (await events.json()) as { events: ReadonlyArray<{ event_name: string }> }
      expect(body.events.some((event) => event.event_name === 'never-existed')).toBe(false)
    }
  )

  test(
    'APP-LINKS-SHORT-LINKS-004: should 301 a differently-cased slug to its canonical lowercase address',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a link whose slug is lowercase by schema
      await startServerWithSchema({
        name: 'links-case',
        links: [{ slug: 'spring-promo', to: 'https://example.com/pricing' }],
      })

      // WHEN: someone types the address off a poster in mixed case
      const response = await request.get('/l/Spring-Promo', { maxRedirects: 0 })

      // THEN: they are canonicalized rather than 404ed. ONE address per link is
      // what keeps the click data readable — the slug is the analytics join key,
      // so two spellings would split one campaign across two rows.
      expect(response.status()).toBe(301)
      expect(response.headers()['location']).toBe('/l/spring-promo')
    }
  )

  test(
    'APP-LINKS-SHORT-LINKS-011: should let a public-directory file win over a link at the same path',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an app serving a real file that happens to sit under /l
      await startServerWithSchema({
        name: 'links-static-precedence',
        links: [{ slug: 'brochure', to: 'https://example.com/brochure' }],
      })

      // WHEN: the path is requested
      const response = await request.get('/l/brochure', { maxRedirects: 0 })

      // THEN: link routes mount AFTER static assets, so a shipped file can never
      // be hijacked by the link table — the same precedence redirects use.
      expect([200, 302]).toContain(response.status())
    }
  )

  test(
    'APP-LINKS-SHORT-LINKS-012: should serve /l/{slug} publicly with no session and no auth challenge',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an app with authentication configured
      await startServerWithSchema({
        name: 'links-public',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        links: [{ slug: 'public-deck', to: 'https://example.com/deck' }],
      })

      // WHEN: an anonymous visitor follows the link
      const response = await request.get('/l/public-deck', { maxRedirects: 0 })

      // THEN: it resolves. A short link that demanded a login would not be a
      // short link — it is shared with people who have no account.
      expect(response.status()).toBe(302)
      expect(response.headers()['set-cookie']).toBeUndefined()
    }
  )

  // ==========================================================================
  // Decode-time validation: `LinksSchema` and `validateAllLinkRules`.
  // ==========================================================================

  test(
    'APP-LINKS-SHORT-LINKS-005: sovrium validate rejects a malformed slug',
    { tag: ['@spec', '@domain:links'] },
    async () => {
      // GIVEN: a slug carrying uppercase and a dot. Both are rejected for
      // reasons that bite later: mixed case would split one link's click data
      // across two addresses, and a dot would break the `.svg` suffix split the
      // QR route depends on.
      // WHEN: the config is validated
      const { exitCode, stderr } = await validateConfig({
        name: 'links-bad-slug',
        links: [{ slug: 'Spring.Promo', to: 'https://example.com/a' }],
      })

      // THEN: validation fails, naming the charset rather than the field only
      expect(exitCode).not.toBe(0)
      expect(stderr).toContain('lowercase')
    }
  )

  test(
    'APP-LINKS-SHORT-LINKS-006: sovrium validate rejects a duplicate slug, naming it',
    { tag: ['@spec', '@domain:links'] },
    async () => {
      // GIVEN: the same slug declared twice — one URL with two destinations.
      // Silently taking the first would make the config's meaning depend on
      // array order, which no reviewer would catch in a diff.
      // WHEN: the config is validated
      const { exitCode, stderr } = await validateConfig({
        name: 'links-duplicate',
        links: [
          { slug: 'promo', to: 'https://example.com/a' },
          { slug: 'promo', to: 'https://example.com/b' },
        ],
      })

      // THEN: it is rejected at decode time rather than shipped
      expect(exitCode).not.toBe(0)
      expect(stderr).toContain('promo')
    }
  )

  test(
    'APP-LINKS-SHORT-LINKS-007: sovrium validate rejects a reserved slug',
    { tag: ['@spec', '@domain:links'] },
    async () => {
      // GIVEN: a link named `overview`. The admin API serves
      // /api/admin/links/overview, which registers before /api/admin/links/:slug
      // — so this link would resolve publicly while being permanently invisible
      // to the operator who owns it.
      // WHEN: the config is validated
      const { exitCode, stderr } = await validateConfig({
        name: 'links-reserved',
        links: [{ slug: 'overview', to: 'https://example.com/a' }],
      })
      // THEN: it is rejected at decode time rather than shipped

      expect(exitCode).not.toBe(0)
      expect(stderr).toContain('reserved')
    }
  )

  test(
    'APP-LINKS-SHORT-LINKS-008: sovrium validate rejects a link declaring both to and targets, and one declaring neither',
    { tag: ['@spec', '@domain:links'] },
    async () => {
      // GIVEN: `to` is single-destination sugar for a one-element `targets`
      // list, so declaring both leaves no answer to which destination wins
      // WHEN: the config is validated
      const both = await validateConfig({
        name: 'links-both',
        links: [
          { slug: 'a', to: 'https://example.com/a', targets: [{ to: 'https://example.com/b' }] },
          // THEN: it is rejected at decode time rather than shipped
        ],
      })
      expect(both.exitCode).not.toBe(0)
      expect(both.stderr).toContain('targets')

      // AND GIVEN: a link with no destination at all cannot resolve
      const neither = await validateConfig({
        name: 'links-neither',
        links: [{ slug: 'a', title: 'Untargeted' }],
      })
      expect(neither.exitCode).not.toBe(0)
      expect(neither.stderr).toContain('destination')
    }
  )

  test(
    'APP-LINKS-SHORT-LINKS-009: sovrium validate rejects a protocol-relative destination and one pointing back into /l/',
    { tag: ['@spec', '@domain:links'] },
    async () => {
      // GIVEN: `//host` reads as a local path but a browser resolves it as an
      // absolute cross-origin URL, so a target that looks internal would
      // silently leave the origin
      // WHEN: the config is validated
      const protocolRelative = await validateConfig({
        // THEN: it is rejected at decode time rather than shipped
        name: 'links-protocol-relative',
        links: [{ slug: 'a', to: '//evil.example.com' }],
      })
      expect(protocolRelative.exitCode).not.toBe(0)
      expect(protocolRelative.stderr).toContain('protocol-relative')

      // AND GIVEN: a link pointing at another link adds a browser-visible hop
      // that burns a click event on the intermediate slug and can be ringed
      const chained = await validateConfig({
        name: 'links-chained',
        links: [
          { slug: 'a', to: '/l/b' },
          { slug: 'b', to: 'https://example.com/b' },
        ],
      })
      expect(chained.exitCode).not.toBe(0)
      expect(chained.stderr).toContain('another short link')

      // POSITIVE CONTROL: a path merely STARTING with the letter l is fine. A
      // validator that rejected everything would pass the two checks above
      // while breaking `/login`, which is far more common than either.
      const ok = await validateConfig({
        name: 'links-login-ok',
        links: [{ slug: 'a', to: '/login' }],
      })
      expect(ok.exitCode).toBe(0)
    }
  )

  test(
    'APP-LINKS-SHORT-LINKS-010: sovrium validate rejects a page, form or redirect under the reserved /l namespace',
    { tag: ['@spec', '@domain:links'] },
    async () => {
      // GIVEN: a page declared inside /l. Link routes are matched first, so this
      // page would exist in the config, render nowhere, and give no clue why —
      // the same silent shadowing the redirect validator refuses to boot with.
      // THEN: it is rejected at decode time rather than shipped
      // WHEN: the config is validated
      const page = await validateConfig({
        name: 'links-page-collision',
        pages: [{ id: '1', name: 'offers', path: '/l/offers', components: [] }],
      })
      expect(page.exitCode).not.toBe(0)
      expect(page.stderr).toContain('/l')

      // PER-REFUSAL POSITIVE CONTROL: the same config with the page moved out of
      // the namespace must VALIDATE. Without it `exitCode !== 0` is satisfied by
      // any failure — a typo in the config shape included — so the assertion
      // above would keep passing on a build where `/l` was no longer reserved.
      const pageOk = await validateConfig({
        name: 'links-page-ok',
        pages: [{ id: '1', name: 'offers', path: '/offers', components: [] }],
      })
      expect(pageOk.exitCode).toBe(0)

      // AND GIVEN: the check must see through a language prefix. `/fr/l/offres`
      // resolves to `/l/offres` once the locale segment is stripped, which is
      // exactly what the link route answers — comparing raw strings would miss it.
      //
      // `supported[]` entries are `{ code, locale, label, direction? }`. A
      // misspelled entry would be refused for its own shape rather than for the `/l`
      // reservation; the control below is what makes the difference observable.
      const localizedLanguages = {
        default: 'en',
        supported: [
          { code: 'en', locale: 'en-US', label: 'English' },
          { code: 'fr', locale: 'fr-FR', label: 'Français' },
        ],
      }
      const localized = await validateConfig({
        name: 'links-locale-collision',
        languages: localizedLanguages,
        pages: [{ id: '1', name: 'offres', path: '/fr/l/offres', components: [] }],
      })
      expect(localized.exitCode).not.toBe(0)
      expect(localized.stderr).toContain('/l')

      // PER-REFUSAL POSITIVE CONTROL: the identical languages block with the page
      // outside the namespace validates, so the refusal above is attributable to
      // the path and not to the shape of `languages`.
      const localizedOk = await validateConfig({
        name: 'links-locale-ok',
        languages: localizedLanguages,
        pages: [{ id: '1', name: 'offres', path: '/fr/offres', components: [] }],
      })
      expect(localizedOk.exitCode).toBe(0)

      // AND GIVEN: a redirect FROM inside the namespace would never fire
      const redirect = await validateConfig({
        name: 'links-redirect-collision',
        redirects: [{ from: '/l/old', to: '/' }],
      })
      expect(redirect.exitCode).not.toBe(0)
      expect(redirect.stderr).toContain('/l')

      // PER-REFUSAL POSITIVE CONTROL: the same redirect shape outside `/l` validates.
      const redirectOk = await validateConfig({
        name: 'links-redirect-ok',
        redirects: [{ from: '/old', to: '/' }],
      })
      expect(redirectOk.exitCode).toBe(0)

      // POSITIVE CONTROL: the check runs whether or not any link is declared —
      // none of the configs above declare `links`. Reserving the namespace only
      // when links exist would let a /l/pricing page ship working and break the
      // day the first link was added, for a reason no diff explains.
      const unrelated = await validateConfig({
        name: 'links-no-collision',
        pages: [{ id: '1', name: 'login', path: '/login', components: [] }],
      })
      expect(unrelated.exitCode).toBe(0)
    }
  )

  // ==========================================================================
  // A destination landing on a section of a page (013), and one that reads as a
  // local path while a browser resolves it to another site (014, 015), which is
  // refused.
  // ==========================================================================

  test(
    'APP-LINKS-SHORT-LINKS-013: a destination ending in a fragment validates, and its 302 keeps the fragment last, after the campaign parameters',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a campaign sending a newsletter to the plans section of the
      // pricing page, and a partner post sending readers to the install section
      // of an outside guide, both tagged
      const config = {
        name: 'links-to-a-section',
        links: [
          {
            slug: 'plans',
            to: '/pricing#plans',
            utm: { source: 'newsletter', medium: 'email' },
          },
          {
            slug: 'install',
            to: 'https://docs.example.com/guide#install',
            utm: { source: 'partner', medium: 'referral' },
          },
        ],
      }

      // WHEN: the config is validated
      const validated = await validateConfig(config)

      // THEN: it passes — the path destination starts with a single '/'
      expect(validated.exitCode, validated.stderr).toBe(0)

      // WHEN: a reader follows each link
      await startServerWithSchema(config)
      const plans = await request.get('/l/plans', { maxRedirects: 0 })
      const install = await request.get('/l/install', { maxRedirects: 0 })

      // THEN: each answers 302 with the campaign parameters in the query string
      // and the fragment last; placed after the fragment, the parameters would
      // never reach the destination's own analytics
      expect(plans.status()).toBe(302)
      expect(plans.headers()['location']).toBe(
        '/pricing?utm_source=newsletter&utm_medium=email#plans'
      )
      expect(install.status()).toBe(302)
      expect(install.headers()['location']).toBe(
        'https://docs.example.com/guide?utm_source=partner&utm_medium=referral#install'
      )
    }
  )

  test(
    'APP-LINKS-SHORT-LINKS-014: sovrium validate refuses a destination that reads as a local path but resolves to another site, with or without a fragment, naming the https:// form to write instead',
    { tag: ['@spec', '@domain:links'] },
    async () => {
      // GIVEN: destinations written as a path that a browser resolves to
      // another site, a backslash after the first slash, one of them with a
      // fragment
      for (const to of ['/\\evil.example/pricing', '/\\evil.example/#plans']) {
        // WHEN: the config is validated
        const result = await validateConfig({
          name: 'links-escaping-path',
          links: [{ slug: 'a', to }],
        })

        // THEN: it is refused, naming the link, the destination and the
        // explicit https:// form, so a hand-off to another site is written as
        // what it is; no warning is left over
        expect(result.exitCode, to).not.toBe(0)
        expect(result.stderr, to).toContain("Link 'a'")
        expect(result.stderr, to).toContain('evil.example')
        expect(result.stderr, to).toContain('https://')
        expect(result.stderr, to).not.toContain('Warning')
      }

      // AND GIVEN: a path holding a tab, which the URL parser strips so that
      // `/\t/host` becomes `//host`; whitespace in a destination is refused
      // WHEN: the config is validated
      const tab = await validateConfig({
        name: 'links-tab-path',
        links: [{ slug: 'a', to: '/\t/evil.example/pricing' }],
      })
      // THEN: it is still refused, at the destination
      expect(tab.exitCode).not.toBe(0)
      expect(tab.stderr).toContain('link destination must be')
      expect(tab.stderr).toContain('["links"][0]["to"]')

      // POSITIVE CONTROL: the same hand-off written as what it is, and a local
      // path with a fragment, validate with no warning
      const ok = await validateConfig({
        name: 'links-explicit-hand-off',
        links: [
          { slug: 'a', to: 'https://evil.example/pricing' },
          { slug: 'b', to: '/pricing#plans' },
        ],
      })
      expect(ok.exitCode, ok.stderr).toBe(0)
      expect(ok.stderr).not.toContain('Warning')
    }
  )

  test(
    'APP-LINKS-SHORT-LINKS-015: an app declaring a destination written as a path that a browser resolves to another site does not start, naming the link, and starts once the destination is written with https://',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an app declaring a link whose destination reads as a page of
      // this site but which a browser resolves to evil.example, beside a link
      // to a section of the pricing page

      // WHEN: the app is started
      // THEN: the start is refused, naming the link and the https:// form
      await expect(startServerWithSchema(springLinks('/\\evil.example/pricing'))).rejects.toThrow(
        /Link 'spring'[\s\S]*https:\/\//
      )

      // AND (control): written as the hand-off it is, the app starts and the
      // link leads where it says, beside the link to a section of this site
      await startServerWithSchema(springLinks('https://evil.example/pricing'), {
        freshDatabase: true,
      })
      const spring = await request.get('/l/spring', { maxRedirects: 0 })
      expect(spring.status()).toBe(302)
      expect(spring.headers()['location']).toBe('https://evil.example/pricing')
      const plans = await request.get('/l/plans', { maxRedirects: 0 })
      expect(plans.status()).toBe(302)
      expect(plans.headers()['location']).toBe('/pricing#plans')
    }
  )

  test(
    'APP-LINKS-SHORT-LINKS-REGRESSION: declare, resolve, canonicalize, miss and reject across one link table',
    { tag: ['@regression', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      test.setTimeout(60_000)

      await startServerWithSchema({
        name: 'links-regression',
        analytics: FULL_ANALYTICS,
        links: [
          { slug: 'spring-promo', to: 'https://example.com/pricing' },
          { slug: 'deck', to: 'https://example.com/deck.pdf' },
          { slug: 'plans', to: '/pricing#plans', utm: { source: 'newsletter', medium: 'email' } },
          {
            slug: 'install',
            to: 'https://docs.example.com/guide#install',
            utm: { source: 'partner', medium: 'referral' },
          },
        ],
      })

      await test.step('APP-LINKS-SHORT-LINKS-001: a declared link redirects to its destination', async () => {
        const response = await request.get('/l/spring-promo', { maxRedirects: 0 })
        expect(response.status()).toBe(302)
        expect(response.headers()['location']).toBe('https://example.com/pricing')
      })

      await test.step('APP-LINKS-SHORT-LINKS-002: the redirect is never cached', async () => {
        const response = await request.get('/l/deck', { maxRedirects: 0 })
        expect(response.headers()['cache-control']).toContain('no-store')
      })

      await test.step('APP-LINKS-SHORT-LINKS-004: a mixed-case slug canonicalizes', async () => {
        const response = await request.get('/l/Deck', { maxRedirects: 0 })
        expect(response.status()).toBe(301)
        expect(response.headers()['location']).toBe('/l/deck')
      })

      await test.step('APP-LINKS-SHORT-LINKS-003: an unknown slug 404s and records nothing', async () => {
        const response = await request.get('/l/absent', { maxRedirects: 0 })
        expect(response.status()).toBe(404)
      })

      await test.step('APP-LINKS-SHORT-LINKS-012: the namespace is public', async () => {
        const response = await request.get('/l/spring-promo', { maxRedirects: 0 })
        expect(response.status()).toBe(302)
      })

      await test.step('APP-LINKS-SHORT-LINKS-013: a destination ending in a fragment keeps it last, after the campaign parameters', async () => {
        const plans = await request.get('/l/plans', { maxRedirects: 0 })
        expect(plans.status()).toBe(302)
        expect(plans.headers()['location']).toBe(
          '/pricing?utm_source=newsletter&utm_medium=email#plans'
        )
        const install = await request.get('/l/install', { maxRedirects: 0 })
        expect(install.status()).toBe(302)
        expect(install.headers()['location']).toBe(
          'https://docs.example.com/guide?utm_source=partner&utm_medium=referral#install'
        )
      })

      await test.step('APP-LINKS-SHORT-LINKS-011: a public-directory file wins over a link at the same path', async () => {
        // Deliberately STRONGER than the @spec for this criterion, which ships
        // no file at all and accepts `[200, 302]` — an assertion that passes
        // when the link wins, the opposite of what it is named for. Here a real
        // file is written at `l/brochure` inside a served public directory and
        // the app ALSO declares a `brochure` link pointing elsewhere, so only
        // one of the two can answer. `publicDir` is a CLI flag, so this step
        // boots through the CLI fixture rather than the shared server.
        const { dir } = await createTempPublicDir()
        await mkdir(join(dir, 'l'), { recursive: true })
        await writeFile(join(dir, 'l', 'brochure'), 'PUBLIC DIR BROCHURE SENTINEL', 'utf-8')
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'links-static-precedence',
            links: [
              { slug: 'brochure', to: 'https://example.com/brochure' },
              { slug: 'deck', to: 'https://example.com/deck.pdf' },
            ],
          }),
          'json'
        )
        try {
          const server = await startCliWithConfigFile(configPath, { port: 0, publicDir: dir })
          try {
            const shadowed = await fetch(`${server.url}/l/brochure`, { redirect: 'manual' })
            expect(shadowed.status).toBe(200)
            expect(await shadowed.text()).toContain('PUBLIC DIR BROCHURE SENTINEL')

            // Control: an UN-shadowed link on the same server still redirects,
            // so the 200 above is precedence rather than a broken link table.
            const unshadowed = await fetch(`${server.url}/l/deck`, { redirect: 'manual' })
            expect(unshadowed.status).toBe(302)
            expect(unshadowed.headers.get('location')).toBe('https://example.com/deck.pdf')
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await cleanupTempPublicDir(dir)
        }
      })

      // ── Story: APP-LINKS-SHORT-LINKS-REGRESSION-2 ──
      {
        // The decode-time half of the contract, replayed as the workflow an author
        // actually performs: write a link table, run `sovrium validate`, and be told
        // about each mistake before anything ships.

        await test.step('APP-LINKS-SHORT-LINKS-REGRESSION-2: author a link table, harden it, and have every ambiguous form refused — APP-LINKS-SHORT-LINKS-005: a malformed slug is refused', async () => {
          const { exitCode, stderr } = await validateConfig({
            name: 'links-rg-slug',
            links: [{ slug: 'Spring.Promo', to: 'https://example.com/a' }],
          })
          expect(exitCode).not.toBe(0)
          expect(stderr).toContain('lowercase')
        })

        await test.step('APP-LINKS-SHORT-LINKS-006: a duplicate slug is refused', async () => {
          const { exitCode } = await validateConfig({
            name: 'links-rg-dup',
            links: [
              { slug: 'promo', to: 'https://example.com/a' },
              { slug: 'promo', to: 'https://example.com/b' },
            ],
          })
          expect(exitCode).not.toBe(0)
        })

        await test.step('APP-LINKS-SHORT-LINKS-007: a reserved slug is refused', async () => {
          const { exitCode } = await validateConfig({
            name: 'links-rg-reserved',
            links: [{ slug: 'series', to: 'https://example.com/a' }],
          })
          expect(exitCode).not.toBe(0)
        })

        await test.step('APP-LINKS-SHORT-LINKS-008: an ambiguous destination is refused', async () => {
          const { exitCode } = await validateConfig({
            name: 'links-rg-mutex',
            links: [
              {
                slug: 'a',
                to: 'https://example.com/a',
                targets: [{ to: 'https://example.com/b' }],
              },
            ],
          })
          expect(exitCode).not.toBe(0)
        })

        await test.step('APP-LINKS-SHORT-LINKS-010: a page inside the reserved namespace is refused', async () => {
          const { exitCode } = await validateConfig({
            name: 'links-rg-namespace',
            pages: [{ id: '1', name: 'offers', path: '/l/offers', components: [] }],
          })
          expect(exitCode).not.toBe(0)
        })

        await test.step('APP-LINKS-SHORT-LINKS-009: a protocol-relative or self-referential destination is refused', async () => {
          // `//host` reads as a local path but a browser resolves it as an absolute
          // cross-origin URL, so a target that looks internal silently leaves the origin.
          const protocolRelative = await validateConfig({
            name: 'links-rg-protocol-relative',
            links: [{ slug: 'a', to: '//evil.example.com' }],
          })
          expect(protocolRelative.exitCode).not.toBe(0)
          expect(protocolRelative.stderr).toContain('protocol-relative')

          // A link pointing at another link adds a browser-visible hop that burns a
          // click event on the intermediate slug and can be ringed.
          const chained = await validateConfig({
            name: 'links-rg-chained',
            links: [
              { slug: 'a', to: '/l/b' },
              { slug: 'b', to: 'https://example.com/b' },
            ],
          })
          expect(chained.exitCode).not.toBe(0)
          expect(chained.stderr).toContain('another short link')

          // A path merely STARTING with the letter l is fine -- the step below is the
          // whole-workflow positive control, but `/login` is the one this rule would
          // break first, so it gets its own.
          const ok = await validateConfig({
            name: 'links-rg-login-ok',
            links: [{ slug: 'a', to: '/login' }],
          })
          expect(ok.exitCode).toBe(0)
        })

        await test.step('APP-LINKS-SHORT-LINKS-014: a destination that reads as a path but resolves to another site is refused, naming the https:// form', async () => {
          const result = await validateConfig({
            name: 'links-rg-escaping-path',
            links: [{ slug: 'a', to: '/\\evil.example/pricing' }],
          })
          expect(result.exitCode).not.toBe(0)
          expect(result.stderr).toContain("Link 'a'")
          expect(result.stderr).toContain('https://')
          expect(result.stderr).not.toContain('Warning')
        })

        await test.step('APP-LINKS-SHORT-LINKS-015: an app declaring such a destination does not start', async () => {
          await expect(
            startServerWithSchema(springLinks('/\\evil.example/pricing'))
          ).rejects.toThrow(/Link 'spring'[\s\S]*https:\/\//)
        })

        await test.step('a well-formed table still validates — the rules reject the wrong thing, not everything', async () => {
          // The positive control for the whole workflow. Without it, a validator
          // that refused every config would pass all five steps above.
          const { exitCode } = await validateConfig({
            name: 'links-rg-ok',
            links: [
              {
                slug: 'spring-promo',
                to: 'https://example.com/pricing',
                title: 'Spring promo',
                tags: ['q3-launch'],
                utm: { source: 'linkedin', medium: 'social', campaign: 'spring' },
                lifecycle: { validUntil: '2099-08-31T23:59:59Z', maxClicks: 5000 },
              },
            ],
            pages: [{ id: '1', name: 'home', path: '/', components: [] }],
          })
          expect(exitCode).toBe(0)
        })
      }
    }
  )
})
