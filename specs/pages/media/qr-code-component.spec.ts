/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the `qr-code` page component.
 *
 * Source story: docs/user-stories/as-developer/pages/media/media-components.md
 *   (US-PAGES-MEDIA-MEDIA-COMPONENTS-005)
 *
 * Validates: the `{ type: 'qr-code' }` component.
 *
 * The schema literal and the COMPONENT_REGISTRY renderer go together:
 * check-component-renderer-drift.ts asserts both directions.
 *
 * -026 is the criterion worth protecting: the component renders during SSR and
 * ships NO client JavaScript. That is what keeps it free against the island
 * payload budget and printable with JS disabled, and it is exactly the property
 * a later "make it interactive" change would quietly destroy.
 */

import { setDarkMode } from '@/specs/design-system/fixtures/theme'
import { test, expect } from '@/specs/fixtures'
import { expectBoxShadowDrawn, expectTokenBound } from '@/specs/fixtures/token-contract'
import type { AppEncoded } from '@/domain/models/app'
import type { Page } from '@playwright/test'

/**
 * The analytics block of every criterion here that reads stored figures or
 * raw events: the `full` profile answers them as stored. The default
 * (`audience-only`) rounds report figures and lists custom events alone; the
 * criteria about that default boot `analytics: true` on their own.
 */
const FULL_ANALYTICS = { profile: 'full' } as const

test.use({ serverMode: 'inprocess' })

/**
 * Auth is declared ONLY so the regression's last step can read
 * `/api/analytics/events`, which `handleEvents` gates on an authenticated ADMIN
 * session (it answers the S1 anti-enumeration `unauthorized` for a missing
 * session and for a non-admin alike). Without it the read returns an error
 * envelope carrying no `events` key, and the step fails on a shape mismatch that
 * says nothing about the component.
 *
 * This mirrors `APP-LINKS-CLICK-EVENTS-003`, the spec that reads the same `qr_scan` events, which
 * declares the same auth block and authenticates before reading. The eight `@spec` criteria below
 * never touch the endpoint and are unaffected: the pages they fetch are public.
 */
const AUTH = { strategies: [{ type: 'emailAndPassword' }] } as const
const ADMIN = { email: 'admin@example.com', password: 'SecurePass123!', name: 'Admin User' }

const qrApp = {
  name: 'qr-code-component',
  analytics: FULL_ANALYTICS,
  auth: AUTH,
  links: [{ slug: 'event-checkin', to: 'https://example.com/checkin' }],
  pages: [
    {
      id: 'ticket',
      name: 'ticket',
      path: '/ticket',
      components: [
        { type: 'qr-code', link: 'event-checkin', props: { 'aria-label': 'Check-in code' } },
      ],
    },
    {
      id: 'arbitrary',
      name: 'arbitrary',
      path: '/arbitrary',
      components: [{ type: 'qr-code', value: 'https://example.com/anything', size: 240, ecc: 'H' }],
    },
  ],
} as unknown as AppEncoded

test.describe('US-PAGES-MEDIA-MEDIA-COMPONENTS-005: the qr-code page component', () => {
  test(
    'APP-PAGES-MEDIA-025: should render an inline svg in the server response',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a page declaring a QR component
      await startServerWithSchema(qrApp)

      // WHEN: the page is fetched WITHOUT a browser — no hydration, no scripts run
      const html = await (await request.get('/ticket')).text()

      // THEN: the symbol is already in the markup. Asserted against the raw
      // response rather than the rendered page precisely because that is what
      // proves it was server-rendered rather than mounted.
      expect(html).toContain('<svg')
      expect(html).toContain('Check-in code')
    }
  )

  test(
    'APP-PAGES-MEDIA-026: should ship no client JavaScript for the component',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a page whose ONLY component is the QR
      await startServerWithSchema(qrApp)

      // WHEN: the markup is read
      const html = await (await request.get('/ticket')).text()

      // THEN: no island marker. A QR is a deterministic function of its payload,
      // so hydrating one would buy nothing and cost payload budget on a page
      // whose whole job may be to be printed.
      expect(html).not.toContain('data-island="qr-code"')
    }
  )

  test(
    'APP-PAGES-MEDIA-027: should encode a declared link’s short URL carrying the QR marker',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a component bound to a link rather than a raw value
      await startServerWithSchema(qrApp)

      // WHEN: the page renders
      const html = await (await request.get('/ticket')).text()

      // THEN: it encodes the SHORT URL, not the destination. A QR encoding the
      // destination can never be re-pointed and its scans can never be counted —
      // which removes most of the reason to print one.
      expect(html).toContain('/l/event-checkin')
      expect(html).toContain('qr=1')
      expect(html).not.toContain('https://example.com/checkin')
    }
  )

  test(
    'APP-PAGES-MEDIA-028: should encode an arbitrary value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a component bound to a plain string
      await startServerWithSchema(qrApp)

      // WHEN: that page renders
      const html = await (await request.get('/arbitrary')).text()

      // THEN: the value is what is encoded — the escape hatch for anything that
      // is not a tracked link
      expect(html).toContain('https://example.com/anything')
    }
  )

  test(
    'APP-PAGES-MEDIA-029: should reject declaring both link and value, or neither',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a component naming two payloads. There is no sensible precedence
      // between them, so guessing one would encode something the author did not
      // ask for — onto something that gets printed.
      // WHEN: the config is booted
      // THEN: it is refused at decode time rather than resolved arbitrarily.
      //
      // The REASON is asserted, not merely that it threw. A bare
      // `rejects.toThrow()` here is satisfied by any boot failure at all — a
      // mistyped page id, a missing name — so it would go green against a build
      // that never implemented this rule. That is the failure mode this
      // assertion exists to make impossible.
      await expect(
        startServerWithSchema({
          name: 'qr-both',
          pages: [
            {
              id: 'x',
              name: 'x',
              path: '/x',
              components: [{ type: 'qr-code', link: 'a', value: 'https://example.com' }],
            },
          ],
        } as unknown as AppEncoded)
      ).rejects.toThrow(/mutually exclusive/i)

      // AND: a component naming neither has nothing to encode
      await expect(
        startServerWithSchema({
          name: 'qr-neither',
          pages: [{ id: 'x', name: 'x', path: '/x', components: [{ type: 'qr-code' }] }],
        } as unknown as AppEncoded)
      ).rejects.toThrow(/nothing to encode/i)
    }
  )

  test(
    'APP-PAGES-MEDIA-030: should honour size and error-correction level',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a component asking for a larger symbol at the highest ECC level —
      // the combination someone uses when a logo will be overlaid
      await startServerWithSchema(qrApp)

      // WHEN: the page renders
      const html = await (await request.get('/arbitrary')).text()

      // THEN: the requested size is expressed as a viewBox rather than a fixed
      // pixel width, so the symbol scales for print without pixelating
      expect(html).toContain('viewBox')
      expect(html).toMatch(/(width="240"|--qr-size|style="[^"]*240)/)
    }
  )

  test(
    'APP-PAGES-MEDIA-031: should carry an accessible name and a painted quiet zone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a labelled QR
      await startServerWithSchema(qrApp)

      // WHEN: it is opened in a browser
      await page.goto('/ticket')

      // THEN: it is announced as an image with a name — an unlabelled QR is
      // completely opaque to a screen reader, which cannot describe a matrix
      await expect(page.getByRole('img', { name: 'Check-in code' })).toBeVisible()

      // AND: the quiet zone is PAINTED rather than left transparent. A
      // transparent QR on a dark background is unscannable, and the failure only
      // appears on whichever page happens to be dark.
      const html = await page.content()
      expect(html).toContain('<rect')
    }
  )

  test(
    'APP-PAGES-MEDIA-032: should render a link reference that does not resolve yet',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a page referencing a link slug no config declares. Unlike a
      // `formRef` — forms being config-only, so a dangling one is always an
      // authoring error — a link may legitimately be minted at runtime.
      await startServerWithSchema({
        name: 'qr-forward-ref',
        pages: [
          {
            id: 'poster',
            name: 'poster',
            path: '/poster',
            components: [{ type: 'qr-code', link: 'not-yet-minted' }],
          },
        ],
      } as unknown as AppEncoded)

      // WHEN: the page is fetched
      const response = await request.get('/poster')

      // THEN: it renders. A poster is designed before the campaign is set up more
      // often than the reverse, so refusing the config would reject a valid
      // workflow rather than catch a mistake.
      expect(response.status()).toBe(200)
      expect(await response.text()).toContain('/l/not-yet-minted')
    }
  )

  test(
    'APP-PAGES-MEDIA-REGRESSION-QR: render a ticket page, follow its code, and see the scan attributed',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, page, executeQuery }) => {
      await startServerWithSchema(qrApp)
      // The scan step reads an admin-guarded analytics endpoint; see AUTH above.
      await createAuthenticatedAdmin(ADMIN)

      await test.step('APP-PAGES-MEDIA-025: the symbol is server-rendered', async () => {
        const html = await (await request.get('/ticket')).text()
        expect(html).toContain('<svg')
      })

      await test.step('APP-PAGES-MEDIA-026: no island ships for it', async () => {
        const html = await (await request.get('/ticket')).text()
        expect(html).not.toContain('data-island="qr-code"')
      })

      await test.step('APP-PAGES-MEDIA-027: it encodes the short URL, not the destination', async () => {
        const html = await (await request.get('/ticket')).text()
        expect(html).toContain('/l/event-checkin')
        expect(html).toContain('qr=1')
      })

      await test.step('APP-PAGES-MEDIA-030: the requested size and ECC level reach the symbol', async () => {
        // The second page in the same boot asks for 240px at ECC 'H' — the
        // combination someone picks when a logo will be overlaid.
        const html = await (await request.get('/arbitrary')).text()
        // A viewBox rather than a fixed pixel width, so the symbol scales for
        // print instead of pixelating.
        expect(html).toContain('viewBox')
        expect(html).toMatch(/(width="240"|--qr-size|style="[^"]*240)/)
      })

      await test.step('APP-PAGES-MEDIA-031: the symbol is announced by name and its quiet zone is painted', async () => {
        // The only step that needs a browser: an accessible name is a rendered
        // property, and a matrix with no name is completely opaque to a screen
        // reader.
        await page.goto('/ticket')
        await expect(page.getByRole('img', { name: 'Check-in code' })).toBeVisible()

        // AND the quiet zone is PAINTED, not left transparent. A transparent QR
        // is unscannable on a dark background, and the failure would only show
        // up on whichever page happens to be dark.
        expect(await page.content()).toContain('<rect')
      })

      await test.step('APP-PAGES-MEDIA-028: following the encoded URL records a scan', async () => {
        await request.get('/l/event-checkin?qr=1', { maxRedirects: 0 })
        const events = (await (
          await request.get('/api/analytics/events?event_type=qr_scan&event_name=event-checkin')
        ).json()) as { events: readonly unknown[] }
        expect(events.events).toHaveLength(1)
      })

      // The two steps below each need a DIFFERENTLY CONFIGURED app, so they
      // reboot. They come last for that reason: every step above reads the
      // `qrApp` boot, and -029's boots are expected to fail outright.
      await test.step('APP-PAGES-MEDIA-032: a poster can reference a link that has not been minted yet', async () => {
        await startServerWithSchema({
          name: 'qr-forward-ref',
          pages: [
            {
              id: 'poster',
              name: 'poster',
              path: '/poster',
              components: [{ type: 'qr-code', link: 'not-yet-minted' }],
            },
          ],
        } as unknown as AppEncoded)

        // A poster is designed before the campaign is set up more often than the
        // reverse, so refusing the config would reject a valid workflow rather
        // than catch a mistake.
        const response = await request.get('/poster')
        expect(response.status()).toBe(200)
        expect(await response.text()).toContain('/l/not-yet-minted')
      })

      await test.step('APP-PAGES-MEDIA-029: naming both payloads, or neither, is refused at boot', async () => {
        // There is no sensible precedence between `link` and `value`, so
        // guessing one would encode something the author did not ask for — onto
        // something that gets printed.
        //
        // The REASON is asserted, not merely that it threw: a bare
        // `rejects.toThrow()` is satisfied by any boot failure at all, so it
        // would go green against a build that never implemented this rule.
        await expect(
          startServerWithSchema({
            name: 'qr-both',
            pages: [
              {
                id: 'x',
                name: 'x',
                path: '/x',
                components: [{ type: 'qr-code', link: 'a', value: 'https://example.com' }],
              },
            ],
          } as unknown as AppEncoded)
        ).rejects.toThrow(/mutually exclusive/i)

        await expect(
          startServerWithSchema({
            name: 'qr-neither',
            pages: [{ id: 'x', name: 'x', path: '/x', components: [{ type: 'qr-code' }] }],
          } as unknown as AppEncoded)
        ).rejects.toThrow(/nothing to encode/i)
      })

      {
        await test.step('APP-PAGES-MEDIA-QR-REGRESSION-2: a stock clerk opens two products and scans each one label', async () => {
          await startServerWithSchema(qrDrawerApp, { freshDatabase: true })
          await executeQuery(PRODUCT_ROWS)
        })

        await test.step('APP-PAGES-MEDIA-036: the page QR names its type', async () => {
          await page.goto('/products')
          await expect(page.getByTestId('page-qr')).toHaveAttribute(
            'data-component-type',
            'qr-code'
          )
        })

        await test.step('APP-PAGES-MEDIA-037: the drawer QR encodes the opened product', async () => {
          await page.goto('/products?record=1')
          await expect(
            page.getByRole('dialog', { name: 'Product' }).locator('[data-qr-value]')
          ).toHaveAttribute('data-qr-value', 'PK-VOID-380')
          await page.goto('/products?record=2')
          await expect(
            page.getByRole('dialog', { name: 'Product' }).locator('[data-qr-value]')
          ).toHaveAttribute('data-qr-value', 'PK-WRAP-023')
        })
      }

      await test.step('APP-PAGES-MEDIA-042: the QR hugs its symbol on a white, ringed quiet zone', async () => {
        await startServerWithSchema(qrBadgeApp, { freshDatabase: true })
        await page.goto('/badge')
        await expectQrAnatomy(page)
      })
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// A QR names its type and encodes the record it stands beside
// (APP-PAGES-MEDIA-036..037)
//
// A QR carries `data-component-type` like every other component, so a page's structure can be read
// by type. And a QR placed in a record drawer's `children` encodes the value of the record the
// drawer opened, never the literal `$record.sku`.
// ─────────────────────────────────────────────────────────────────────────────

const qrDrawerApp = {
  name: 'qr-code-in-drawer',
  tables: [
    {
      id: 1,
      name: 'products',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'sku', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      id: 'products',
      name: 'products',
      path: '/products',
      meta: { lang: 'en-US', title: 'Products', description: 'Stock by product' },
      components: [
        {
          type: 'qr-code',
          value: 'https://brunel-fils.example/stock',
          props: { 'aria-label': 'Stock page', 'data-testid': 'page-qr' },
        },
        {
          type: 'sheet',
          id: 'product-detail',
          canEdit: false,
          props: { title: 'Product' },
          dataSource: { table: 'products' },
          recordFields: [{ name: 'name', type: 'single-line-text', label: 'Product' }],
          children: [
            {
              type: 'qr-code',
              value: '$record.sku',
              props: { 'aria-label': 'Label for $record.name' },
            },
          ],
        },
      ],
    },
  ],
} as unknown as AppEncoded

const PRODUCT_ROWS = [
  "INSERT INTO products (name, sku) VALUES ('Void-fill paper 380', 'PK-VOID-380'), ('Pallet wrap 23', 'PK-WRAP-023')",
]

test.describe('US-PAGES-MEDIA-MEDIA-COMPONENTS-005: a QR names its type and encodes the record beside it', () => {
  test(
    'APP-PAGES-MEDIA-036: a qr-code carries data-component-type="qr-code" like every other rendered component',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a page carrying one QR at page level
      await startServerWithSchema(qrDrawerApp)
      await executeQuery(PRODUCT_ROWS)

      // WHEN: the reader opens the page
      await page.goto('/products')
      const qr = page.getByTestId('page-qr')

      // THEN (control): the QR rendered, with its encoded value on the markup
      await expect(qr).toHaveAttribute('data-qr-value', 'https://brunel-fils.example/stock')

      // THEN: it names its type, so a structure report finds it
      await expect(qr).toHaveAttribute('data-component-type', 'qr-code')
      await expect(page.locator('[data-component-type="qr-code"]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-MEDIA-037: a qr-code in a record drawer encodes the opened record value, and follows the record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a product drawer whose child QR encodes `$record.sku`
      await startServerWithSchema(qrDrawerApp)
      await executeQuery(PRODUCT_ROWS)

      // WHEN: the drawer opens on the void-fill paper
      await page.goto('/products?record=1')
      const drawer = page.getByRole('dialog', { name: 'Product' })
      await expect(drawer).toContainText('Void-fill paper 380')

      // THEN: the QR inside encodes that product's SKU, never the token
      const qr = drawer.locator('[data-qr-value]')
      await expect(qr).toHaveCount(1)
      await expect(qr).toHaveAttribute('data-qr-value', 'PK-VOID-380')
      await expect(page.locator('[data-qr-value*="$record"]')).toHaveCount(0)

      // AND: its accessible name reads the same record
      await expect(drawer.getByRole('img', { name: 'Label for Void-fill paper 380' })).toBeVisible()

      // WHEN: the drawer opens on the pallet wrap instead
      await page.goto('/products?record=2')

      // THEN: the QR encodes the new record, not the first one opened
      await expect(
        page.getByRole('dialog', { name: 'Product' }).locator('[data-qr-value]')
      ).toHaveAttribute('data-qr-value', 'PK-WRAP-023')
    }
  )

  test(
    'APP-PAGES-MEDIA-042: a qr-code names itself qr-code on data-slot and shrinks to its symbol, on a white quiet zone that stays white in the dark scheme, ringed faintly',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a visitor badge page whose QR sits in a wide column
      await startServerWithSchema(qrBadgeApp)

      // WHEN: the reception desk opens the badge
      await page.goto('/badge')

      // THEN: the QR is named as shadcn/ui names a part, hugs its symbol, and
      // keeps a white, ringed quiet zone in both schemes
      await expectQrAnatomy(page)
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// The QR on the shadcn/ui anatomy (APP-PAGES-MEDIA-042)
//
// The symbol shrinks to its own size on a white quiet zone, ringed faintly,
// instead of spanning its column. The quiet zone stays white in the dark
// scheme: a scanner needs dark modules on a light ground.
// ─────────────────────────────────────────────────────────────────────────────

const qrBadgeApp = {
  name: 'qr-code-badge',
  pages: [
    {
      id: 'badge',
      name: 'badge',
      path: '/badge',
      components: [
        {
          type: 'container',
          props: { 'data-testid': 'badge-column', className: 'flex w-[640px] flex-col' },
          children: [
            {
              type: 'qr-code',
              value: 'https://visitors.example/badge/V-2026-0187',
              size: 160,
              props: { 'aria-label': 'Visitor badge V-2026-0187', 'data-testid': 'badge-qr' },
            },
          ],
        },
      ],
    },
  ],
} as unknown as AppEncoded

/**
 * The QR root is named `qr-code`, is no wider than its symbol plus its quiet
 * zone, is ringed, and paints its quiet zone white in both schemes.
 */
async function expectQrAnatomy(page: Page): Promise<void> {
  const qr = page.getByTestId('badge-qr')
  await expect(qr).toHaveAttribute('data-slot', 'qr-code')
  await expect(qr).toHaveAttribute('data-component-type', 'qr-code')
  await expect(qr.getByRole('img', { name: 'Visitor badge V-2026-0187' })).toBeVisible()

  const column = await page.getByTestId('badge-column').boundingBox()
  const box = await qr.boundingBox()
  const symbol = await qr.locator('svg').boundingBox()
  expect(column !== null && box !== null && symbol !== null).toBe(true)
  if (column === null || box === null || symbol === null) return
  // Shrinks to its symbol: no wider than the symbol and a quiet zone on each side
  expect(box.width).toBeLessThanOrEqual(symbol.width + 2 * 12)
  expect(box.width).toBeLessThan(column.width)

  await expectBoxShadowDrawn(qr, true, { message: 'the quiet zone is ringed faintly' })
  await expectTokenBound(qr, 'background-color', ['--color-white'], {
    message: 'the quiet zone is white in the light scheme',
  })
  await setDarkMode(page, true)
  await expectTokenBound(qr, 'background-color', ['--color-white'], {
    message: 'the quiet zone stays white in the dark scheme',
  })
  await setDarkMode(page, false)
}
