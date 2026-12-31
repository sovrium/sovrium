/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  test,
  expect,
  createTempConfigFile,
  cleanupTempConfigFile,
  createTempPublicDir,
  cleanupTempPublicDir,
  startCliWithConfigFile,
} from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import type { AppEncoded } from '@/domain/models/app'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for URL redirects (`app.redirects`).
 *
 * User Story: US-PAGES-REDIRECTS
 * Schema: src/domain/models/app/redirects/index.ts
 *
 * `redirects` retires a path without 404ing it: `access.redirectTo` covers auth denial and
 * `forms.onSuccess` covers post-submit. These specs pin the four decisions that make the block
 * safe: locale-aware matching (a French visitor never lands on the English replacement), mount
 * order (a real static file always wins), one-hop resolution, and decode-time rejection of the loop
 * and shadowing shapes.
 *
 * Redirect statuses are asserted with `{ maxRedirects: 0 }` — written explicitly
 * at every call site even though the fixture defaults to it — because following
 * the chain would observe the final 200 instead of the 3xx under test.
 */

const homePage = {
  id: '1',
  name: 'home',
  path: '/',
  components: [{ type: 'text', element: 'h1', content: 'Own the software your company runs on' }],
} as const

const partnerPage = {
  id: '2',
  name: 'partner',
  path: '/partner',
  components: [{ type: 'text', element: 'h1', content: 'Partner programme' }],
} as const

/** A bilingual `languages` block of a public website. */
const bilingual = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
  ],
} as const

/** The `Location` a path answers with, read without following it. */
const locationOf = async (page: Page, path: string): Promise<string | undefined> =>
  (await page.request.get(path, { maxRedirects: 0 })).headers()['location']

test.describe('US-PAGES-REDIRECTS: Retire a URL without breaking its inbound links', () => {
  // ==========================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ==========================================================================

  test(
    'APP-PAGES-REDIRECTS-001: a retired path answers 301 with Location set to the target',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app whose /products/platform page has been retired into the
      // homepage, with a redirect declared in its place
      const config = {
        name: 'redirects-basic',
        redirects: [{ from: '/products/platform', to: '/' }],
        pages: [homePage, partnerPage],
      } as unknown as AppEncoded
      await startServerWithSchema(config)

      // WHEN: the retired URL is requested
      const response = await page.request.get('/products/platform', { maxRedirects: 0 })

      // THEN: it permanently redirects to the replacement — 301 so a search
      // engine consolidates the old URL's ranking onto the new one
      expect(response.status()).toBe(301)
      expect(response.headers()['location']).toBe('/')
    }
  )

  test(
    'APP-PAGES-REDIRECTS-002: an explicit status is honoured instead of the 301 default',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app declaring one default-status rule and one explicit 302
      const config = {
        name: 'redirects-status',
        redirects: [
          { from: '/products/platform', to: '/' },
          { from: '/login', to: '/_admin/login', status: 302 },
        ],
        pages: [homePage],
      } as unknown as AppEncoded
      await startServerWithSchema(config)

      // WHEN: both retired URLs are requested
      const explicit = await page.request.get('/login', { maxRedirects: 0 })
      const defaulted = await page.request.get('/products/platform', { maxRedirects: 0 })

      // THEN: the explicit rule answers 302 (temporary — the console login is a
      // move, not a retirement) while the rule without a status stays 301
      expect(explicit.status()).toBe(302)
      expect(explicit.headers()['location']).toBe('/_admin/login')
      expect(defaulted.status()).toBe(301)
    }
  )

  test(
    'APP-PAGES-REDIRECTS-003: a locale-agnostic from matches locale-prefixed variants and preserves the locale',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bilingual app. Its pages are declared locale-agnostically, so
      // the router serves each at /path, /en/path and /fr/path — and the
      // retired URL was reachable at all three.
      const config = {
        name: 'redirects-locale',
        languages: bilingual,
        redirects: [{ from: '/products/platform', to: '/' }],
        pages: [homePage],
      } as unknown as AppEncoded
      await startServerWithSchema(config)

      // WHEN: the retired URL is requested bare and under each locale prefix
      const bare = await page.request.get('/products/platform', { maxRedirects: 0 })
      const english = await page.request.get('/en/products/platform', { maxRedirects: 0 })
      const french = await page.request.get('/fr/products/platform', { maxRedirects: 0 })

      // THEN: all three redirect, and each keeps the visitor in the language
      // they arrived in. A French visitor landing on the English homepage would
      // be the single worst failure mode of this feature.
      expect(bare.status()).toBe(301)
      expect(bare.headers()['location']).toBe('/')

      expect(english.status()).toBe(301)
      expect(english.headers()['location']).toBe('/en/')

      expect(french.status()).toBe(301)
      expect(french.headers()['location']).toBe('/fr/')
    }
  )

  test(
    'APP-PAGES-REDIRECTS-004: a from carrying a language prefix matches that locale only',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bilingual app retiring a URL that only ever existed in French
      // (the French marketing site had /produits; the English one never did)
      const config = {
        name: 'redirects-locale-scoped',
        languages: bilingual,
        redirects: [{ from: '/fr/produits', to: '/fr/' }],
        pages: [homePage],
      } as unknown as AppEncoded
      await startServerWithSchema(config)

      // WHEN: the French path and its English/bare counterparts are requested
      const french = await page.request.get('/fr/produits', { maxRedirects: 0 })
      const english = await page.request.get('/en/produits', { maxRedirects: 0 })
      const bare = await page.request.get('/produits', { maxRedirects: 0 })

      // THEN: only the declared French path redirects — a locale-qualified rule
      // is literal, so it never invents an English URL that never existed
      expect(french.status()).toBe(301)
      expect(french.headers()['location']).toBe('/fr/')

      expect(english.status()).toBe(404)
      expect(bare.status()).toBe(404)
    }
  )

  test(
    'APP-PAGES-REDIRECTS-005: a public-directory file wins over a redirect declared at the same path',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: an app serving a real install script from its public directory,
      // AND a redirect mistakenly declared at that same path. This is the
      // load-bearing case: `curl -fsSL https://example.com/install | sh` is a
      // product's primary install path and a config edit must not be able to
      // break it.
      const { dir } = await createTempPublicDir()
      const installScript = '#!/bin/sh\nset -e\necho "installing sovrium"\n'
      await writeFile(join(dir, 'install'), installScript, 'utf-8')

      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'redirects-static-precedence',
          redirects: [{ from: '/install', to: '/docs/installation' }],
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              components: [{ type: 'text', element: 'h1', content: 'Home' }],
            },
          ],
        }),
        'json'
      )

      try {
        const server = await startCliWithConfigFile(configPath, { port: 0, publicDir: dir })

        try {
          // WHEN: the install path is requested without following redirects
          const response = await fetch(`${server.url}/install`, { redirect: 'manual' })
          const body = await response.text()

          // THEN: the real shell script is served, not a redirect. Redirects
          // mount AFTER the public-directory route precisely so a rule can
          // never hijack a shipped asset.
          expect(response.status).toBe(200)
          expect(body).toBe(installScript)
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempPublicDir(dir)
      }
    }
  )

  test(
    'APP-PAGES-REDIRECTS-006: the incoming query string is preserved onto the target',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app with a retired URL that is still linked from a newsletter
      // campaign carrying UTM parameters
      const config = {
        name: 'redirects-query',
        redirects: [{ from: '/products/platform', to: '/' }],
        pages: [homePage],
      } as unknown as AppEncoded
      await startServerWithSchema(config)

      // WHEN: the retired URL is requested with campaign parameters attached
      const response = await page.request.get(
        '/products/platform?utm_source=newsletter&utm_campaign=launch',
        { maxRedirects: 0 }
      )

      // THEN: the parameters survive onto the replacement, so attribution is
      // not lost the day the URL moves
      expect(response.status()).toBe(301)
      expect(response.headers()['location']).toBe('/?utm_source=newsletter&utm_campaign=launch')
    }
  )

  test(
    'APP-PAGES-REDIRECTS-007: an absolute http(s) target is used verbatim',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bilingual app handing a retired path off to another origin
      // (the status page moved to a hosted provider)
      const config = {
        name: 'redirects-absolute',
        languages: bilingual,
        redirects: [{ from: '/status', to: 'https://status.example.com/sovrium' }],
        pages: [homePage],
      } as unknown as AppEncoded
      await startServerWithSchema(config)

      // WHEN: the retired path is requested bare and under a locale prefix
      const bare = await page.request.get('/status', { maxRedirects: 0 })
      const french = await page.request.get('/fr/status', { maxRedirects: 0 })

      // THEN: both send the visitor to the absolute URL exactly as authored —
      // the target leaves the app, so there is no locale to carry onto it
      expect(bare.status()).toBe(301)
      expect(bare.headers()['location']).toBe('https://status.example.com/sovrium')

      expect(french.status()).toBe(301)
      expect(french.headers()['location']).toBe('https://status.example.com/sovrium')
    }
  )

  test(
    'APP-PAGES-REDIRECTS-008: resolution is one hop and a chained target is not followed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app that moved a page twice over two restructures, leaving a
      // chain of two rules pointing at the surviving page
      const config = {
        name: 'redirects-one-hop',
        redirects: [
          { from: '/products/platform', to: '/platform' },
          { from: '/platform', to: '/' },
        ],
        pages: [homePage],
      } as unknown as AppEncoded
      await startServerWithSchema(config)

      // WHEN: the oldest URL in the chain is requested
      const response = await page.request.get('/products/platform', { maxRedirects: 0 })

      // THEN: Location is literally what was authored — the server resolves ONE
      // hop and never re-matches the target, so the response is predictable
      // from reading the config alone
      expect(response.status()).toBe(301)
      expect(response.headers()['location']).toBe('/platform')

      // AND: the second rule still answers on its own, so the visitor reaches
      // the surviving page after the browser follows the chain
      const second = await page.request.get('/platform', { maxRedirects: 0 })
      expect(second.status()).toBe(301)
      expect(second.headers()['location']).toBe('/')
    }
  )

  test(
    'APP-PAGES-REDIRECTS-009: paths with no matching rule are untouched',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app with exactly one redirect and two live pages
      const config = {
        name: 'redirects-no-match',
        redirects: [{ from: '/products/platform', to: '/' }],
        pages: [homePage, partnerPage],
      } as unknown as AppEncoded
      await startServerWithSchema(config)

      // WHEN: a live page and an undeclared path are requested
      const live = await page.request.get('/partner', { maxRedirects: 0 })
      const missing = await page.request.get('/never-existed', { maxRedirects: 0 })

      // THEN: the live page still renders and the unknown path still 404s —
      // the redirect table answers only the paths it declares, and never
      // becomes a catch-all that swallows ordinary routing
      expect(live.status()).toBe(200)
      expect(await live.text()).toContain('Partner programme')

      expect(missing.status()).toBe(404)
    }
  )

  // ==========================================================================
  // The three validation specs below cover the decode-time rules, which ship with the schema itself
  // (`RedirectsSchema` filters plus `validateAllRedirectRules`), so `sovrium validate` rejects
  // these configs.
  // ==========================================================================

  test(
    'APP-PAGES-REDIRECTS-010: sovrium validate rejects a redirect cycle',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a config where two restructures crossed over, leaving A pointing
      // at B and B pointing back at A. One-hop resolution stops the SERVER
      // looping, but the browser would bounce between the two forever.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'redirects-cycle',
          redirects: [
            { from: '/platform', to: '/products/platform' },
            { from: '/products/platform', to: '/platform' },
          ],
        }),
        'json'
      )

      try {
        // WHEN: the config is validated
        const { exitCode, stderr } = await captureCliCommand('validate', [configPath])

        // THEN: validation fails, naming the cycle rather than shipping a
        // config that traps every visitor who follows the old link
        expect(exitCode).not.toBe(0)
        expect(stderr).toContain('cycle')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-PAGES-REDIRECTS-011: sovrium validate rejects a from that shadows a declared page',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a config where a redirect was added but the page it retires is
      // still declared. Redirects are evaluated first, so the page would exist
      // in the config, render in no browser, and give no clue why.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'redirects-shadowing-page',
          redirects: [{ from: '/partner', to: '/' }],
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              components: [{ type: 'text', element: 'h1', content: 'Home' }],
            },
            {
              id: '2',
              name: 'partner',
              path: '/partner',
              components: [{ type: 'text', element: 'h1', content: 'Partner' }],
            },
          ],
        }),
        'json'
      )

      try {
        // WHEN: the config is validated
        const { exitCode, stderr } = await captureCliCommand('validate', [configPath])

        // THEN: validation fails and says which page would become unreachable
        expect(exitCode).not.toBe(0)
        expect(stderr).toContain('/partner')
        expect(stderr).toContain('unreachable')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-PAGES-REDIRECTS-012: sovrium validate rejects a duplicate from and a self-redirect',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: two separately-broken configs — one declaring the same path
      // twice with different targets, one pointing a path at itself
      const duplicatePath = await createTempConfigFile(
        JSON.stringify({
          name: 'redirects-duplicate-from',
          redirects: [
            { from: '/products/platform', to: '/' },
            { from: '/products/platform', to: '/partner' },
          ],
        }),
        'json'
      )
      const selfPath = await createTempConfigFile(
        JSON.stringify({
          name: 'redirects-self',
          redirects: [{ from: '/products/platform', to: '/products/platform' }],
        }),
        'json'
      )

      try {
        // WHEN: each config is validated
        const duplicate = await captureCliCommand('validate', [duplicatePath])
        const self = await captureCliCommand('validate', [selfPath])

        // THEN: the duplicate is rejected as ambiguous — nothing could decide
        // which of the two targets wins
        expect(duplicate.exitCode).not.toBe(0)
        expect(duplicate.stderr).toContain('Duplicate')

        // AND: the self-redirect is rejected as a loop
        expect(self.exitCode).not.toBe(0)
        expect(self.stderr).toContain('itself')
      } finally {
        await cleanupTempConfigFile(duplicatePath)
        await cleanupTempConfigFile(selfPath)
      }
    }
  )

  // ── Loop-shaped configs the validator refuses (016, 018) ───────────────────
  //
  // See DEC-079. Both shapes would loop the browser, through a collision that exists only once the
  // locale prefix is applied at request time, which a comparison of the authored strings alone
  // cannot see.
  //
  // Each carries a POSITIVE CONTROL in the same test. A validator that rejects everything passes
  // every negative assertion, and the control shapes below are ones a multilingual site declares.

  test(
    'APP-PAGES-REDIRECTS-016: sovrium validate rejects a locale-agnostic from whose to begins with a configured language code',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the rule an author reaches for when a bare `/docs` 404s while
      // `/en/docs` serves. `from` is matched locale-agnostically, so `/en/docs` matches it too and
      // the target would be prefixed a SECOND time: English docs would go to `/en/en/docs` and
      // French docs to `/fr/en/docs`. Both 404.
      const loopingPath = await createTempConfigFile(
        JSON.stringify({
          name: 'redirects-double-prefix',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
          },
          redirects: [{ from: '/docs', to: '/en/docs' }],
        }),
        'json'
      )

      // AND: canonical rules in the SAME bilingual app — the positive control.
      // Without it, a validator that rejected every rule in a multilingual
      // config would satisfy the rejection assertion below.
      const canonicalPath = await createTempConfigFile(
        JSON.stringify({
          name: 'redirects-double-prefix-control',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
          },
          redirects: [
            { from: '/products/platform', to: '/' },
            { from: '/fr/produits', to: '/fr/products' },
          ],
        }),
        'json'
      )

      try {
        // WHEN: both configs are validated
        const looping = await captureCliCommand('validate', [loopingPath])
        const canonical = await captureCliCommand('validate', [canonicalPath])

        // THEN: the double-prefix rule is rejected, naming the target so the
        // author can see which rule would break their live docs zone
        expect(looping.exitCode).not.toBe(0)
        expect(looping.stderr).toContain('/en/docs')

        // AND: the canonical shapes still validate — including the explicitly
        // locale-scoped `/fr/produits` → `/fr/products`, which is matched
        // literally and never re-prefixed, so it must not be caught
        expect(canonical.exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(loopingPath)
        await cleanupTempConfigFile(canonicalPath)
      }
    }
  )

  test(
    'APP-PAGES-REDIRECTS-018: sovrium validate rejects a target that differs from its from only by a trailing slash',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a rule whose target is its own path plus a trailing slash. With slashes normalized
      // (DEC-079) it is an infinite browser loop: the 301 to `/x/` would be answered by the
      // normalizer's own 301 back to `/x`, which fires this rule again.
      const loopingPath = await createTempConfigFile(
        JSON.stringify({
          name: 'redirects-trailing-slash-loop',
          redirects: [{ from: '/x', to: '/x/' }],
        }),
        'json'
      )

      // AND: two shapes the refusal must leave alone — `to: '/'`, where the strip must not reduce
      // the root to an empty string, and a locale-scoped rule whose target legitimately ends in a
      // slash because it IS a language root.
      const controlPath = await createTempConfigFile(
        JSON.stringify({
          name: 'redirects-trailing-slash-control',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
          },
          redirects: [
            { from: '/products/platform', to: '/' },
            { from: '/fr/produits', to: '/fr/' },
          ],
        }),
        'json'
      )

      try {
        // WHEN: both are validated
        const looping = await captureCliCommand('validate', [loopingPath])
        const control = await captureCliCommand('validate', [controlPath])

        // THEN: the slash-only difference is recognized as the self-redirect it
        // becomes, reusing the message the exact-match case already emits
        expect(looping.exitCode).not.toBe(0)
        expect(looping.stderr).toContain('itself')

        // AND: neither control rule is caught
        expect(control.exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(loopingPath)
        await cleanupTempConfigFile(controlPath)
      }
    }
  )

  test(
    'APP-PAGES-REDIRECTS-019: a :name segment in from retires a whole family of URLs, carrying the segment onto the target',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app that renamed its /tables section to /records, declaring one
      // parametrised rule rather than one rule per table
      const config = {
        name: 'redirects-param-path',
        languages: bilingual,
        redirects: [{ from: '/tables/:table', to: '/records/:table' }],
        pages: [homePage],
      } as unknown as AppEncoded
      await startServerWithSchema(config)

      // WHEN: two different tables are requested at the retired address
      const contacts = await page.request.get('/tables/contacts', { maxRedirects: 0 })
      const invoices = await page.request.get('/tables/invoices', { maxRedirects: 0 })
      const french = await page.request.get('/fr/tables/invoices', { maxRedirects: 0 })

      // THEN: each lands on its own new address — the captured segment is
      // carried over, and the locale is kept like any other rule's
      expect(contacts.status()).toBe(301)
      expect(contacts.headers()['location']).toBe('/records/contacts')
      expect(invoices.headers()['location']).toBe('/records/invoices')
      expect(french.headers()['location']).toBe('/fr/records/invoices')

      // AND: a :name matches exactly ONE segment — a deeper path and the bare
      // section are not this rule's, and answer as they would without it
      const deeper = await page.request.get('/tables/contacts/export', { maxRedirects: 0 })
      const bare = await page.request.get('/tables', { maxRedirects: 0 })
      expect(deeper.status()).toBe(404)
      expect(bare.status()).toBe(404)
    }
  )

  test(
    'APP-PAGES-REDIRECTS-020: a captured segment can land in the target query, beside the incoming query string',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a per-record page and a per-person page retired into drawers that
      // open from the query string
      const config = {
        name: 'redirects-param-query',
        redirects: [
          {
            from: '/tables/:table/access/:record',
            to: '/records/:table?record=:record&tab=access',
          },
          { from: '/people/:email', to: '/people?person=:email' },
        ],
        pages: [homePage],
      } as unknown as AppEncoded
      await startServerWithSchema(config)

      // WHEN: a bookmarked record address is followed from an alert, carrying its
      // own query string
      const record = await page.request.get('/tables/contacts/access/7?from=alert', {
        maxRedirects: 0,
      })

      // THEN: both captured segments are written where the target names them,
      // and the incoming query is appended after the target's own
      expect(record.status()).toBe(301)
      expect(record.headers()['location']).toBe('/records/contacts?record=7&tab=access&from=alert')

      // WHEN: a segment holding a reserved character lands in the query
      const person = await page.request.get('/people/ada%40example.com', { maxRedirects: 0 })

      // THEN: it is encoded for where it lands, so the drawer reads the address
      // that was in the URL
      expect(person.headers()['location']).toBe('/people?person=ada%40example.com')
    }
  )

  test(
    'APP-PAGES-REDIRECTS-021: a literal from wins over a parametrised one, and a target naming an undeclared :name is refused',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the invitations list and each person's page retired separately —
      // the parametrised rule would also match /users/invitations
      const config = {
        name: 'redirects-param-precedence',
        redirects: [
          { from: '/users/:email', to: '/users?user=:email' },
          { from: '/users/invitations', to: '/users?tab=invitations' },
        ],
        pages: [homePage],
      } as unknown as AppEncoded
      await startServerWithSchema(config)

      // WHEN: both retired shapes are requested
      const invitations = await page.request.get('/users/invitations', { maxRedirects: 0 })
      const person = await page.request.get('/users/lea%40example.com', { maxRedirects: 0 })

      // THEN: the literal rule answers its own path, whatever the declaration
      // order, and the parametrised one answers the rest
      expect(invitations.headers()['location']).toBe('/users?tab=invitations')
      expect(person.headers()['location']).toBe('/users?user=lea%40example.com')

      // WHEN: a config names a :name in `to` that its `from` never captures
      const brokenPath = await createTempConfigFile(
        JSON.stringify({
          name: 'redirects-param-undeclared',
          redirects: [{ from: '/tables/:table', to: '/records/:id' }],
        }),
        'json'
      )
      try {
        const result = await captureCliCommand('validate', [brokenPath])

        // THEN: it is refused, naming the parameter — left in, it would be
        // emitted literally as ':id' and send every visitor to the same 404
        expect(result.exitCode).not.toBe(0)
        expect(result.stderr).toContain(':id')
      } finally {
        await cleanupTempConfigFile(brokenPath)
      }
    }
  )

  // ── A target landing on a section of a page (022, 023) ────────────────────
  //
  // A page is retired by sending its visitors to the section that took its place, `/#questions` on
  // the home page. A path target may end in a fragment, so the rule names no origin and serves dev,
  // staging and production alike; the language prefix goes before the path and the incoming query
  // string before the fragment. A target still has to stay on this origin, and a fragment, which a
  // browser never sends and never leaves the page for, cannot change that.

  test(
    'APP-PAGES-REDIRECTS-022: a path target ending in a fragment validates and answers with the fragment last, after the language prefix and the incoming query string',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bilingual site that folded its questions page into a section
      // of the home page, and its old plans page into a section of pricing
      const config = {
        name: 'redirects-to-a-section',
        languages: bilingual,
        redirects: [
          { from: '/old-questions', to: '/#questions' },
          { from: '/plans', to: '/pricing#plans' },
        ],
        pages: [
          homePage,
          {
            id: '3',
            name: 'pricing',
            path: '/pricing',
            components: [{ type: 'text', element: 'h2', props: { id: 'plans' }, content: 'Plans' }],
          },
        ],
      } as unknown as AppEncoded

      // WHEN: the config is validated
      const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
      try {
        const result = await captureCliCommand('validate', [configPath])

        // THEN: it passes — both targets start with a single '/', as the rule
        // has always asked
        expect(result.exitCode, result.stderr).toBe(0)
      } finally {
        await cleanupTempConfigFile(configPath)
      }

      // WHEN: the retired paths are requested, bare, in French, and with a
      // campaign query string
      await startServerWithSchema(config)
      const bare = await page.request.get('/old-questions', { maxRedirects: 0 })
      const french = await page.request.get('/fr/old-questions', { maxRedirects: 0 })
      const tagged = await page.request.get('/old-questions?utm_source=newsletter', {
        maxRedirects: 0,
      })
      const plans = await page.request.get('/fr/plans?utm_source=newsletter', { maxRedirects: 0 })

      // THEN: each answers 301 with the fragment last: after the language
      // prefix, and after the query string, which a browser would otherwise
      // read as part of the fragment and never send
      expect(bare.status()).toBe(301)
      expect(bare.headers()['location']).toBe('/#questions')
      expect(french.status()).toBe(301)
      expect(french.headers()['location']).toBe('/fr/#questions')
      expect(tagged.status()).toBe(301)
      expect(tagged.headers()['location']).toBe('/?utm_source=newsletter#questions')
      expect(plans.status()).toBe(301)
      expect(plans.headers()['location']).toBe('/fr/pricing?utm_source=newsletter#plans')
    }
  )

  test(
    'APP-PAGES-REDIRECTS-023: a fragment never lets a path target leave this origin — the escaping forms stay refused, and a fragment holding a host or a scheme lands on this origin',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the forms a browser resolves to another site, each now carrying
      // a fragment: protocol-relative, a backslash, and a tab the URL parser
      // strips
      const escaping = [
        '//evil.example/#questions',
        '/\\evil.example/#questions',
        '/\t/evil.example#questions',
      ]

      for (const to of escaping) {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'redirects-escaping-fragment',
            redirects: [{ from: '/faq', to }],
          }),
          'json'
        )
        try {
          // WHEN: the config is validated
          const result = await captureCliCommand('validate', [configPath])

          // THEN: it is refused, as it is without the fragment
          expect(result.exitCode, to).not.toBe(0)
          expect(result.stderr, to).toContain("redirect 'to'")
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }

      // GIVEN: targets whose FRAGMENT reads like a host or a scheme — inert,
      // since a browser never navigates to a fragment
      const config = {
        name: 'redirects-inert-fragment',
        redirects: [
          { from: '/faq', to: '/#//evil.example' },
          { from: '/help', to: '/#javascript:alert(1)' },
        ],
        pages: [homePage],
      } as unknown as AppEncoded
      await startServerWithSchema(config)

      // WHEN: both retired paths are requested
      for (const path of ['/faq', '/help']) {
        const response = await page.request.get(path, { maxRedirects: 0 })
        const location = response.headers()['location'] ?? ''

        // THEN: the target a browser resolves from this site stays on this
        // site, at its root
        expect(response.status(), path).toBe(301)
        const resolved = new URL(location, 'https://site.example/faq')
        expect(resolved.origin, path).toBe('https://site.example')
        expect(resolved.pathname, path).toBe('/')
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE optimized test verifying the redirect table works end to end.
  // See the @spec tests above for exhaustive criteria.
  //
  // Multi-server by necessity: the routing steps share ONE merged server, the
  // static-precedence step needs its own server with a public directory, and
  // the three validation steps assert on configs that must FAIL to decode and
  // therefore can never be merged into a booting app.
  //
  // The chained-redirect step uses distinct paths (`/legacy/platform`) in the
  // merged table because APP-PAGES-REDIRECTS-008's own `from` collides with the
  // target every other step asserts on.
  // ==========================================================================

  test(
    'APP-PAGES-REDIRECTS-REGRESSION: user can complete full redirects workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await test.step('Setup: start server with the merged redirect table', async () => {
        const config = {
          name: 'redirects-regression',
          languages: bilingual,
          redirects: [
            { from: '/products/platform', to: '/' },
            { from: '/login', to: '/_admin/login', status: 302 },
            { from: '/fr/produits', to: '/fr/' },
            { from: '/status', to: 'https://status.example.com/sovrium' },
            { from: '/legacy/platform', to: '/platform-interim' },
            { from: '/platform-interim', to: '/' },
            { from: '/old-questions', to: '/#questions' },
            { from: '/plans', to: '/pricing#plans' },
            { from: '/faq', to: '/#//evil.example' },
            { from: '/help', to: '/#javascript:alert(1)' },
          ],
          pages: [
            homePage,
            partnerPage,
            {
              id: '3',
              name: 'pricing',
              path: '/pricing',
              components: [
                { type: 'text', element: 'h2', props: { id: 'plans' }, content: 'Plans' },
              ],
            },
          ],
        } as unknown as AppEncoded
        await startServerWithSchema(config)
      })

      await test.step('APP-PAGES-REDIRECTS-001: retired path answers 301 to the target', async () => {
        const response = await page.request.get('/products/platform', { maxRedirects: 0 })
        expect(response.status()).toBe(301)
        expect(response.headers()['location']).toBe('/')
      })

      await test.step('APP-PAGES-REDIRECTS-002: explicit status overrides the 301 default', async () => {
        const response = await page.request.get('/login', { maxRedirects: 0 })
        expect(response.status()).toBe(302)
        expect(response.headers()['location']).toBe('/_admin/login')
      })

      await test.step('APP-PAGES-REDIRECTS-003: locale-prefixed variants redirect within their locale', async () => {
        const english = await page.request.get('/en/products/platform', { maxRedirects: 0 })
        expect(english.status()).toBe(301)
        expect(english.headers()['location']).toBe('/en/')

        const french = await page.request.get('/fr/products/platform', { maxRedirects: 0 })
        expect(french.status()).toBe(301)
        expect(french.headers()['location']).toBe('/fr/')
      })

      await test.step('APP-PAGES-REDIRECTS-004: a locale-scoped from matches that locale only', async () => {
        const french = await page.request.get('/fr/produits', { maxRedirects: 0 })
        expect(french.status()).toBe(301)
        expect(french.headers()['location']).toBe('/fr/')

        const english = await page.request.get('/en/produits', { maxRedirects: 0 })
        expect(english.status()).toBe(404)
      })

      await test.step('APP-PAGES-REDIRECTS-006: the incoming query string is preserved', async () => {
        const response = await page.request.get('/products/platform?utm_source=newsletter', {
          maxRedirects: 0,
        })
        expect(response.status()).toBe(301)
        expect(response.headers()['location']).toBe('/?utm_source=newsletter')
      })

      await test.step('APP-PAGES-REDIRECTS-007: an absolute target is used verbatim', async () => {
        const response = await page.request.get('/fr/status', { maxRedirects: 0 })
        expect(response.status()).toBe(301)
        expect(response.headers()['location']).toBe('https://status.example.com/sovrium')
      })

      await test.step('APP-PAGES-REDIRECTS-008: resolution is one hop, not the whole chain', async () => {
        const response = await page.request.get('/legacy/platform', { maxRedirects: 0 })
        expect(response.status()).toBe(301)
        expect(response.headers()['location']).toBe('/platform-interim')
      })

      await test.step('APP-PAGES-REDIRECTS-009: unmatched paths are untouched', async () => {
        const live = await page.request.get('/partner', { maxRedirects: 0 })
        expect(live.status()).toBe(200)
        expect(await live.text()).toContain('Partner programme')

        const missing = await page.request.get('/never-existed', { maxRedirects: 0 })
        expect(missing.status()).toBe(404)
      })

      await test.step('APP-PAGES-REDIRECTS-022: a path target ending in a fragment answers with the fragment last, after the language prefix and the incoming query string', async () => {
        expect(await locationOf(page, '/old-questions')).toBe('/#questions')
        expect(await locationOf(page, '/fr/old-questions')).toBe('/fr/#questions')
        expect(await locationOf(page, '/old-questions?utm_source=newsletter')).toBe(
          '/?utm_source=newsletter#questions'
        )
        expect(await locationOf(page, '/fr/plans?utm_source=newsletter')).toBe(
          '/fr/pricing?utm_source=newsletter#plans'
        )
      })

      await test.step('APP-PAGES-REDIRECTS-023: a fragment never lets a path target leave this origin', async () => {
        for (const path of ['/faq', '/help']) {
          const response = await page.request.get(path, { maxRedirects: 0 })
          expect(response.status(), path).toBe(301)
          const resolved = new URL(response.headers()['location'] ?? '', 'https://site.example/faq')
          expect(resolved.origin, path).toBe('https://site.example')
          expect(resolved.pathname, path).toBe('/')
        }
        for (const to of [
          '//evil.example/#questions',
          '/\\evil.example/#questions',
          '/\t/evil.example#questions',
        ]) {
          const configPath = await createTempConfigFile(
            JSON.stringify({
              name: 'redirects-escaping-fragment',
              redirects: [{ from: '/faq', to }],
            }),
            'json'
          )
          try {
            const result = await captureCliCommand('validate', [configPath])
            expect(result.exitCode, to).not.toBe(0)
            expect(result.stderr, to).toContain("redirect 'to'")
          } finally {
            await cleanupTempConfigFile(configPath)
          }
        }
      })

      await test.step('APP-PAGES-REDIRECTS-005: a public-directory file wins over a redirect', async () => {
        const { dir } = await createTempPublicDir()
        const installScript = '#!/bin/sh\nset -e\necho "installing sovrium"\n'
        await writeFile(join(dir, 'install'), installScript, 'utf-8')

        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'redirects-regression-static',
            redirects: [{ from: '/install', to: '/docs/installation' }],
            pages: [
              {
                id: '1',
                name: 'home',
                path: '/',
                components: [{ type: 'text', element: 'h1', content: 'Home' }],
              },
            ],
          }),
          'json'
        )

        try {
          const server = await startCliWithConfigFile(configPath, { port: 0, publicDir: dir })
          try {
            const response = await fetch(`${server.url}/install`, { redirect: 'manual' })
            expect(response.status).toBe(200)
            expect(await response.text()).toBe(installScript)
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await cleanupTempPublicDir(dir)
        }
      })

      await test.step('APP-PAGES-REDIRECTS-010: validate rejects a redirect cycle', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'redirects-regression-cycle',
            redirects: [
              { from: '/platform', to: '/products/platform' },
              { from: '/products/platform', to: '/platform' },
            ],
          }),
          'json'
        )
        try {
          const { exitCode, stderr } = await captureCliCommand('validate', [configPath])
          expect(exitCode).not.toBe(0)
          expect(stderr).toContain('cycle')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-PAGES-REDIRECTS-011: validate rejects a from that shadows a page', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'redirects-regression-shadow',
            redirects: [{ from: '/partner', to: '/' }],
            pages: [
              {
                id: '1',
                name: 'home',
                path: '/',
                components: [{ type: 'text', element: 'h1', content: 'Home' }],
              },
              {
                id: '2',
                name: 'partner',
                path: '/partner',
                components: [{ type: 'text', element: 'h1', content: 'Partner' }],
              },
            ],
          }),
          'json'
        )
        try {
          const { exitCode, stderr } = await captureCliCommand('validate', [configPath])
          expect(exitCode).not.toBe(0)
          expect(stderr).toContain('unreachable')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-PAGES-REDIRECTS-012: validate rejects a duplicate from and a self-redirect', async () => {
        const duplicatePath = await createTempConfigFile(
          JSON.stringify({
            name: 'redirects-regression-duplicate',
            redirects: [
              { from: '/products/platform', to: '/' },
              { from: '/products/platform', to: '/partner' },
            ],
          }),
          'json'
        )
        const selfPath = await createTempConfigFile(
          JSON.stringify({
            name: 'redirects-regression-self',
            redirects: [{ from: '/products/platform', to: '/products/platform' }],
          }),
          'json'
        )
        try {
          const duplicate = await captureCliCommand('validate', [duplicatePath])
          expect(duplicate.exitCode).not.toBe(0)
          expect(duplicate.stderr).toContain('Duplicate')

          const self = await captureCliCommand('validate', [selfPath])
          expect(self.exitCode).not.toBe(0)
          expect(self.stderr).toContain('itself')
        } finally {
          await cleanupTempConfigFile(duplicatePath)
          await cleanupTempConfigFile(selfPath)
        }
      })

      {
        const { bilingualLanguages } =
          await test.step('APP-PAGES-REDIRECTS-REGRESSION-2: validate rejects the locale-looping redirect shapes while the shipped rules still pass', async () => {
            const bilingualLanguages = {
              default: 'en',
              supported: [
                { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
                { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
              ],
            }

            return { bilingualLanguages }
          })

        await test.step('APP-PAGES-REDIRECTS-016: a locale-agnostic from whose to carries a language code is rejected', async () => {
          const configPath = await createTempConfigFile(
            JSON.stringify({
              name: 'redirects-regression-double-prefix',
              languages: bilingualLanguages,
              redirects: [{ from: '/docs', to: '/en/docs' }],
            }),
            'json'
          )
          try {
            const { exitCode, stderr } = await captureCliCommand('validate', [configPath])
            expect(exitCode).not.toBe(0)
            expect(stderr).toContain('/en/docs')
          } finally {
            await cleanupTempConfigFile(configPath)
          }
        })

        await test.step('APP-PAGES-REDIRECTS-018: a target differing only by a trailing slash is rejected', async () => {
          const configPath = await createTempConfigFile(
            JSON.stringify({
              name: 'redirects-regression-trailing-slash',
              redirects: [{ from: '/x', to: '/x/' }],
            }),
            'json'
          )
          try {
            const { exitCode, stderr } = await captureCliCommand('validate', [configPath])
            expect(exitCode).not.toBe(0)
            expect(stderr).toContain('itself')
          } finally {
            await cleanupTempConfigFile(configPath)
          }
        })

        await test.step('the shipped shapes both new checks could plausibly catch still validate', async () => {
          const configPath = await createTempConfigFile(
            JSON.stringify({
              name: 'redirects-regression-controls',
              languages: bilingualLanguages,
              redirects: [
                // canonical retirement — `to: '/'` must survive the slash strip
                { from: '/products/platform', to: '/' },
                // locale-scoped literal match, target legitimately ends in a slash
                { from: '/fr/produits', to: '/fr/' },
                // the rule an app with a localized site ships
                { from: '/login', to: '/_admin/login', localizeTarget: false },
              ],
            }),
            'json'
          )
          try {
            const { exitCode } = await captureCliCommand('validate', [configPath])
            expect(exitCode).toBe(0)
          } finally {
            await cleanupTempConfigFile(configPath)
          }
        })
      }

      {
        // ── Story: APP-PAGES-REDIRECTS-REGRESSION-3 (-019 .. -021), parametrised rules
        await test.step('APP-PAGES-REDIRECTS-REGRESSION-3: a section renamed by one parametrised rule keeps every bookmark into it working — APP-PAGES-REDIRECTS-019 + APP-PAGES-REDIRECTS-020 + APP-PAGES-REDIRECTS-021', async () => {
          await startServerWithSchema({
            name: 'redirects-param-regression',
            redirects: [
              { from: '/tables/:table', to: '/records/:table' },
              {
                from: '/tables/:table/access/:record',
                to: '/records/:table?record=:record&tab=access',
              },
              { from: '/users/:email', to: '/users?user=:email' },
              { from: '/users/invitations', to: '/users?tab=invitations' },
            ],
            pages: [homePage],
          } as unknown as AppEncoded)
          expect(await locationOf(page, '/tables/contacts')).toBe('/records/contacts')
          expect(await locationOf(page, '/tables/contacts/access/7?from=alert')).toBe(
            '/records/contacts?record=7&tab=access&from=alert'
          )
          expect(await locationOf(page, '/users/invitations')).toBe('/users?tab=invitations')
          expect(await locationOf(page, '/users/ada%40example.com')).toBe(
            '/users?user=ada%40example.com'
          )
        })
      }
    }
  )
})
