/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the command-palette opt-out (`palette.enabled`).
 *
 * User Story: US-PAGES-COMMAND-PALETTE
 * Schema: src/domain/models/app/palette/index.ts
 *
 * The platform synthesizes a Cmd+K command palette and appends it to every page
 * by default. `palette: { enabled: false }` suppresses it so an app's own
 * search overlay can own the Cmd+K shortcut. These specs assert the render-time
 * gate: the synthesized `[data-command-palette-config]` is present by
 * default and absent when opted out.
 *
 * Access filtering (APP-PAGES-COMMAND-PALETTE-003..005): the palette's page list must hold only the
 * pages the caller may open. Covered by APP-PAGES-COMMAND-PALETTE-ACCESS-REGRESSION.
 */

const basePage = {
  id: '1',
  name: 'home',
  path: '/',
  components: [{ type: 'text', element: 'h1', content: 'Home' }],
} as const

/**
 * A local paper whose site mixes public pages with pages behind `access`
 * (APP-PAGES-COMMAND-PALETTE-003..005). The palette is appended to every page
 * with a "Go to" action per static page, so its page list is what an anonymous
 * visitor would learn about the pages they cannot open.
 */
const gazetteApp = {
  name: 'harbour-gazette',
  auth: { strategies: [{ type: 'emailAndPassword' }], roles: [{ name: 'editor' }] },
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      meta: { title: 'Harbour Gazette', description: 'Local news from the harbour district' },
      components: [{ type: 'text', element: 'h1', content: 'Harbour Gazette' }],
    },
    {
      id: '2',
      name: 'newsroom',
      path: '/newsroom',
      access: 'all',
      meta: { title: 'Newsroom', description: 'Every story we published this week' },
      components: [{ type: 'text', element: 'h1', content: 'Newsroom' }],
    },
    {
      id: '3',
      name: 'members',
      path: '/members',
      access: 'authenticated',
      meta: { title: 'Member Briefings', description: 'Weekly briefings for subscribers' },
      components: [{ type: 'text', element: 'h1', content: 'Member Briefings' }],
    },
    {
      id: '4',
      name: 'editorial',
      path: '/editorial',
      access: ['admin', 'editor'],
      meta: { title: 'Editorial Desk', description: 'Stories still being edited' },
      components: [{ type: 'text', element: 'h1', content: 'Editorial Desk' }],
    },
  ],
} as unknown as AppEncoded

/** The paths the rendered palette offers a "Go to" action for. */
const palettePagePaths = async (page: Page): Promise<readonly string[]> => {
  const config = page.locator('[data-command-palette-config]')
  await expect(config).toHaveCount(1)
  const parsed = JSON.parse((await config.textContent()) ?? '{}') as {
    readonly pages?: ReadonlyArray<{ readonly path: string }>
  }
  return (parsed.pages ?? []).map((entry) => entry.path)
}

test.describe('US-PAGES-COMMAND-PALETTE: Opt out of the platform command palette', () => {
  test(
    'APP-PAGES-COMMAND-PALETTE-001: an app with palette.enabled false renders no platform palette',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app that opts out of the platform command palette
      const config = {
        name: 'palette-opt-out',
        palette: { enabled: false },
        pages: [basePage],
      } as unknown as AppEncoded
      await startServerWithSchema(config)

      // WHEN: the page is rendered
      await page.goto('/')

      // THEN: no platform command-palette is appended (its SSR config <script>
      // marker is absent)
      await expect(page.locator('[data-command-palette-config]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-002: an app with the block omitted renders the platform palette',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app that leaves palette unset (default — enabled)
      const config = {
        name: 'palette-default-on',
        pages: [basePage],
      } as unknown as AppEncoded
      await startServerWithSchema(config)

      // WHEN: the page is rendered
      await page.goto('/')

      // THEN: the platform command-palette is appended (its SSR config <script>
      // marker is present)
      await expect(page.locator('[data-command-palette-config]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-003: an anonymous visitor is offered no page behind access',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, page }) => {
      // GIVEN: a paper with a member-only page and an editor-only page beside
      // its public ones
      await startServerWithSchema(gazetteApp)

      // WHEN: an anonymous visitor opens the home page
      const html = await (await request.get('/')).text()
      await page.goto('/')
      const paths = await palettePagePaths(page)

      // THEN: the palette offers the public pages (it is present and populated)
      expect(paths).toContain('/newsroom')

      // AND: neither gated page is offered, by path or by title, anywhere in
      // the page the visitor received
      expect(paths).not.toContain('/members')
      expect(paths).not.toContain('/editorial')
      expect(html).not.toContain('Member Briefings')
      expect(html).not.toContain('Editorial Desk')
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-004: a signed-in reader is offered the pages their session may open and no others',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedMember }) => {
      // GIVEN: the same paper, and a subscriber signed in with the member role
      await startServerWithSchema(gazetteApp)
      await createAuthenticatedMember({
        email: 'subscriber@harbour-gazette.test',
        password: 'Subscriber123!',
        name: 'Tomas Lindqvist',
      })

      // WHEN: the subscriber opens the home page
      await page.goto('/')
      const paths = await palettePagePaths(page)

      // THEN: the member-only page is offered, since a session opens it
      expect(paths).toContain('/members')

      // AND: the editor-only page is not, since the member role does not
      expect(paths).not.toContain('/editorial')
      expect(await page.content()).not.toContain('Editorial Desk')
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-005: a public page is offered to every caller, signed in or not',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedMember }) => {
      // GIVEN: the same paper, whose home page declares no access and whose
      // newsroom declares an access open to everyone
      await startServerWithSchema(gazetteApp)

      // WHEN: an anonymous visitor opens the home page
      await page.goto('/')

      // THEN: both public pages are offered
      expect(await palettePagePaths(page)).toEqual(expect.arrayContaining(['/', '/newsroom']))

      // WHEN: a subscriber signs in and opens the same page
      await createAuthenticatedMember({
        email: 'subscriber@harbour-gazette.test',
        password: 'Subscriber123!',
        name: 'Tomas Lindqvist',
      })
      await page.goto('/')

      // THEN: the public pages are still offered
      expect(await palettePagePaths(page)).toEqual(expect.arrayContaining(['/', '/newsroom']))
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE optimized test covering both the opted-out and default-on cases.
  // ==========================================================================
  test(
    'APP-PAGES-COMMAND-PALETTE-REGRESSION: the palette is gated by palette.enabled',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedMember }) => {
      await test.step('APP-PAGES-COMMAND-PALETTE-001: opted-out app renders no palette', async () => {
        const config = {
          name: 'palette-opt-out-regression',
          palette: { enabled: false },
          pages: [basePage],
        } as unknown as AppEncoded
        await startServerWithSchema(config)
        await page.goto('/')
        await expect(page.locator('[data-command-palette-config]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-COMMAND-PALETTE-002: default app renders the palette', async () => {
        const config = {
          name: 'palette-default-on-regression',
          pages: [basePage],
        } as unknown as AppEncoded
        // Re-boot: a different app — this step declares its own `config`
        await startServerWithSchema(config)
        await page.goto('/')
        await expect(page.locator('[data-command-palette-config]')).toHaveCount(1)
      })

      {
        await test.step('APP-PAGES-COMMAND-PALETTE-ACCESS-REGRESSION: the palette offers each caller only the pages they may open', async () => {
          await startServerWithSchema(gazetteApp, { freshDatabase: true })
        })

        await test.step('APP-PAGES-COMMAND-PALETTE-003: an anonymous visitor is offered no gated page', async () => {
          const html = await (await request.get('/')).text()
          await page.goto('/')
          const paths = await palettePagePaths(page)
          expect(paths).not.toContain('/members')
          expect(paths).not.toContain('/editorial')
          expect(html).not.toContain('Editorial Desk')
        })

        await test.step('APP-PAGES-COMMAND-PALETTE-005: the public pages are offered anonymously', async () => {
          await page.goto('/')
          expect(await palettePagePaths(page)).toEqual(expect.arrayContaining(['/', '/newsroom']))
        })

        await test.step('APP-PAGES-COMMAND-PALETTE-004: a subscriber is offered the member page, not the editor page', async () => {
          await createAuthenticatedMember({
            email: 'subscriber@harbour-gazette.test',
            password: 'Subscriber123!',
            name: 'Tomas Lindqvist',
          })
          await page.goto('/')
          const paths = await palettePagePaths(page)
          expect(paths).toEqual(expect.arrayContaining(['/', '/newsroom', '/members']))
          expect(paths).not.toContain('/editorial')
        })
      }

      {
        await test.step('APP-PAGES-COMMAND-PALETTE-ACCESS-REGRESSION-2: a member opens the claims desk and her palette names no field kept from her', async () => {
          await startServerWithSchema(claimsDeskApp, { freshDatabase: true })
          await createAuthenticatedMember({ email: 'theo@claims.example', name: 'Théo Marchal' })
        })

        await test.step('APP-PAGES-COMMAND-PALETTE-006: the audit note is not named', async () => {
          await page.goto('/')
          expect(await paletteFieldNames(page, 'claims')).toEqual(['description', 'cost_centre'])
        })
      }

      {
        await test.step('APP-PAGES-COMMAND-PALETTE-ACCESS-REGRESSION-3: a member opens the back office and his palette names no table kept from him', async () => {
          await startServerWithSchema(claimsAndPayrollApp, { freshDatabase: true })
          await createAuthenticatedMember({
            email: 'theo@backoffice.example',
            name: 'Théo Marchal',
          })
        })

        await test.step('APP-PAGES-COMMAND-PALETTE-007: the payroll table is not named', async () => {
          await page.goto('/')
          expect(await paletteTableNames(page)).toEqual(['claims'])
          expect(await page.content()).not.toContain('payroll_adjustments')
        })
      }

      {
        await test.step('APP-PAGES-COMMAND-PALETTE-009: a wildcard address is named in no page list', async () => {
          await startServerWithSchema(harbourPressApp, {
            freshDatabase: true,
            env: { PRESS_KIT_PASSWORD: PRESS_KIT_PASSWORD },
          })
          const html = await (await request.get('/')).text()
          await page.goto('/')
          const paths = await palettePagePaths(page)
          expect(paths).toContain('/archive')
          expect(paths.filter((path) => path.includes('*') || path.includes(':'))).toEqual([])
          expect(html).not.toContain('File Store')
        })

        await test.step('APP-PAGES-COMMAND-PALETTE-008: a page behind a shared password is named in no page list, before or after its password is typed', async () => {
          const html = await (await request.get('/')).text()
          await page.goto('/')
          expect(await palettePagePaths(page)).toContain('/archive')
          expect(await palettePagePaths(page)).not.toContain('/press-kit')
          expect(html).not.toContain('Press Kit for Journalists')
          await page.goto('/press-kit')
          await page.getByLabel('Password').fill(PRESS_KIT_PASSWORD)
          await page.getByRole('button', { name: 'Unlock' }).click()
          await expect(
            page.getByRole('heading', { name: 'Press Kit for Journalists' })
          ).toBeVisible()
          await page.goto('/')
          expect(await palettePagePaths(page)).toContain('/archive')
          expect(await palettePagePaths(page)).not.toContain('/press-kit')
        })
      }
    }
  )
})

// ============================================================================
// The palette names only the fields its reader may read
// (APP-PAGES-COMMAND-PALETTE-006)
//
// The palette's JSON config, embedded in every page, lists each table's text
// fields for its « create a record » dialog. A field a role may not read is
// left out for that role, as the records API leaves it out; DEC-254
// rules that the config carries only the fields the reader may read.
// ============================================================================

const claimsDeskApp = {
  name: 'claims-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'claims',
      fields: [
        { name: 'description', type: 'single-line-text' },
        { name: 'cost_centre', type: 'single-line-text' },
        { name: 'audit_note', type: 'long-text' },
      ],
      permissions: {
        read: 'authenticated',
        create: 'authenticated',
        fields: [{ field: 'audit_note', read: ['admin'], write: ['admin'] }],
      },
    },
  ],
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      meta: { title: 'Claims desk', description: 'Expense claims waiting for review' },
      components: [{ type: 'text', element: 'h1', content: 'Claims desk' }],
    },
  ],
} as unknown as AppEncoded

/** The field names the rendered palette lists for one table. */
const paletteFieldNames = async (page: Page, table: string): Promise<readonly string[]> => {
  const config = page.locator('[data-command-palette-config]')
  await expect(config).toHaveCount(1)
  const parsed = JSON.parse((await config.textContent()) ?? '{}') as {
    readonly tables?: ReadonlyArray<{
      readonly name: string
      readonly fields?: ReadonlyArray<{ readonly name: string }>
    }>
  }
  return (parsed.tables ?? [])
    .filter((entry) => entry.name === table)
    .flatMap((entry) => (entry.fields ?? []).map((field) => field.name))
}

test.describe('US-PAGES-COMMAND-PALETTE: the palette names readable fields only', () => {
  test(
    'APP-PAGES-COMMAND-PALETTE-006: the palette lists only the fields its reader may read, while an admin finds every one',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a claims desk whose audit note only an admin reads
      await startServerWithSchema(claimsDeskApp)

      // WHEN: Inès, an admin, opens the desk (control)
      await createAuthenticatedAdmin({ email: 'ines@claims.example', name: 'Inès Garnier' })
      await page.goto('/')

      // THEN: her palette lists all three fields
      expect(await paletteFieldNames(page, 'claims')).toEqual([
        'description',
        'cost_centre',
        'audit_note',
      ])

      // WHEN: Théo, a member, opens the same desk
      await createAuthenticatedMember({ email: 'theo@claims.example', name: 'Théo Marchal' })
      await page.goto('/')

      // THEN: his palette lists the two he may read, and the page never names the third
      expect(await paletteFieldNames(page, 'claims')).toEqual(['description', 'cost_centre'])
      expect(await page.content()).not.toContain('audit_note')
    }
  )
})

// ============================================================================
// The palette names only the tables its reader may read
// (APP-PAGES-COMMAND-PALETTE-007)
//
// The palette's JSON config lists a table only for a reader who may read it: the rule DEC-254 sets
// for a table's fields holds for the table itself (DEC-255).
// ============================================================================

/** The claims desk with a payroll table only an admin reads at all. */
const claimsAndPayrollApp = {
  name: 'claims-and-payroll',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'claims',
      fields: [
        { name: 'description', type: 'single-line-text' },
        { name: 'cost_centre', type: 'single-line-text' },
      ],
      permissions: { read: 'authenticated', create: 'authenticated' },
    },
    {
      id: 2,
      name: 'payroll_adjustments',
      fields: [
        { name: 'employee_ref', type: 'single-line-text' },
        { name: 'adjustment_reason', type: 'long-text' },
      ],
      permissions: { read: ['admin'], create: ['admin'] },
    },
  ],
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      meta: { title: 'Back office', description: 'Claims and payroll' },
      components: [{ type: 'text', element: 'h1', content: 'Back office' }],
    },
  ],
} as unknown as AppEncoded

/** The table names the rendered palette lists. */
const paletteTableNames = async (page: Page): Promise<readonly string[]> => {
  const config = page.locator('[data-command-palette-config]')
  await expect(config).toHaveCount(1)
  const parsed = JSON.parse((await config.textContent()) ?? '{}') as {
    readonly tables?: ReadonlyArray<{ readonly name: string }>
  }
  return (parsed.tables ?? []).map((entry) => entry.name)
}

test.describe('US-PAGES-COMMAND-PALETTE: the palette names readable tables only', () => {
  test(
    'APP-PAGES-COMMAND-PALETTE-007: the palette lists only the tables its reader may read, never the name or the fields of a table kept from them, while an admin finds every one',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a back office whose payroll adjustments only an admin reads
      await startServerWithSchema(claimsAndPayrollApp)

      // WHEN: Inès, an admin, opens it (control)
      await createAuthenticatedAdmin({ email: 'ines@backoffice.example', name: 'Inès Garnier' })
      await page.goto('/')

      // THEN: her palette lists both tables, the payroll table with its fields
      expect(await paletteTableNames(page)).toEqual(['claims', 'payroll_adjustments'])
      expect(await paletteFieldNames(page, 'payroll_adjustments')).toEqual([
        'employee_ref',
        'adjustment_reason',
      ])

      // WHEN: Théo, a member, opens the same back office
      await createAuthenticatedMember({ email: 'theo@backoffice.example', name: 'Théo Marchal' })
      await page.goto('/')

      // THEN: his palette lists the claims, with their fields (control)
      expect(await paletteTableNames(page)).toEqual(['claims'])
      expect(await paletteFieldNames(page, 'claims')).toEqual(['description', 'cost_centre'])

      // AND: the page never names the payroll table nor its fields
      const html = await page.content()
      expect(html).not.toContain('payroll_adjustments')
      expect(html).not.toContain('employee_ref')
      expect(html).not.toContain('adjustment_reason')
    }
  )
})

// ============================================================================
// The palette names only pages its reader is served, at addresses that open
// (APP-PAGES-COMMAND-PALETTE-008, -009)
//
// The palette's page list is judged by each page's access rule. The list leaves out a page behind a
// password, before and after the password is typed, and every address that is not one page.
// ============================================================================

const PRESS_KIT_PASSWORD = 'harbour-press-2026'

/** A harbour paper with a public archive, a press kit behind a password, and a file store. */
const harbourPressApp = {
  name: 'harbour-press',
  env: [{ key: 'PRESS_KIT_PASSWORD', description: 'Press kit password', required: true }],
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      meta: { title: 'Harbour Gazette', description: 'Local news from the harbour district' },
      components: [{ type: 'text', element: 'h1', content: 'Harbour Gazette' }],
    },
    {
      id: '2',
      name: 'archive',
      path: '/archive',
      meta: { title: 'Story Archive', description: 'Every story since 1998' },
      components: [{ type: 'text', element: 'h1', content: 'Story Archive' }],
    },
    {
      id: '3',
      name: 'press-kit',
      path: '/press-kit',
      access: { require: 'all', password: '$env.PRESS_KIT_PASSWORD' },
      meta: { title: 'Press Kit for Journalists', description: 'Logos and photos' },
      components: [{ type: 'text', element: 'h1', content: 'Press Kit for Journalists' }],
    },
    {
      id: '4',
      name: 'files',
      path: '/files/*',
      meta: { title: 'File Store', description: 'Every file the paper keeps' },
      components: [{ type: 'text', element: 'h1', content: 'File Store' }],
    },
  ],
} as unknown as AppEncoded

test.describe('US-PAGES-COMMAND-PALETTE: the palette names the pages its reader is served', () => {
  test(
    'APP-PAGES-COMMAND-PALETTE-008: a page behind a shared password is named in no page list, by path or by title, before or after its password is typed, while the public pages are listed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, page }) => {
      // GIVEN: the paper, its press kit behind a password
      await startServerWithSchema(harbourPressApp, {
        env: { PRESS_KIT_PASSWORD: PRESS_KIT_PASSWORD },
      })

      // WHEN: a visitor who has not typed the password opens the home page
      const html = await (await request.get('/')).text()
      await page.goto('/')

      // THEN: the archive is listed (the list is populated), the press kit is not
      expect(await palettePagePaths(page)).toContain('/archive')
      expect(await palettePagePaths(page)).not.toContain('/press-kit')
      expect(html).not.toContain('Press Kit for Journalists')

      // WHEN: she types the password at the press kit, then goes home
      await page.goto('/press-kit')
      await page.getByLabel('Password').fill(PRESS_KIT_PASSWORD)
      await page.getByRole('button', { name: 'Unlock' }).click()
      await expect(page.getByRole('heading', { name: 'Press Kit for Journalists' })).toBeVisible()
      await page.goto('/')

      // THEN: the list still leaves it out: it is reached at its own address
      expect(await palettePagePaths(page)).toContain('/archive')
      expect(await palettePagePaths(page)).not.toContain('/press-kit')
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-009: a page whose address is a pattern, a wildcard or a parameter, is named in no page list, since no single page opens at it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, page }) => {
      // GIVEN: the paper, its file store declared at /files/*
      await startServerWithSchema(harbourPressApp, {
        env: { PRESS_KIT_PASSWORD: PRESS_KIT_PASSWORD },
      })

      // WHEN: a visitor opens the home page
      const html = await (await request.get('/')).text()
      await page.goto('/')
      const paths = await palettePagePaths(page)

      // THEN: the archive is listed, and the wildcard address is not, by path or by title
      expect(paths).toContain('/archive')
      expect(paths.filter((path) => path.includes('*') || path.includes(':'))).toEqual([])
      expect(html).not.toContain('File Store')
    }
  )
})
