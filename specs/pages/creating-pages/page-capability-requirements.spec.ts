/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { startAssetProject, writeAssetProject } from '@/specs/fixtures/documents'
import { stopServer } from '@/specs/fixtures/server'
import type { AppEncoded } from '@/domain/models/app'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for `page.requires` — capability gating on the app SERVING a page.
 *
 * Source: src/domain/models/app/pages/requires.ts
 * Source: src/domain/models/app/pages/page.ts
 * Source: src/domain/models/app/pages/page-requires.ts
 *
 * An app embedded in another ships pages whose usefulness depends on config it
 * does not own. Sovrium's own console is the case: an "API keys" page is
 * meaningless on an instance that declares no API keys, and shipping it anyway
 * leaves a navigation entry pointing at a surface with nothing on it.
 *
 * `requires` is the declarative gate for such a page, and the property it must have is ABSENCE rather
 * than degradation: an unmet page is not registered at all, so it 404s and appears in no sitemap,
 * no palette listing and no derived navigation — the same state as a page that was never written.
 *
 * Two vacuity guards run through every absence below. A 404 is always paired
 * with a positive control on the SAME server — the identical page, met, on the
 * same boot — because a server that failed to start produces the same 404. And
 * the sitemap assertion pairs the missing entry with a present one, because an
 * empty sitemap would also "not contain" the path.
 */

/**
 * A `requires` list the schema must REFUSE, cast past the compiler.
 *
 * The closed literal set makes an unknown capability a compile error too, and
 * that is a second, independent guard worth having. But a config written in
 * YAML never meets the compiler, so the RUNTIME refusal is the one an author
 * actually hits — and it can only be asserted from a value the compiler has
 * been told to stop looking at.
 */
const refused = (capabilities: readonly string[]): never => capabilities as never

/** The same two pages twice: one gated, one ungated as the control. */
const gatedPages = [
  {
    id: 'api-keys',
    name: 'api-keys',
    path: '/api-keys',
    requires: ['auth.apiKeys'],
    meta: { lang: 'en-US', title: 'API keys', description: 'Gated on auth.apiKeys' },
    components: [{ type: 'text', element: 'h1', content: 'API keys' }],
  },
  {
    id: 'about',
    name: 'about',
    path: '/about',
    meta: { lang: 'en-US', title: 'About', description: 'Ungated control page' },
    components: [{ type: 'text', element: 'h1', content: 'About this app' }],
  },
] as const

/** The host DOES declare API keys, so the gated page is registered. */
const capableApp = {
  name: 'requires-capable-app',
  auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
  pages: gatedPages,
} as const

/** The same pages on a host that does not, so the gated page is absent. */
const incapableApp = {
  name: 'requires-incapable-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: gatedPages,
} as const

/** A one-heading page at `path`, registered only where `capability` holds. */
const gatedPage = (path: string, capability: string) => ({
  id: path.slice(1),
  name: path.slice(1),
  path,
  requires: [capability],
  meta: { lang: 'en-US', title: path.slice(1), description: `Needs ${capability}` },
  components: [{ type: 'text', element: 'h1', content: path.slice(1) }],
})

test.describe('US-PAGES-CREATING-PAGES-REQUIRES: Page Capability Requirements', () => {
  test(
    'APP-PAGES-REQUIRES-001: a page whose requirement is met is served normally',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a host declaring the capability the page requires
      await startServerWithSchema(capableApp)

      // WHEN: the gated page is requested
      const response = await page.goto('/api-keys')

      // THEN: it renders like any other page — `requires` costs nothing when met
      expect(response?.status()).toBe(200)
      await expect(page.getByRole('heading', { name: 'API keys' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-REQUIRES-002: a page whose requirement is unmet is not registered at all',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a host that does NOT declare the capability
      await startServerWithSchema(incapableApp)

      // WHEN: the gated page is requested
      const gated = await page.goto('/api-keys')

      // THEN: 404 — not an empty page, not a disabled one. An unmet capability
      // means the surface has nothing to operate on, and a reachable page with
      // nothing on it is worse than one that is simply not there.
      expect(gated?.status()).toBe(404)

      // AND the positive control on the SAME server: the ungated page answers
      // 200, so the 404 above is the gate and not a server that failed to boot
      const control = await page.goto('/about')
      expect(control?.status()).toBe(200)
      await expect(page.getByRole('heading', { name: 'About this app' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-REQUIRES-003: an unmet page is absent from the sitemap',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a host that does not declare the capability
      await startServerWithSchema(incapableApp)

      // WHEN: the sitemap is fetched
      const sitemap = await (await page.request.get('/sitemap.xml')).text()

      // THEN: the unmet page is not advertised — publishing a URL that answers
      // 404 is a broken link the app itself minted
      expect(sitemap).not.toContain('/api-keys')

      // AND the positive control: the ungated page IS advertised, so the
      // absence above is the gate and not an empty sitemap
      expect(sitemap).toContain('/about')
    }
  )

  test(
    'APP-PAGES-REQUIRES-004: every listed capability must hold, not merely one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page requiring two capabilities on a host that has only one
      await startServerWithSchema({
        name: 'requires-partial-app',
        auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
        pages: [
          {
            id: 'both',
            name: 'both',
            path: '/integrations',
            requires: ['auth.apiKeys', 'connections'],
            meta: { lang: 'en-US', title: 'Integrations', description: 'Needs two capabilities' },
            components: [{ type: 'text', element: 'h1', content: 'Integrations' }],
          },
          {
            id: 'about',
            name: 'about',
            path: '/about',
            meta: { lang: 'en-US', title: 'About', description: 'Ungated control page' },
            components: [{ type: 'text', element: 'h1', content: 'About this app' }],
          },
        ],
      })

      // WHEN: the page is requested
      const gated = await page.goto('/integrations')

      // THEN: 404 — the list is AND, so one unmet entry withholds the page
      expect(gated?.status()).toBe(404)

      // AND the positive control on the same server
      const control = await page.goto('/about')
      expect(control?.status()).toBe(200)
    }
  )

  test(
    'APP-PAGES-REQUIRES-005: a declared-but-empty collection does not satisfy its capability',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a host whose `tables` key exists but declares nothing
      await startServerWithSchema({
        name: 'requires-empty-collection-app',
        tables: [],
        pages: [
          {
            id: 'browse',
            name: 'browse',
            path: '/browse',
            requires: ['tables'],
            meta: { lang: 'en-US', title: 'Browse', description: 'Needs at least one table' },
            components: [{ type: 'text', element: 'h1', content: 'Browse' }],
          },
          {
            id: 'about',
            name: 'about',
            path: '/about',
            meta: { lang: 'en-US', title: 'About', description: 'Ungated control page' },
            components: [{ type: 'text', element: 'h1', content: 'About this app' }],
          },
        ],
      })

      // WHEN: the page is requested
      const gated = await page.goto('/browse')

      // THEN: 404. A page that lists tables has nothing to list, so "the key is
      // present" is the wrong question — the capability is what is DECLARED.
      expect(gated?.status()).toBe(404)

      // AND the positive control on the same server
      const control = await page.goto('/about')
      expect(control?.status()).toBe(200)
    }
  )

  test(
    'APP-PAGES-REQUIRES-006: a capability outside the closed set is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a plausible-looking capability that does not exist
      const boot = startServerWithSchema({
        name: 'requires-unknown-capability-app',
        pages: [
          {
            id: 'orgs',
            name: 'orgs',
            path: '/orgs',
            requires: refused(['auth.organization']),
            meta: { lang: 'en-US', title: 'Orgs', description: 'Unknown capability' },
            components: [{ type: 'text', element: 'h1', content: 'Orgs' }],
          },
        ],
      })

      // WHEN/THEN: boot refuses. An open vocabulary would make this typo a
      // permanently unmet requirement — a page that silently never appears,
      // with nothing anywhere saying why.
      await expect(boot).rejects.toThrow(/requires/)
    }
  )

  test(
    'APP-PAGES-REQUIRES-007: an explicitly disabled capability does not satisfy its requirement',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a host that names `analytics` and turns it OFF. `false` is a
      // config an operator can write, and `compose-api-routes.ts` reads it the same way
      // an absent block reads: every `/api/analytics/*` endpoint is left
      // unregistered.
      await startServerWithSchema({
        name: 'requires-disabled-capability-app',
        analytics: false,
        pages: [
          {
            id: 'metrics',
            name: 'metrics',
            path: '/metrics',
            requires: ['analytics'],
            meta: { lang: 'en-US', title: 'Metrics', description: 'Needs live analytics' },
            components: [{ type: 'text', element: 'h1', content: 'Metrics' }],
          },
          {
            id: 'about',
            name: 'about',
            path: '/about',
            meta: { lang: 'en-US', title: 'About', description: 'Ungated control page' },
            components: [{ type: 'text', element: 'h1', content: 'About this app' }],
          },
        ],
      })

      // WHEN: the gated page is requested
      const gated = await page.goto('/metrics')

      // THEN: 404. `analytics` is the one capability whose schema admits a
      // literal `false`, so a predicate testing `!== undefined` would serve a page whose every
      // panel answers 404 from an endpoint that is not mounted. "Declared" means ENABLED, as it
      // does for `auth.apiKeys` and `auth.twoFactor`.
      expect(gated?.status()).toBe(404)

      // AND the positive control on the same server
      const control = await page.goto('/about')
      expect(control?.status()).toBe(200)
    }
  )

  test(
    'APP-PAGES-REQUIRES-008: a capability turned ON by the same key still satisfies it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same page on a host that declares `analytics: true`
      await startServerWithSchema({
        name: 'requires-enabled-capability-app',
        analytics: true,
        pages: [
          {
            id: 'metrics',
            name: 'metrics',
            path: '/metrics',
            requires: ['analytics'],
            meta: { lang: 'en-US', title: 'Metrics', description: 'Needs live analytics' },
            components: [{ type: 'text', element: 'h1', content: 'Metrics' }],
          },
        ],
      })

      // WHEN/THEN: it is served. The control that stops `-007` from being
      // greened by refusing `analytics` outright — the boolean form is the
      // documented way to enable it with defaults.
      const response = await page.goto('/metrics')
      expect(response?.status()).toBe(200)
    }
  )

  test(
    'APP-PAGES-REQUIRES-009: decisions and component templates each gate a page on the host declaring them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app recording one decision and one reusable template, with a
      // page gated on each and an ungated control page
      const gatedOnBoth = [
        {
          id: 'why',
          name: 'why',
          path: '/why',
          requires: ['decisions'],
          meta: { lang: 'en-US', title: 'Why', description: 'Needs a decision record' },
          components: [{ type: 'text', element: 'h1', content: 'Why the app is this way' }],
        },
        {
          id: 'blocks',
          name: 'blocks',
          path: '/blocks',
          requires: ['components'],
          meta: { lang: 'en-US', title: 'Blocks', description: 'Needs a component template' },
          components: [{ type: 'text', element: 'h1', content: 'Reusable blocks' }],
        },
        {
          id: 'about',
          name: 'about',
          path: '/about',
          meta: { lang: 'en-US', title: 'About', description: 'Ungated control page' },
          components: [{ type: 'text', element: 'h1', content: 'About this app' }],
        },
      ] as const
      await startServerWithSchema({
        name: 'requires-decisions-components-app',
        decisions: [
          {
            id: 'ADR-001',
            title: 'Email and password before any social provider',
            status: 'accepted',
            date: '2026-01-14',
            deciders: ['Léa Fontaine'],
            touches: ['auth'],
            context: 'The first operators had no corporate identity provider to sign in against.',
            decision: 'Ship email and password; add a social provider when a customer asks.',
            consequences: 'Sign-in works on day one; federating later migrates existing accounts.',
          },
        ],
        components: [
          {
            name: 'feature-card',
            type: 'card',
            children: [{ type: 'text', element: 'h3', content: 'Invoices in one click' }],
          },
        ],
        pages: gatedOnBoth,
      })

      // WHEN: both gated pages are requested on the declaring host
      // THEN: both are served
      expect((await page.goto('/why'))?.status()).toBe(200)
      await expect(page.getByRole('heading', { name: 'Why the app is this way' })).toBeVisible()
      expect((await page.goto('/blocks'))?.status()).toBe(200)

      // WHEN: the same pages run on a host declaring neither
      await startServerWithSchema({ name: 'requires-neither-app', pages: gatedOnBoth })

      // THEN: both 404 while the control page on the same server still serves
      expect((await page.goto('/why'))?.status()).toBe(404)
      expect((await page.goto('/blocks'))?.status()).toBe(404)
      expect((await page.goto('/about'))?.status()).toBe(200)
    }
  )

  test(
    'APP-PAGES-REQUIRES-010: assets.templates is met by a template asset, never by fonts or data files alone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page }) => {
      // GIVEN: the same gated page in two projects — one shipping only a font and
      // a data file, one also shipping an invoice template
      const templatePage = {
        id: 'previews',
        name: 'previews',
        path: '/previews',
        requires: ['assets.templates'],
        meta: { lang: 'en-US', title: 'Previews', description: 'Needs a template asset' },
        components: [{ type: 'text', element: 'h1', content: 'Template previews' }],
      }
      const controlPage = {
        id: 'about',
        name: 'about',
        path: '/about',
        meta: { lang: 'en-US', title: 'About', description: 'Ungated control page' },
        components: [{ type: 'text', element: 'h1', content: 'About this app' }],
      }
      const withoutTemplate = await writeAssetProject(
        {
          name: 'requires-no-template-app',
          assets: [{ path: 'fonts/brand.woff2' }, { path: 'samples/invoice.json' }],
          pages: [templatePage, controlPage],
        },
        {
          'fonts/brand.woff2': new Uint8Array([0x77, 0x4f, 0x46, 0x32]),
          'samples/invoice.json': '{}',
        }
      )
      const withTemplate = await writeAssetProject(
        {
          name: 'requires-template-app',
          assets: [{ path: 'templates/invoice.html' }, { path: 'samples/invoice.json' }],
          pages: [templatePage, controlPage],
        },
        {
          'templates/invoice.html': '<h1>Invoice {{invoice.number}}</h1>',
          'samples/invoice.json': '{}',
        }
      )
      try {
        // WHEN: the gated page is requested on the project without a template
        const bare = await startAssetProject(withoutTemplate, {})
        const refused = await page.request.get(`${bare.url}/previews`)
        const control = await page.request.get(`${bare.url}/about`)

        // THEN: 404 — a font and a data file render nothing to preview — while
        // the control on the same server answers 200
        expect(refused.status()).toBe(404)
        expect(control.status()).toBe(200)
        await stopServer(bare.process)

        // WHEN: the same page runs on the project that ships a template
        const templated = await startAssetProject(withTemplate, {})
        const served = await page.request.get(`${templated.url}/previews`)

        // THEN: it is served
        expect(served.status()).toBe(200)
        await stopServer(templated.process)
      } finally {
        await withoutTemplate.cleanup()
        await withTemplate.cleanup()
      }
    }
  )

  test(
    'APP-PAGES-REQUIRES-011: design.brand is met by the identity half of design, design.voice by a declared voice',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page gated on the brand and one gated on the voice, on a host
      // whose design declares colour TOKENS only
      const charterPages = [
        {
          id: 'brand',
          name: 'brand',
          path: '/brand',
          requires: ['design.brand'],
          meta: { lang: 'en-US', title: 'Brand', description: 'Needs a brand' },
          components: [{ type: 'text', element: 'h1', content: 'Our brand' }],
        },
        {
          id: 'voice',
          name: 'voice',
          path: '/voice',
          requires: ['design.voice'],
          meta: { lang: 'en-US', title: 'Voice', description: 'Needs a voice' },
          components: [{ type: 'text', element: 'h1', content: 'How we write' }],
        },
        {
          id: 'about',
          name: 'about',
          path: '/about',
          meta: { lang: 'en-US', title: 'About', description: 'Ungated control page' },
          components: [{ type: 'text', element: 'h1', content: 'About this app' }],
        },
      ] as const
      await startServerWithSchema({
        name: 'requires-tokens-only-app',
        design: { colors: { primary: '#0f172a' } },
        pages: charterPages,
      })

      // WHEN/THEN: tokens alone are a theme, not a brand, and say nothing about
      // a voice — both gated pages 404 while the control serves
      expect((await page.goto('/brand'))?.status()).toBe(404)
      expect((await page.goto('/voice'))?.status()).toBe(404)
      expect((await page.goto('/about'))?.status()).toBe(200)

      // WHEN: the host declares principles (part of the charter) but no voice
      await startServerWithSchema({
        name: 'requires-principles-app',
        design: { principles: ['Restraint over ornament', 'Colour is spent on error'] },
        pages: charterPages,
      })

      // THEN: the brand page is served and the voice page still 404s
      expect((await page.goto('/brand'))?.status()).toBe(200)
      expect((await page.goto('/voice'))?.status()).toBe(404)

      // WHEN: the host declares a voice
      await startServerWithSchema({
        name: 'requires-voice-app',
        design: {
          voice: { personality: ['warm', 'direct'], prefer: ['Lead a CTA with its verb.'] },
        },
        pages: charterPages,
      })

      // THEN: the voice page is served
      expect((await page.goto('/voice'))?.status()).toBe(200)
      await expect(page.getByRole('heading', { name: 'How we write' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-REQUIRES-012: data is met by any one of tables, forms or buckets — a single bucket is enough',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page about who can reach the app's records, gated on `data`
      const accessPages = [
        {
          id: 'access',
          name: 'access',
          path: '/access',
          requires: ['data'],
          meta: { lang: 'en-US', title: 'Access', description: 'Needs something to grant' },
          components: [{ type: 'text', element: 'h1', content: 'Who can reach what' }],
        },
        {
          id: 'about',
          name: 'about',
          path: '/about',
          meta: { lang: 'en-US', title: 'About', description: 'Ungated control page' },
          components: [{ type: 'text', element: 'h1', content: 'About this app' }],
        },
      ] as const

      // WHEN: the host stores nothing grantable — short links only
      await startServerWithSchema({
        name: 'requires-data-none-app',
        links: [{ slug: 'launch', to: 'https://example.com/launch' }],
        pages: accessPages,
      })

      // THEN: the page 404s while the control serves
      expect((await page.goto('/access'))?.status()).toBe(404)
      expect((await page.goto('/about'))?.status()).toBe(200)

      // WHEN: the host declares a single bucket and nothing else grantable
      await startServerWithSchema({
        name: 'requires-data-bucket-app',
        buckets: [{ name: 'documents' }],
        pages: accessPages,
      })

      // THEN: one of the three is enough — the page is served
      expect((await page.goto('/access'))?.status()).toBe(200)
      await expect(page.getByRole('heading', { name: 'Who can reach what' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-REQUIRES-013: a sidebar entry leading to an unmet page is dropped, and a group left empty draws no heading',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a sidebar with a "Developers" group whose only entry leads to the
      // API-keys page, and a "Company" group leading to an ungated page and to
      // a handbook path that is no page of this app at all
      const sidebar = {
        type: 'sidebar',
        groups: [
          {
            label: 'Developers',
            items: [
              { label: 'API keys', href: '/api-keys', props: { 'data-testid': 'nav-api-keys' } },
            ],
          },
          {
            label: 'Company',
            items: [
              { label: 'About', href: '/about', props: { 'data-testid': 'nav-about' } },
              { label: 'Handbook', href: '/handbook', props: { 'data-testid': 'nav-handbook' } },
            ],
          },
        ],
      }
      const withSidebar = gatedPages.map((one) => ({
        ...one,
        components: [sidebar, ...one.components],
      }))

      // WHEN: the host does not declare API keys, and the control page is opened
      await startServerWithSchema({ ...incapableApp, pages: withSidebar } as unknown as AppEncoded)
      await page.goto('/about')

      // THEN: the entry leading to the unregistered page is gone, and so is the
      // heading of the group it emptied — one declaration decides both the route
      // and the way to it
      await expect(page.getByTestId('nav-about')).toBeVisible()
      await expect(page.getByTestId('nav-api-keys')).toHaveCount(0)
      await expect(page.getByText('Developers', { exact: true })).toHaveCount(0)

      // AND only an UNMET page drops its entry: a path that is no page of this
      // app keeps its link
      await expect(page.getByTestId('nav-handbook')).toBeVisible()

      // WHEN: the same config runs on a host that declares API keys
      await startServerWithSchema({ ...capableApp, pages: withSidebar } as unknown as AppEncoded)
      await page.goto('/about')

      // THEN: the entry and its heading are back — the positive control
      await expect(page.getByTestId('nav-api-keys')).toBeVisible()
      await expect(page.getByText('Developers', { exact: true })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-REQUIRES-REGRESSION: a host with a capability serves the gated page, one without does not',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('APP-PAGES-REQUIRES-001: a met requirement serves the page', async () => {
        await startServerWithSchema(capableApp)
        const response = await page.goto('/api-keys')
        expect(response?.status()).toBe(200)
        await expect(page.getByRole('heading', { name: 'API keys' })).toBeVisible()
      })

      await test.step('APP-PAGES-REQUIRES-002: an unmet requirement 404s while the control page still serves', async () => {
        await startServerWithSchema(incapableApp)
        expect((await page.goto('/api-keys'))?.status()).toBe(404)
        expect((await page.goto('/about'))?.status()).toBe(200)
      })

      await test.step('APP-PAGES-REQUIRES-003: the unmet page is absent from the sitemap, the control present', async () => {
        const sitemap = await (await page.request.get('/sitemap.xml')).text()
        expect(sitemap).not.toContain('/api-keys')
        expect(sitemap).toContain('/about')
      })

      await test.step('APP-PAGES-REQUIRES-004 + APP-PAGES-REQUIRES-005: the list is AND, and an empty collection does not satisfy its capability', async () => {
        await startServerWithSchema({
          name: 'requires-and-empty-regression-app',
          auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
          tables: [],
          pages: [
            {
              id: 'both',
              name: 'both',
              path: '/integrations',
              requires: ['auth.apiKeys', 'connections'],
              meta: { lang: 'en-US', title: 'Integrations', description: 'Needs two capabilities' },
              components: [{ type: 'text', element: 'h1', content: 'Integrations' }],
            },
            {
              id: 'browse',
              name: 'browse',
              path: '/browse',
              requires: ['tables'],
              meta: { lang: 'en-US', title: 'Browse', description: 'Needs at least one table' },
              components: [{ type: 'text', element: 'h1', content: 'Browse' }],
            },
            {
              id: 'about',
              name: 'about',
              path: '/about',
              meta: { lang: 'en-US', title: 'About', description: 'Ungated control page' },
              components: [{ type: 'text', element: 'h1', content: 'About this app' }],
            },
          ],
        })
        expect((await page.goto('/integrations'))?.status()).toBe(404)
        expect((await page.goto('/browse'))?.status()).toBe(404)
        expect((await page.goto('/about'))?.status()).toBe(200)
      })

      await test.step('APP-PAGES-REQUIRES-006: an unknown capability is refused at boot', async () => {
        const boot = startServerWithSchema({
          name: 'requires-unknown-capability-regression-app',
          pages: [
            {
              id: 'orgs',
              name: 'orgs',
              path: '/orgs',
              requires: refused(['auth.organization']),
              meta: { lang: 'en-US', title: 'Orgs', description: 'Unknown capability' },
              components: [{ type: 'text', element: 'h1', content: 'Orgs' }],
            },
          ],
        })
        await expect(boot).rejects.toThrow(/requires/)
      })

      await test.step('APP-PAGES-REQUIRES-007 + APP-PAGES-REQUIRES-008: `false` does not satisfy a capability, `true` does', async () => {
        await startServerWithSchema({
          name: 'requires-analytics-regression-app',
          analytics: false,
          pages: [
            {
              id: 'metrics',
              name: 'metrics',
              path: '/metrics',
              requires: ['analytics'],
              meta: { lang: 'en-US', title: 'Metrics', description: 'Needs live analytics' },
              components: [{ type: 'text', element: 'h1', content: 'Metrics' }],
            },
            {
              id: 'about',
              name: 'about',
              path: '/about',
              meta: { lang: 'en-US', title: 'About', description: 'Ungated control page' },
              components: [{ type: 'text', element: 'h1', content: 'About this app' }],
            },
          ],
        })
        expect((await page.goto('/metrics'))?.status()).toBe(404)
        expect((await page.goto('/about'))?.status()).toBe(200)

        await startServerWithSchema({
          name: 'requires-analytics-on-regression-app',
          analytics: true,
          pages: [
            {
              id: 'metrics',
              name: 'metrics',
              path: '/metrics',
              requires: ['analytics'],
              meta: { lang: 'en-US', title: 'Metrics', description: 'Needs live analytics' },
              components: [{ type: 'text', element: 'h1', content: 'Metrics' }],
            },
          ],
        })
        expect((await page.goto('/metrics'))?.status()).toBe(200)
      })

      await test.step('APP-PAGES-REQUIRES-009 + APP-PAGES-REQUIRES-011 + APP-PAGES-REQUIRES-012: decisions, the charter and stored data each gate their page', async () => {
        const regressionPages = [
          gatedPage('/why', 'decisions'),
          gatedPage('/brand', 'design.brand'),
          gatedPage('/voice', 'design.voice'),
          gatedPage('/access', 'data'),
          gatedPage('/blocks', 'components'),
        ]
        await startServerWithSchema({
          name: 'requires-charter-regression-app',
          design: { principles: ['Restraint over ornament'] },
          buckets: [{ name: 'documents' }],
          pages: regressionPages,
        } as unknown as AppEncoded)
        expect((await page.goto('/brand'))?.status()).toBe(200)
        expect((await page.goto('/access'))?.status()).toBe(200)
        expect((await page.goto('/why'))?.status()).toBe(404)
        expect((await page.goto('/voice'))?.status()).toBe(404)
        expect((await page.goto('/blocks'))?.status()).toBe(404)
      })

      await test.step('APP-PAGES-REQUIRES-010: only a template asset meets assets.templates', async () => {
        const project = await writeAssetProject(
          {
            name: 'requires-template-regression-app',
            assets: [{ path: 'samples/invoice.json' }],
            pages: [gatedPage('/previews', 'assets.templates'), gatedPages[1]],
          },
          { 'samples/invoice.json': '{}' }
        )
        try {
          const server = await startAssetProject(project, {})
          expect((await page.request.get(`${server.url}/previews`)).status()).toBe(404)
          expect((await page.request.get(`${server.url}/about`)).status()).toBe(200)
          await stopServer(server.process)
        } finally {
          await project.cleanup()
        }
      })

      await test.step('APP-PAGES-REQUIRES-013: an entry leading to an unmet page and its emptied group heading are dropped', async () => {
        const sidebar = {
          type: 'sidebar',
          groups: [
            {
              label: 'Developers',
              items: [
                { label: 'API keys', href: '/api-keys', props: { 'data-testid': 'nav-api-keys' } },
              ],
            },
            {
              label: 'Company',
              items: [{ label: 'About', href: '/about', props: { 'data-testid': 'nav-about' } }],
            },
          ],
        }
        await startServerWithSchema({
          ...incapableApp,
          pages: gatedPages.map((one) => ({ ...one, components: [sidebar, ...one.components] })),
        } as unknown as AppEncoded)
        await page.goto('/about')
        await expect(page.getByTestId('nav-about')).toBeVisible()
        await expect(page.getByTestId('nav-api-keys')).toHaveCount(0)
        await expect(page.getByText('Developers', { exact: true })).toHaveCount(0)
      })
    }
  )
})
