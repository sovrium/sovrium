/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the Native Admin Dashboard system-config mount (ADR-021 runtime plumbing).
 *
 * Source: docs/user-stories/as-business-admin/admin/dashboard/system-config-mount.md,
 *         src/infrastructure/server/route-setup/
 *
 * Per ADR-021 the dashboard is dogfooded: a platform-provided system app config,
 * embedded in the binary (the `with { type: 'file' }` pattern, materialized via
 * the `isCompiled` path — NOT `isBundled`), is auto-mounted at `/_admin` into
 * every booted app. This US owns that mount: the foundation the shell, sidebar,
 * and every Data surface render on top of.
 *
 * The decisive property these specs lock is that the dashboard config is a
 * platform-owned, embedded artifact DISTINCT from (and independent of) the
 * operator's own config — the mount renders the same regardless of the operator's
 * pages. The dashboard is a pure operational Data console (config code-only,
 * ADR-022): the mount has no operator-editable config that could break it.
 *
 * -005 .. -008 hold the REMOVAL half of that contract. The console's base path is FIXED at
 * `/_admin` — it is neither placeable nor duplicable — so `admin` records one decision and
 * nothing else. Exactly two switches take the console away, deliberately at two different
 * altitudes: `admin: false` in the config (the app declares it has no console) and
 * `SOVRIUM_ADMIN=off` in the environment (the deployment does). The environment WINS, and
 * never fails boot for disagreeing. And because the mount owns its whole subtree, an
 * operator `pages[]` / `forms[]` / `redirects[].from` route underneath it is a NAMED boot
 * failure rather than a silently shadowed page: the operator can neither break nor degrade
 * the console.
 *
 * Two vacuity guards run through all of them. Every `404` / `not.toContain`
 * absence is paired with a positive control on the same server — the operator's
 * own page answering 200, their table routes listed in the OpenAPI document —
 * because a server that never booted, or a document that came back empty,
 * produces the same 404 and the same missing substring. And the kill-switch and
 * `admin: false` cases assert against a SIGNED-IN admin, never an anonymous
 * caller: anonymous is 404 on a live console too (S1), so it proves nothing.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Dashboard Admin' }

/** A minimal operator app — no page at `/` — to prove the mount is config-independent. */
const minimalApp = {
  name: 'admin-dashboard-mount-minimal-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
} as const

/** A page-rich operator app — defines pages at `/` — to prove the mount renders the same. */
const pageRichApp = {
  name: 'admin-dashboard-mount-pagerich-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'deals', fields: [{ name: 'amount', type: 'single-line-text' }] }],
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [{ type: 'text', element: 'h1', content: 'Operator landing page' }],
    },
  ],
} as const

/**
 * The operator's own public page, reused by every removal case below as the
 * live-server control: it proves the server booted and is serving the operator's
 * config, so a 404 on `/_admin` is the console's absence and not a dead server.
 */
const operatorStatusPage = {
  id: '1',
  name: 'status-board',
  path: '/status-board',
  components: [{ type: 'text', element: 'h1', content: 'Operator status board' }],
} as const

/**
 * The console served, declared explicitly, beside an operator page.
 *
 * `admin: true` is the spelling of the default. Stating it is what makes the
 * kill-switch case discriminating: nothing in this config explains a 404.
 */
const consoleServedApp = {
  name: 'admin-dashboard-mount-served-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
  pages: [operatorStatusPage],
  admin: true,
} as const

/** The console taken away by config: `admin: false` serves it nowhere. */
const adminDisabledApp = {
  name: 'admin-dashboard-mount-disabled-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
  pages: [operatorStatusPage],
  admin: false,
} as const

/**
 * The console DECLARED on in config — so nothing in the schema explains a 404 —
 * and taken away only by the operator's `SOVRIUM_ADMIN=off` environment.
 */
const killSwitchApp = {
  name: 'admin-dashboard-mount-kill-switch-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
  pages: [operatorStatusPage],
  admin: true,
} as const

/**
 * The collision: an operator page whose path falls INSIDE the `/_admin` mount's
 * subtree. Boot must refuse, naming both the mount and the offending page.
 */
const collidingPageApp = {
  name: 'admin-dashboard-mount-collision-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: '1',
      name: 'reports',
      path: '/_admin/reports',
      components: [{ type: 'text', element: 'h1', content: 'Operator reports' }],
    },
  ],
} as const

/**
 * The console mount's absence from the operator OpenAPI document, asserted on
 * the document's STRUCTURE rather than on its text. The console is a set of
 * pages under `/_admin`; leaking it would mean an operation path, or a server
 * base URL, under that prefix. A bare substring check on the serialised
 * document is the wrong instrument: the published `/api/admin/*` reads carry
 * an `_admin` envelope field in their response schemas, which is API contract,
 * not the console mount.
 *
 * The positive control is a real operation path for the operator's
 * `contacts` table, so an empty or errored document cannot pass the absence
 * on its own.
 */
const expectOpenApiListsTablesButNotTheConsoleMount = (document: {
  readonly paths?: Readonly<Record<string, unknown>>
  readonly servers?: ReadonlyArray<{ readonly url?: string }>
}) => {
  const paths = Object.keys(document.paths ?? {})
  expect(paths.some((path) => path.includes('contacts'))).toBe(true)
  expect(paths.filter((path) => path === '/_admin' || path.startsWith('/_admin/'))).toEqual([])
  const serverUrls = (document.servers ?? []).map((server) => server.url ?? '')
  expect(serverUrls.filter((url) => /\/_admin(\/|$)/.test(url))).toEqual([])
}

test.describe('US-ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT: embed + auto-mount the dashboard at /_admin', () => {
  test(
    'ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-001: /_admin renders from the embedded system config, not the operator config',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a minimal operator app booted with an admin
      await startServerWithSchema(minimalApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the dashboard route
      const response = await page.goto('/_admin')

      // THEN: the embedded dashboard config renders a shell surface (200 + content),
      // even though the operator's own config defines no page at `/_admin`
      expect(response?.status()).toBe(200)
      await expect(page.getByRole('main')).toBeVisible()
      await expect(page.getByRole('navigation', { name: 'Console' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-002: /_admin is reachable independent of the operator config',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a page-rich operator app (defines its own page at `/`)
      await startServerWithSchema(pageRichApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the operator's own page, then the dashboard
      const operatorPage = await page.goto('/')
      expect(operatorPage?.status()).toBe(200)
      await expect(page.getByRole('heading', { name: 'Operator landing page' })).toBeVisible()

      const dashboard = await page.goto('/_admin')

      // THEN: the dashboard still renders the embedded shell — the mount does not
      // depend on (and is not shadowed by) the operator's own page config
      expect(dashboard?.status()).toBe(200)
      await expect(page.getByRole('main')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-003: the embedded dashboard surfaces are NOT exposed in the operator API',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a minimal operator app booted, admin signed in
      await startServerWithSchema(minimalApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the operator-facing OpenAPI document
      const openapi = await page.request.get('/api/openapi.json')
      expect(openapi.status()).toBe(200)
      const document = await openapi.json()

      // THEN: the operator surface exposes their own table routes (contacts) but
      // never the dashboard's own `/_admin` mount — the dashboard config is
      // platform-owned, embedded, and never merged into the operator's schema
      expectOpenApiListsTablesButNotTheConsoleMount(document)
    }
  )

  test(
    'ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-005: admin: false removes the console — /_admin is 404 for a signed-in admin, not just for anonymous',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app that switches the console off in config, booted with an admin
      await startServerWithSchema(adminDisabledApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the SIGNED-IN admin opens the console path. The signed-in caller is
      // the whole point: anonymous gets 404 from a live console too, so an
      // anonymous probe could not tell "switched off" from "switched on".
      const shell = await page.goto('/_admin')

      // THEN: nothing is mounted there — 404, the same answer any unrouted path gives
      expect(shell?.status()).toBe(404)

      // AND: the server is up and the session is real — the operator's own page
      // still serves, so the 404 above is the console's absence, not a dead server
      const operatorPage = await page.goto('/status-board')
      expect(operatorPage?.status()).toBe(200)
      await expect(page.getByRole('heading', { name: 'Operator status board' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-006: SOVRIUM_ADMIN=off wins over admin: true — boot stays green and /_admin is 404 for a signed-in admin',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app that DECLARES the console on — so the config alone would
      // serve it — booted under the operator's environment kill switch. The two
      // switches sit at different altitudes on purpose: an operator locked out of
      // a host they control must be able to switch the console off without a
      // config deploy, and a config saying `true` must not override that.
      await startServerWithSchema(killSwitchApp, {
        adminBootstrap: ADMIN,
        env: { SOVRIUM_ADMIN: 'off' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the signed-in admin opens the console path
      const shell = await page.goto('/_admin')

      // THEN: the environment wins over the config — the console is not served
      expect(shell?.status()).toBe(404)

      // AND: boot did NOT fail over the contradiction. The server answered the
      // request above and is serving the operator's config normally, which is
      // what separates "the kill switch won" from "the app refused to start".
      const operatorPage = await page.goto('/status-board')
      expect(operatorPage?.status()).toBe(200)
      await expect(page.getByRole('heading', { name: 'Operator status board' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-007: an operator page inside the mount subtree is a named boot failure, never a silently shadowed route',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an operator page at `/_admin/reports` — inside the mount's subtree,
      // which the mount owns whole
      // WHEN: the server attempts to start
      // THEN: startup is REFUSED, and the message names both sides of the collision
      // so the operator can act on it. Shadowing silently is the failure this
      // forbids: the operator would ship a page that never renders, or — worse —
      // one that displaces part of the console they need to diagnose it.
      // Startup rejection IS the readback.
      await expect(startServerWithSchema(collidingPageApp)).rejects.toThrow(
        /admin mount "\/_admin".*page "reports"/
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-008: the mount path does not leak into the sitemap or the operator OpenAPI document',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app serving the console beside one public operator page, admin signed in
      await startServerWithSchema(consoleServedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the crawler-facing sitemap is read
      const sitemap = await page.request.get('/sitemap.xml')
      expect(sitemap.status()).toBe(200)
      const sitemapXml = await sitemap.text()

      // THEN: it advertises the operator's own page and not the console. The
      // positive control matters: an empty or errored sitemap would satisfy the
      // absence on its own.
      expect(sitemapXml).toContain('/status-board')
      expect(sitemapXml).not.toContain('_admin')

      // WHEN: the operator-facing OpenAPI document is read
      const openapi = await page.request.get('/api/openapi.json')
      expect(openapi.status()).toBe(200)
      const document = await openapi.json()

      // THEN: same shape — the operator's table routes are there, the console is
      // not. Serving the console must not widen the operator's public surface by
      // one byte.
      expectOpenApiListsTablesButNotTheConsoleMount(document)
    }
  )

  // The operator menu's links are moved onto the mount's base
  // (`src/domain/models/app/admin/mount-hrefs.ts`), those inside a `navigate` action
  // included.
  test(
    'ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-009: every navigation action in the console resolves inside the mount base',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a minimal operator app — one with no page of its own at
      // `/profile`, which is the ordinary case and the one that makes the
      // failure visible rather than merely wrong
      await startServerWithSchema(minimalApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console and the operator menu in its sidebar
      await page.goto('/_admin')
      const trigger = page.getByTestId('operator-menu').getByRole('button').first()
      await trigger.click()

      // THEN: "My profile" points INSIDE the mount. The console authors it as
      // `{ type: 'navigate', path: '/profile' }` — mount-relative, like every
      // other link it writes — so the mount has to move it onto its base before
      // the menu island renders it into `<a href>`. Left where it is authored it
      // addresses the OPERATOR's `/profile`, which is a different application.
      const myAccount = page.getByRole('menuitem', { name: 'My profile' })
      await expect(myAccount).toBeVisible()
      await expect(myAccount).toHaveAttribute('href', '/_admin/profile')

      // AND: "My data" is moved the same way. The menu carries no external item (it
      // holds My profile, My data and Sign out), so the "external targets stay
      // external" half of this criterion is left to the platform's own navigate-action
      // specs.
      await expect(page.getByRole('menuitem', { name: 'My data' })).toHaveAttribute(
        'href',
        '/_admin/gdpr'
      )

      // WHEN: the admin follows the row, as an operator would
      await myAccount.click()

      // THEN: they land on the console's own profile page, still inside the
      // console — not on the operator's app. The page opens its outline at an
      // `h1` naming the page, "My profile", rather than the operator's name
      // (ADMIN-DASHBOARD-DATA-NAV-016 owns that heading contract; this criterion
      // only reads it to prove which page answered).
      //
      // It discriminates in the direction this test cares about: the
      // operator's own app has no `/profile` at all, so the console's profile
      // heading can only have come from the console's page.
      await expect(page).toHaveURL(/\/_admin\/profile$/)
      await expect(page.getByRole('heading', { level: 1, name: 'My profile' })).toBeVisible()

      // AND — THE CONTROL that makes the two href assertions above mean
      // something. The unprefixed link's destination is a real request to the
      // operator's own app, and on this app there is nothing there. Without
      // this, `href === '/_admin/profile'` reads as a cosmetic preference
      // rather than the difference between a working row and a dead one.
      const hostProfile = await page.goto('/profile')
      expect(hostProfile?.status()).toBe(404)
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the embedded mount.
  // FUNCTIONAL only — no pixel baseline (see
  // docs/architecture/testing-strategy/19-per-platform-snapshots.md).
  // ==========================================================================
  test(
    'ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-REGRESSION: the embedded dashboard mounts at /_admin independent of the operator config, and is removable only by the operator',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      await test.step('ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-001: /_admin renders from the embedded config on a minimal app', async () => {
        await startServerWithSchema(minimalApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const response = await page.goto('/_admin')
        expect(response?.status()).toBe(200)
        await expect(page.getByRole('main')).toBeVisible()
        await expect(page.getByRole('navigation', { name: 'Console' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-002: /_admin is reachable independent of the operator config', async () => {
        // The minimal app booted above defines no page at `/`; the dashboard still mounts at `/_admin`,
        // proving the mount does not depend on (and is not shadowed by) the operator's own page config.
        const reopened = await page.goto('/_admin')
        expect(reopened?.status()).toBe(200)
        await expect(page.getByRole('main')).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-003: the operator API never exposes the dashboard mount', async () => {
        const openapi = await page.request.get('/api/openapi.json')
        expect(openapi.status()).toBe(200)
        const document = await openapi.json()
        expectOpenApiListsTablesButNotTheConsoleMount(document)
      })

      await test.step('ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-009: the console navigation actions resolve inside the mount base', async () => {
        // Still the minimal app booted above — the one with no `/profile` of its
        // own, which is what makes the unprefixed link observably dead rather
        // than merely wrong.
        await page.goto('/_admin')
        await page.getByTestId('operator-menu').getByRole('button').first().click()

        // Mount-relative when authored, mount-absolute when served...
        const myAccount = page.getByRole('menuitem', { name: 'My profile' })
        await expect(myAccount).toHaveAttribute('href', '/_admin/profile')

        await expect(page.getByRole('menuitem', { name: 'My data' })).toHaveAttribute(
          'href',
          '/_admin/gdpr'
        )

        await myAccount.click()
        await expect(page).toHaveURL(/\/_admin\/profile$/)

        // The control: the unprefixed destination really is nothing on this app.
        const hostProfile = await page.goto('/profile')
        expect(hostProfile?.status()).toBe(404)
      })

      // The removal half needs differently-configured servers, so the flow
      // restarts below: `admin: false` and the kill switch each need their own
      // boot, and the collision case kills the server, so it goes last.
      await test.step('ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-008: the mount does not leak into the sitemap or the operator OpenAPI document', async () => {
        await startServerWithSchema(consoleServedApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        const sitemap = await page.request.get('/sitemap.xml')
        expect(sitemap.status()).toBe(200)
        const sitemapXml = await sitemap.text()
        expect(sitemapXml).toContain('/status-board')
        expect(sitemapXml).not.toContain('_admin')

        const openapi = await page.request.get('/api/openapi.json')
        expect(openapi.status()).toBe(200)
        const document = await openapi.json()
        expectOpenApiListsTablesButNotTheConsoleMount(document)
      })

      await test.step('ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-005: admin: false removes the console for a signed-in admin', async () => {
        await startServerWithSchema(adminDisabledApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const shell = await page.goto('/_admin')
        expect(shell?.status()).toBe(404)
        const operatorPage = await page.goto('/status-board')
        expect(operatorPage?.status()).toBe(200)
        await expect(page.getByRole('heading', { name: 'Operator status board' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-006: SOVRIUM_ADMIN=off wins over admin: true, boot stays green', async () => {
        await startServerWithSchema(killSwitchApp, {
          adminBootstrap: ADMIN,
          env: { SOVRIUM_ADMIN: 'off' },
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const shell = await page.goto('/_admin')
        expect(shell?.status()).toBe(404)
        const operatorPage = await page.goto('/status-board')
        expect(operatorPage?.status()).toBe(200)
        await expect(page.getByRole('heading', { name: 'Operator status board' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-007: an operator page inside the mount subtree is a named boot failure', async () => {
        // Last: this boot is REFUSED, so it leaves no server behind for a later step.
        await expect(startServerWithSchema(collidingPageApp)).rejects.toThrow(
          /admin mount "\/_admin".*page "reports"/
        )
      })
    }
  )
})
