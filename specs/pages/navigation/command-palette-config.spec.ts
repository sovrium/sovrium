/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the AUTHORED `command` component — the palette, under the
 * name shadcn/ui gives it. Its old name, `command-palette`, is refused at boot
 * naming it (`-007`).
 *
 * Source: src/domain/models/app/pages/components/component-types/navigation/command-palette.ts
 * Source: src/presentation/render/page/page-component-filters.tsx — appends the
 *         synthesized palette, and suppresses the append when the page authors one
 * Source: src/presentation/render/registry/command-palette-component.tsx
 * Source: src/presentation/render/page/command-palette-capture.ts
 * Source: src/presentation/islands/command/command-island.tsx — the overlay, in both modes
 *
 * The palette is synthesized by default: appended to every page by the renderer, with `palette: {
 * enabled: false }` to switch it off. Those two states cannot express "the palette on this page
 * searches MY endpoint".
 *
 * Declaring the component is the third state. Three properties follow, and each
 * is a test below rather than a claim:
 *
 *  1. **Exactly one palette.** Authoring one suppresses the append; two
 *     palettes on one ⌘K is a defect, not a composition.
 *  2. **`search` is a MODE.** It hosts a search island and drops the built-in
 *     quick actions, because both would answer the same keystroke. The built-in
 *     mode is an island too, deferred: nothing mounts until the first ⌘K.
 *  3. **The mobile drawer is not the palette's passenger.** The sidebar drawer toggle does not
 *   depend on the palette: a page with a sidebar and no palette has its burger, or, on a viewport
 *   where the sidebar is hidden, it would have no navigation at all.
 */

/** A page that authors the palette in its built-in quick-action mode. */
const authoredPaletteApp = {
  name: 'authored-palette-app',
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Home', description: 'A page authoring its own palette' },
      components: [
        { type: 'text', element: 'h1', content: 'Welcome' },
        { type: 'command', props: { id: 'page-palette' } },
      ],
    },
  ],
} as const

/** A page whose palette searches an app-owned endpoint instead. */
const searchPaletteApp = {
  name: 'search-palette-app',
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Catalogue', description: 'A page whose palette searches' },
      components: [
        { type: 'text', element: 'h1', content: 'Catalogue' },
        {
          type: 'command',
          props: { id: 'page-palette' },
          search: {
            endpoint: '/api/search',
            placeholder: 'Search the catalogue',
            kindLabels: { table: 'Tables', page: 'Pages' },
          },
        },
      ],
    },
  ],
} as const

/**
 * A sidebar page with NO palette of any kind. The drawer markers are the ones
 * the toggle script already keys on, set here through ordinary component props
 * so the behaviour is asserted at the level any app can reach.
 */
const drawerWithoutPaletteApp = {
  name: 'drawer-without-palette-app',
  palette: { enabled: false },
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Home', description: 'A sidebar page with no palette' },
      components: [
        {
          type: 'button',
          props: { id: 'burger', 'data-dashboard-burger': 'true' },
          label: 'Open navigation',
        },
        {
          type: 'sidebar',
          props: { id: 'app-sidebar', 'data-dashboard-aside': 'true', className: 'hidden md:flex' },
          groups: [{ label: 'Overview', items: [{ label: 'Home', href: '/' }] }],
        },
      ],
    },
  ],
} as const

/**
 * The search page with its palette declared under `type`, for the refusal of
 * the type's old name. Typed loosely on purpose: the component under test is
 * one the union refuses.
 */
const searchPaletteTyped = (type: string) =>
  ({
    ...searchPaletteApp,
    pages: [
      {
        ...searchPaletteApp.pages[0],
        components: [
          searchPaletteApp.pages[0].components[0],
          { ...searchPaletteApp.pages[0].components[1], type },
        ],
      },
    ],
  }) as unknown as AppEncoded

test.describe('US-PAGES-NAVIGATION-COMMAND-PALETTE-CONFIG: Authored Command Palette', () => {
  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-001: a page authoring a palette carries exactly one, not two',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page that declares its own command-palette
      await startServerWithSchema(authoredPaletteApp)

      // WHEN: the page is served
      await page.goto('/')

      // THEN: the engine did not also append its own — one ⌘K, one palette
      await expect(page.locator('[data-command-palette-config]')).toHaveCount(1)
      await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-002: search mode carries the declared endpoint and drops the built-in quick actions',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the SAME page shape in each mode, so the difference asserted
      // below is the `search` key and nothing else.

      // WHEN: the palette declares no search — the built-in quick-action mode
      await startServerWithSchema(authoredPaletteApp)
      await page.goto('/')
      const builtIn = await page.locator('[data-command-palette-config]').first().textContent()

      // THEN: it publishes the app's navigable pages for "Go to <page>", and
      // mounts no island on load (its overlay is a deferred island, mounted only
      // when the first ⌘K asks for it)
      expect(builtIn).toContain('"pages"')
      await expect(page.locator('[data-island]')).toHaveCount(0)

      // WHEN: the palette declares a search endpoint
      await startServerWithSchema(searchPaletteApp)
      await page.goto('/')
      const searching = await page.locator('[data-command-palette-config]').first().textContent()

      // THEN: the declared endpoint and group headings reach the client, and an
      // island now hosts the overlay
      expect(searching).toContain('/api/search')
      expect(searching).toContain('Tables')
      await expect(page.locator('[data-island]')).toHaveCount(1)
      // AND: the built-in quick-action payload is gone — two runtimes bound to
      // one ⌘K would open two overlays on the same keystroke
      expect(searching).not.toContain('"pages"')
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-003: a page authoring no palette still gets the platform one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app that authors no palette and does not opt out
      await startServerWithSchema({
        name: 'default-palette-app',
        pages: [
          {
            id: 'home',
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'No authored palette' },
            components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
          },
        ],
      })

      // WHEN: the page is served
      await page.goto('/')

      // THEN: the appended palette is still there — authoring is opt-in
      await expect(page.locator('[data-command-palette-config]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-004: the ⌘K open-capture is emitted in both modes, and the built-in palette mounts only when ⌘K is pressed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a search-mode palette, whose overlay is an island and therefore
      // only listens once hydrated
      await startServerWithSchema(searchPaletteApp)
      await page.goto('/')

      // THEN: a synchronous head script records a ⌘K that lands before hydration
      const searchingHead = await page.locator('head').innerHTML()
      expect(searchingHead).toContain('sovrium:open-command-palette')

      // WHEN: the same page instead uses the built-in quick-action palette
      await startServerWithSchema(authoredPaletteApp)
      await page.goto('/')

      // THEN: the same capture script is emitted — one opener serves both modes
      const builtInHead = await page.locator('head').innerHTML()
      expect(builtInHead).toContain('sovrium:open-command-palette')

      // AND: nothing mounts on load — the built-in palette costs the page no
      // island until somebody asks for it
      await expect(page.locator('[data-island]')).toHaveCount(0)

      // WHEN: the visitor presses ⌘K
      await page.keyboard.press('ControlOrMeta+k')

      // THEN: the built-in palette opens, focused on its search field
      const palette = page.getByRole('dialog', { name: 'Command palette' })
      await expect(palette).toBeVisible()
      await expect(palette.getByRole('combobox')).toBeFocused()
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-005: the mobile sidebar drawer works on a page with no palette',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a mobile viewport and a page with a sidebar and no palette at all
      await page.setViewportSize({ width: 390, height: 844 })
      await startServerWithSchema(drawerWithoutPaletteApp)
      await page.goto('/')

      // The sidebar is hidden at this width, so the burger is the only way in
      const aside = page.locator('#app-sidebar')
      await expect(aside).toBeHidden()

      // WHEN: the burger is clicked
      await page.locator('#burger').click()

      // THEN: the drawer opens — the toggle is the sidebar's own behaviour and
      // does not travel inside the command palette's script
      await expect(aside).toBeVisible()
      await expect(aside).toHaveAttribute('data-mobile-open', 'true')

      // WHEN: Escape is pressed
      await page.keyboard.press('Escape')

      // THEN: it closes again
      await expect(aside).toBeHidden()
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-006: a cross-origin search endpoint is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a palette pointed at another origin
      const boot = startServerWithSchema({
        name: 'cross-origin-palette-app',
        pages: [
          {
            id: 'home',
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Palette pointed elsewhere' },
            components: [{ type: 'command', search: { endpoint: 'https://search.example.com/q' } }],
          },
        ],
      })

      // WHEN/THEN: boot refuses, naming the rule — the palette queries this
      // instance, and a config that says otherwise is wrong offline
      await expect(boot).rejects.toThrow(/endpoint/)
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-012: type: command-palette is refused at boot, naming type: command',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the catalogue palette declared under the type's old name, its
      // search block unchanged. The old name is assembled from pieces so no
      // migration sweep over this file rewrites the input under test.
      const retired = searchPaletteTyped(['command', 'palette'].join('-'))

      // WHEN: the app boots
      // THEN: the boot fails, and the message names `command` and says every
      // key carries over — renaming `type` is the whole migration
      const boot = startServerWithSchema(retired)
      await expect(boot).rejects.toThrow(
        /`command-palette` is now `command`, a search across everything, opened from the keyboard: the name shadcn\/ui gives it\./
      )
      await expect(boot).rejects.toThrow(
        /rename the `type` to `command` and change nothing else; every key\s+carries over unchanged/
      )
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-REGRESSION: an app places, points and suppresses its own palette',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      executeQuery,
    }) => {
      await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-001: exactly one palette on the page', async () => {
        await startServerWithSchema(authoredPaletteApp)
        await page.goto('/')
        await expect(page.locator('[data-command-palette-config]')).toHaveCount(1)
      })

      await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-004: the built-in palette is captured in the head and mounts on ⌘K', async () => {
        const head = await page.locator('head').innerHTML()
        expect(head).toContain('sovrium:open-command-palette')
        await expect(page.locator('[data-island]')).toHaveCount(0)
        await page.keyboard.press('ControlOrMeta+k')
        const palette = page.getByRole('dialog', { name: 'Command palette' })
        await expect(palette).toBeVisible()
        await expect(palette.getByRole('combobox')).toBeFocused()
        await page.keyboard.press('Escape')
      })

      await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-002: search mode carries the endpoint and hosts an island', async () => {
        await startServerWithSchema(searchPaletteApp)
        await page.goto('/')
        const config = await page.locator('[data-command-palette-config]').first().textContent()
        expect(config).toContain('/api/search')
        expect(config).not.toContain('"pages"')
        await expect(page.locator('[data-island]')).toHaveCount(1)
        expect(await page.locator('head').innerHTML()).toContain('sovrium:open-command-palette')
      })

      await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-003: an app authoring nothing keeps the platform palette', async () => {
        await startServerWithSchema({
          name: 'default-palette-regression-app',
          pages: [
            {
              id: 'home',
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'No authored palette' },
              components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
            },
          ],
        })
        await page.goto('/')
        await expect(page.locator('[data-command-palette-config]')).toHaveCount(1)
      })

      await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-005: a palette-less sidebar page still has a working drawer', async () => {
        await page.setViewportSize({ width: 390, height: 844 })
        await startServerWithSchema(drawerWithoutPaletteApp)
        await page.goto('/')
        const aside = page.locator('#app-sidebar')
        await expect(aside).toBeHidden()
        await page.locator('#burger').click()
        await expect(aside).toBeVisible()
      })

      {
        // ── Story: APP-PAGES-COMMAND-PALETTE-CONFIG-REGRESSION-2 (-007..-011). It runs before -006
        // and -012, whose boots are meant to fail.
        await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-REGRESSION-2: an operator jumps to invoices and copies the workspace link from authored command groups — APP-PAGES-COMMAND-PALETTE-CONFIG-007: named groups in declared order', async () => {
          await startServerWithSchema(commandGroupsApp, { freshDatabase: true })
          const dialog = await openCommand(page)
          await expect(
            dialog.getByRole('group', { name: 'Navigate' }).getByRole('option')
          ).toHaveText([/Invoices/, /Customers/])
        })

        await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-010: shortcuts are keycaps', async () => {
          await expect(
            page
              .getByRole('dialog')
              .getByRole('option', { name: /Invoices/ })
              .locator('kbd')
          ).toHaveText(['G', 'I'])
        })

        await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-011: typing narrows and hides an empty group', async () => {
          const dialog = page.getByRole('dialog')
          await dialog.getByRole('combobox').fill('invo')
          await expect(dialog.getByRole('option')).toHaveText([/Invoices/])
          await expect(dialog.getByRole('group', { name: 'Actions' })).toBeHidden()
        })

        await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-008: Enter follows the href', async () => {
          await page.keyboard.press('Enter')
          await expect(page).toHaveURL(/\/invoices$/)
        })

        await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-009: an action item runs and closes the command', async () => {
          const dialog = await openCommand(page)
          await dialog.getByRole('option', { name: /Copy the workspace link/ }).click()
          await expect(page.getByText('Workspace link copied')).toBeVisible()
          await expect(dialog).toBeHidden()
        })

        await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-023: typing a group’s name keeps that group’s items and hides the others', async () => {
          const dialog = await openCommand(page)
          await dialog.getByRole('combobox').fill('actions')
          await expect(
            dialog.getByRole('group', { name: 'Actions' }).getByRole('option')
          ).toHaveText([/Copy the workspace link/])
          await expect(dialog.getByRole('group', { name: 'Navigate' })).toBeHidden()
          await dialog.getByRole('combobox').fill('navig')
          await expect(dialog.getByRole('option')).toHaveText([/Invoices/, /Customers/])
        })
      }

      await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-006: a cross-origin search endpoint is refused at boot', async () => {
        const boot = startServerWithSchema({
          name: 'cross-origin-palette-regression-app',
          pages: [
            {
              id: 'home',
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Palette pointed elsewhere' },
              components: [
                { type: 'command', search: { endpoint: 'https://search.example.com/q' } },
              ],
            },
          ],
        })
        await expect(boot).rejects.toThrow(/endpoint/)
      })

      {
        // ── Story: APP-PAGES-COMMAND-PALETTE-CONFIG-013 … -016, the command's own anatomy
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-013: the search field is one field, framed once', async () => {
          await startServerWithSchema(commandGroupsApp, { freshDatabase: true })
          const dialog = await openCommand(page)
          const reading = await fieldFrames(dialog.getByRole('combobox'))
          expect(reading.input).toEqual([])
          expect(reading.frames.length).toBeLessThanOrEqual(1)
        })

        await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-014: one highlighted item, moved by the pointer', async () => {
          const dialog = page.getByRole('dialog')
          await dialog.getByRole('option', { name: /Customers/ }).hover()
          await expect(dialog.locator('[role="option"][aria-selected="true"]')).toHaveCount(1)
          await expect(dialog.getByRole('option', { name: /Customers/ })).toHaveAttribute(
            'aria-selected',
            'true'
          )
        })

        await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-015: keyboard hints in a footer, in the page language', async () => {
          const dialog = page.getByRole('dialog')
          await expect(dialog.locator('kbd').filter({ hasText: 'Esc' })).toHaveCount(1)
          await expect(dialog).toContainText('navigate')
          await startServerWithSchema(frenchCommandGroupsApp, { freshDatabase: true })
          await expect(await openCommand(page)).toContainText('naviguer')
        })

        await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-028: a command item description is drawn under its label and found by typing', async () => {
          await startServerWithSchema(describedItemsApp, { freshDatabase: true })
          await page.goto('/')
          await page.keyboard.press('ControlOrMeta+k')
          const palette = page.getByRole('dialog', { name: 'Command palette' })
          await expect(palette).toBeVisible()
          const users = palette.getByRole('option', { name: /Users/ })
          await expect(users).toContainText('Accounts and roles')
          await palette.getByRole('combobox').fill('who did')
          await expect(palette.getByRole('option', { name: /Audit log/ })).toBeVisible()
          await expect(users).toHaveCount(0)
        })

        await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-016: hits sharing an id or a link, no duplicate key', async () => {
          const warnings: string[] = []
          page.on('console', (message) => {
            if (/same key/i.test(message.text())) warnings.push(message.text())
          })
          await startServerWithSchema(searchPaletteApp, { freshDatabase: true })
          await page.route('**/api/search**', (route) =>
            route.fulfill({ status: 200, json: { ...SHARED_ID_SEARCH } })
          )
          await page.goto('/')
          await page.keyboard.press('ControlOrMeta+k')
          await page.getByRole('dialog').getByRole('combobox').fill('oak')
          await expect(page.getByRole('option', { name: 'Oakwood Joinery' })).toBeVisible()
          await expect(page.getByRole('option', { name: 'Priya Oakes' })).toBeVisible()
          expect(warnings).toEqual([])
          await page.unrouteAll({ behavior: 'ignoreErrors' })
        })
      }

      {
        // ── Story: APP-PAGES-COMMAND-PALETTE-CONFIG-REGRESSION-3 (-017..-021): a visitor finds a
        // record, keeps the shortcuts, and asks the assistant about the words they typed.
        await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-REGRESSION-3 + APP-PAGES-COMMAND-PALETTE-CONFIG-020: the ask item reads its empty label before anything is typed', async () => {
          await startServerWithSchema(searchWithGroupsApp, { freshDatabase: true })
          const dialog = await openCatalogueCommand(page)
          await expect(
            dialog.getByRole('option', { name: 'Ask about this catalogue', exact: true })
          ).toHaveCount(1)
          await expect(dialog.getByRole('option', { name: /Search the help/ })).toHaveCount(0)
        })

        await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-019: the signed-in shortcut is not offered to an anonymous visitor', async () => {
          await expect(page.getByRole('option', { name: 'Payroll' })).toHaveCount(0)
          expect(await paletteConfigText(page)).not.toContain('/payroll')
        })

        await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-017: typing keeps the authored groups above the results', async () => {
          const dialog = page.getByRole('dialog')
          await dialog.getByRole('combobox').fill('oak')
          await expect(dialog.getByRole('option', { name: 'Oak dining table' })).toBeVisible()
          await expect(dialog.getByRole('option', { name: 'Invoices' })).toHaveCount(0)
          expect(await groupIsAbove(dialog, 'Ask the assistant', 'Records')).toBe(true)
        })

        await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-023: beside a search that finds nothing, a group’s name keeps its items and no line claims nothing was found', async () => {
          const dialog = page.getByRole('dialog')
          await dialog.getByRole('combobox').fill('shortcuts')
          await expect(dialog.locator('[data-slot="command-list"]')).toHaveAttribute(
            'data-search-state',
            'settled'
          )
          await expect(dialog.getByRole('option', { name: 'Invoices' })).toBeVisible()
          await expect(dialog.getByText(/No results for/)).toHaveCount(0)
        })

        await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-021: the ask item carries the typed words to its address', async () => {
          const dialog = page.getByRole('dialog')
          await dialog.getByRole('combobox').fill('oak & teak')
          await dialog
            .getByRole('option', { name: 'Ask "oak & teak" about this catalogue' })
            .click()
          expect(new URL(page.url()).searchParams.get('q')).toBe('oak & teak')
        })

        await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-019: a signed-in reader is offered the shortcut', async () => {
          await createAuthenticatedUser({
            email: 'ines.moreau@catalogue.test',
            password: 'Catalogue123!',
            name: 'Ines Moreau',
          })
          const dialog = await openCatalogueCommand(page)
          await expect(dialog.getByRole('option', { name: 'Payroll' })).toBeVisible()
        })

        await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-018: on a host with no AI provider the gated group is never sent', async () => {
          await page.unrouteAll({ behavior: 'ignoreErrors' })
          await startServerWithSchema(searchWithGroupsApp, {
            freshDatabase: true,
            env: { AI_PROVIDER: '' },
          })
          const dialog = await openCatalogueCommand(page)
          await expect(dialog.getByRole('group', { name: 'Ask the assistant' })).toHaveCount(0)
          expect(await paletteConfigText(page)).not.toContain('Ask the assistant')
          await expect(dialog.getByRole('option', { name: 'Invoices' })).toBeVisible()
          await page.unrouteAll({ behavior: 'ignoreErrors' })
        })
      }

      await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-012: type: command-palette is refused at boot, naming type: command', async () => {
        await expect(
          startServerWithSchema(searchPaletteTyped(['command', 'palette'].join('-')))
        ).rejects.toThrow(/`command-palette` is now `command`/)
      })

      await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-022: the result list says whether a search is idle, in flight or settled, and is busy only while a search is in flight', async () => {
        // GIVEN: a catalogue whose palette searches its own endpoint, and an
        // endpoint that holds its answer until the test releases it — so the
        // in-flight state lasts long enough to be read, whatever the machine
        await startServerWithSchema(searchPaletteApp, { freshDatabase: true })
        let releaseSearch: (() => void) | undefined
        const searchHeld = new Promise<void>((resolve) => {
          releaseSearch = resolve
        })
        await page.route('**/api/search**', async (route) => {
          const q = new URL(route.request().url()).searchParams.get('q') ?? ''
          if (q.startsWith('oak')) {
            await searchHeld
            await route.fulfill({ status: 200, json: { ...SHARED_ID_SEARCH } })
            return
          }
          await route.fulfill({ status: 200, json: { query: q, groups: [] } })
        })

        await page.goto('/')
        await page.keyboard.press('ControlOrMeta+k')
        const dialog = page.getByRole('dialog')
        const input = dialog.getByRole('combobox')
        await expect(input).toBeFocused()
        const list = dialog.locator('[data-slot="command-list"]')

        // THEN: with nothing typed, the list is idle and not busy
        await expect(list).toHaveAttribute('data-search-state', 'idle')
        await expect(list).not.toHaveAttribute('aria-busy', 'true')

        // WHEN: the visitor types a term whose answer has not arrived yet
        await input.fill('oak')

        // THEN: the list reports the search in flight, and is busy
        await expect(list).toHaveAttribute('data-search-state', 'searching')
        await expect(list).toHaveAttribute('aria-busy', 'true')

        // WHEN: the answer arrives
        releaseSearch?.()

        // THEN: the list is settled, no longer busy, and holds the results
        await expect(list).toHaveAttribute('data-search-state', 'settled')
        await expect(list).not.toHaveAttribute('aria-busy', 'true')
        await expect(dialog.getByRole('option', { name: 'Oak dining table' })).toBeVisible()

        // WHEN: the visitor types a term nothing matches
        await input.fill('zzz-nothing-matches-this')

        // THEN: once the list is settled again, it shows its no-results line —
        // the state a reader can wait on before asserting the empty answer
        await expect(list).toHaveAttribute('data-search-state', 'settled')
        await expect(list).not.toHaveAttribute('aria-busy', 'true')
        await expect(list.getByRole('status')).toHaveText(
          'No results for “zzz-nothing-matches-this”'
        )
        await expect(dialog.getByRole('option', { name: 'Oak dining table' })).toHaveCount(0)
      })

      // The workshop boots once per step: each starts from its own rows and people.
      const boot: typeof startServerWithSchema = (schema, options) =>
        startServerWithSchema(schema, { ...options, freshDatabase: true })

      await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-024: one Records group lists every readable table, each named', async () => {
        await expectOneRecordsGroup({
          page,
          startServerWithSchema: boot,
          createAuthenticatedMember,
          executeQuery,
        })
      })

      await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-025: a row or a value the reader may not read is never a result', async () => {
        await expectOnlyReadableResults({
          page,
          startServerWithSchema: boot,
          createAuthenticatedViewer,
          executeQuery,
        })
      })

      await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-026: one search for the settled words', async () => {
        await expectOneSettledSearch({
          page,
          startServerWithSchema: boot,
          createAuthenticatedMember,
          executeQuery,
        })
      })

      await test.step('APP-PAGES-COMMAND-PALETTE-CONFIG-027: "Create new record in" only where the reader may create', async () => {
        await expectCreateWhereAllowed({
          page,
          startServerWithSchema: boot,
          createAuthenticatedMember,
          createAuthenticatedViewer,
        })
      })
    }
  )
})

// ── Authored groups ─────────────────
//
// The placed palette, `command`, takes `groups` (Reference: shadcn/ui Command). The tests below
// read roles, keycaps and the address the page ends on, never the overlay's markup.

const workspaceCommand = {
  type: 'command',
  props: { id: 'workspace-command' },
  groups: [
    {
      label: 'Navigate',
      items: [
        { label: 'Invoices', icon: 'receipt', href: '/invoices', shortcut: ['G', 'I'] },
        { label: 'Customers', icon: 'users', href: '/customers', shortcut: ['G', 'C'] },
      ],
    },
    {
      label: 'Actions',
      items: [
        {
          label: 'Copy the workspace link',
          icon: 'link',
          action: { type: 'toast', message: 'Workspace link copied' },
        },
      ],
    },
  ],
}

/** A workspace with a home page carrying the authored command, and the pages it navigates to. */
const commandGroupsApp = {
  name: 'command-groups-app',
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Workspace', description: 'A workspace with command groups' },
      components: [
        { type: 'text', element: 'h1', content: 'Workspace' },
        workspaceCommand as unknown,
      ],
    },
    {
      id: 'invoices',
      name: 'invoices',
      path: '/invoices',
      meta: { lang: 'en-US', title: 'Invoices', description: 'All invoices' },
      components: [{ type: 'text', element: 'h1', content: 'Invoices' }],
    },
    {
      id: 'customers',
      name: 'customers',
      path: '/customers',
      meta: { lang: 'en-US', title: 'Customers', description: 'All customers' },
      components: [{ type: 'text', element: 'h1', content: 'Customers' }],
    },
  ],
} as const

/** Open the command with the keystroke the platform binds to it. */
const openCommand = async (page: Page) => {
  await page.goto('/')
  await page.keyboard.press('ControlOrMeta+k')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  return dialog
}

test.describe('US-PAGES-NAVIGATION-COMMAND-PALETTE-CONFIG: authored command groups', () => {
  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-007: authored groups render as named groups holding their items in order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A workspace whose command declares a Navigate and an Actions group
      await startServerWithSchema(commandGroupsApp)

      // WHEN: The operator opens the command
      const dialog = await openCommand(page)

      // THEN: Each group is named by its label and holds its own items, in order
      const navigate = dialog.getByRole('group', { name: 'Navigate' })
      await expect(navigate.getByRole('option')).toHaveText([/Invoices/, /Customers/])
      const actions = dialog.getByRole('group', { name: 'Actions' })
      await expect(actions.getByRole('option')).toHaveText([/Copy the workspace link/])
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-008: pressing Enter on an item with an href navigates to it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The open command
      await startServerWithSchema(commandGroupsApp)
      const dialog = await openCommand(page)

      // WHEN: The operator types the page name and presses Enter
      await dialog.getByRole('combobox').fill('Customers')
      await page.keyboard.press('Enter')

      // THEN: The page it points at is open
      await expect(page).toHaveURL(/\/customers$/)
      await expect(page.getByRole('heading', { name: 'Customers' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-009: choosing an item with an action runs it and closes the command',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The open command
      await startServerWithSchema(commandGroupsApp)
      const dialog = await openCommand(page)

      // WHEN: The operator chooses the copy action
      await dialog.getByRole('option', { name: /Copy the workspace link/ }).click()

      // THEN: The action ran — its toast is shown — and the command closed
      await expect(page.getByText('Workspace link copied')).toBeVisible()
      await expect(dialog).toBeHidden()
      await expect(page).toHaveURL(/\/$/)
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-010: an item shortcut is drawn as keycaps beside its label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A workspace with an authored command
      await startServerWithSchema(commandGroupsApp)

      // WHEN: The operator opens the command
      const dialog = await openCommand(page)

      // THEN: The Invoices item carries one keycap per key of its shortcut …
      const invoices = dialog.getByRole('option', { name: /Invoices/ })
      await expect(invoices.locator('kbd')).toHaveText(['G', 'I'])

      // … and the action item, which declares none, carries no keycap
      await expect(
        dialog.getByRole('option', { name: /Copy the workspace link/ }).locator('kbd')
      ).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-011: typing narrows the items across groups and hides a group left with no match',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The open command, both groups showing
      await startServerWithSchema(commandGroupsApp)
      const dialog = await openCommand(page)
      await expect(dialog.getByRole('group', { name: 'Actions' })).toBeVisible()

      // WHEN: The operator types part of a page name
      await dialog.getByRole('combobox').fill('invo')

      // THEN: Only the matching item is left, under its own group's name …
      await expect(dialog.getByRole('option')).toHaveText([/Invoices/])
      await expect(dialog.getByRole('group', { name: 'Navigate' })).toBeVisible()

      // … and the group with nothing left to offer is gone
      await expect(dialog.getByRole('group', { name: 'Actions' })).toBeHidden()
    }
  )

  // A reader looking for "help" or "actions" types the word a group is named
  // by, not the label of an item they have not seen yet.
  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-023: typing a group’s name keeps every item of that group, under its name, and hides the groups it does not name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The open command, both groups showing
      await startServerWithSchema(commandGroupsApp)
      const dialog = await openCommand(page)
      await expect(dialog.getByRole('group', { name: 'Navigate' })).toBeVisible()

      // WHEN: The operator types the name of the Actions group, which no item
      // label contains
      await dialog.getByRole('combobox').fill('actions')

      // THEN: The group's item is kept, under the group's name …
      const actions = dialog.getByRole('group', { name: 'Actions' })
      await expect(actions.getByRole('option')).toHaveText([/Copy the workspace link/])

      // … and the group the word does not name is gone
      await expect(dialog.getByRole('group', { name: 'Navigate' })).toBeHidden()

      // WHEN: The operator types the start of the other group's name
      await dialog.getByRole('combobox').fill('navig')

      // THEN: Both of its items are kept, in order
      await expect(dialog.getByRole('option')).toHaveText([/Invoices/, /Customers/])

      // WHEN: Beside a search that finds nothing, the reader types a group's name
      await startServerWithSchema(searchWithGroupsApp, { freshDatabase: true })
      const searched = await openCatalogueCommand(page)
      await searched.getByRole('combobox').fill('shortcuts')
      await expect(searched.locator('[data-slot="command-list"]')).toHaveAttribute(
        'data-search-state',
        'settled'
      )

      // THEN: The group's item is kept, and no line claims nothing was found
      await expect(searched.getByRole('option', { name: 'Invoices' })).toBeVisible()
      await expect(searched.getByText(/No results for/)).toHaveCount(0)
    }
  )
})

// ── The command's own anatomy: one field, one highlight, keyboard hints ─────
//
// Reference: shadcn/ui Command. Its input is ONE field: a search glyph and a
// borderless input inside one frame, focus shown once. Its list highlights ONE
// item, the one cmdk marks `data-selected`, whether the keyboard or the pointer
// moved it there. Its dialog tells a first-time reader which keys drive it.

/** The same workspace, its pages written in French. */
const frenchCommandGroupsApp = {
  ...commandGroupsApp,
  name: 'command-groups-fr-app',
  pages: commandGroupsApp.pages.map((entry) => ({
    ...entry,
    meta: { ...entry.meta, lang: 'fr-FR' },
  })),
}

/**
 * What draws a visible frame, from the input up to the command root, while the
 * input is focused — a border wider than zero, a box-shadow layer, or an
 * outline, each in a colour that is not fully transparent. The input itself is
 * reported apart. Each entry names the element and what it draws, so a failure
 * says which frame is the extra one.
 */
const fieldFrames = (input: Locator): Promise<{ input: string[]; frames: string[] }> =>
  input.evaluate((element) => {
    const ctx = document.createElement('canvas').getContext('2d')

    const opaque = (colour: string): boolean => {
      if (ctx === null) return colour !== 'transparent'
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = 'rgba(0, 0, 0, 0)'
      ctx.fillStyle = colour
      ctx.fillRect(0, 0, 1, 1)
      return (ctx.getImageData(0, 0, 1, 1).data[3] ?? 0) > 0
    }
    // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page; hoisting it out of the serialised callback would make it unreachable at runtime
    const shadowLayers = (shadow: string): string[] => {
      if (shadow === 'none') return []
      const layers: string[] = []
      let depth = 0
      let current = ''
      for (const char of shadow) {
        if (char === '(') depth += 1
        if (char === ')') depth -= 1
        if (char === ',' && depth === 0) {
          layers.push(current.trim())
          current = ''
        } else current += char
      }
      layers.push(current.trim())
      return layers
    }

    const draws = (node: Element): string[] => {
      const style = getComputedStyle(node)
      const found: string[] = []
      for (const side of ['top', 'right', 'bottom', 'left']) {
        if (
          Number.parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0 &&
          opaque(style.getPropertyValue(`border-${side}-color`))
        ) {
          found.push(`border-${side}`)
        }
      }
      for (const layer of shadowLayers(style.boxShadow)) {
        const colour = layer
          .replace(/(-?[\d.]+px\s*)+/g, '')
          .replace('inset', '')
          .trim()
        const lengths = (layer.match(/-?[\d.]+px/g) ?? []).map(Number.parseFloat)
        if (lengths.some((length) => length !== 0) && opaque(colour)) found.push('box-shadow')
      }
      if (
        style.outlineStyle !== 'none' &&
        Number.parseFloat(style.outlineWidth) > 0 &&
        opaque(style.outlineColor)
      ) {
        found.push('outline')
      }
      return found
    }
    const frames: string[] = []
    for (
      let node: Element | null = element.parentElement;
      node !== null && node.getAttribute('data-slot') !== 'command';
      node = node.parentElement
    ) {
      const drawn = draws(node)
      if (drawn.length > 0) {
        frames.push(`${node.getAttribute('data-slot') ?? node.tagName}: ${drawn.join(' ')}`)
      }
    }
    return { input: draws(element), frames }
  })

/** The computed background of an element, as the page paints it. */
const groundOf = (element: Locator): Promise<string> =>
  element.evaluate((node) => getComputedStyle(node).backgroundColor)

/**
 * A catalogue search that answers the two collisions a row key can fall into:
 * two hits sharing one id — a product and a supplier, both row 7 of their own
 * table — and two hits sharing one link — two people whose rows both lead to
 * the one `/users` list page.
 */
const SHARED_ID_SEARCH = {
  query: 'oak',
  groups: [
    {
      type: 'record',
      results: [
        {
          type: 'record',
          entityId: '7',
          title: 'Oak dining table',
          href: '/products/7',
          updatedAt: '2026-10-01T09:00:00.000Z',
        },
        {
          type: 'record',
          entityId: '7',
          title: 'Oakwood Joinery',
          href: '/suppliers/7',
          updatedAt: '2026-10-02T09:00:00.000Z',
        },
      ],
    },
    {
      type: 'user',
      results: [
        {
          type: 'user',
          entityId: 'usr_oakley',
          title: 'Oakley Martin',
          href: '/users',
          updatedAt: '2026-10-03T09:00:00.000Z',
        },
        {
          type: 'user',
          entityId: 'usr_oakes',
          title: 'Priya Oakes',
          href: '/users',
          updatedAt: '2026-10-04T09:00:00.000Z',
        },
      ],
    },
  ],
}

test.describe('US-PAGES-NAVIGATION-COMMAND-PALETTE-CONFIG: the command anatomy', () => {
  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-013: the search field is one field: the focused input draws no frame of its own, and one frame at most surrounds it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the workspace with its authored command
      await startServerWithSchema(commandGroupsApp)

      // WHEN: the operator opens the command — the field takes focus
      const dialog = await openCommand(page)
      const field = dialog.getByRole('combobox')
      await expect(field).toBeFocused()

      // THEN: the input itself draws no border, ring or outline — it is the
      // text area of the field, not a second field inside it
      const reading = await fieldFrames(field)
      expect(reading.input, 'the focused input draws a frame of its own').toEqual([])

      // AND: at most one frame surrounds it, so focus is shown once
      expect(
        reading.frames.length,
        `the field is framed twice: ${reading.frames.join('; ')}`
      ).toBeLessThanOrEqual(1)
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-014: exactly one item is highlighted at a time, and pointing at an item moves that one highlight rather than adding a second',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the open command, three items in two groups
      await startServerWithSchema(commandGroupsApp)
      const dialog = await openCommand(page)
      const options = dialog.getByRole('option')
      await expect(options).toHaveCount(3)

      // THEN: one item is selected on arrival, and only one
      await expect(dialog.locator('[role="option"][aria-selected="true"]')).toHaveCount(1)
      const invoices = dialog.getByRole('option', { name: /Invoices/ })
      const customers = dialog.getByRole('option', { name: /Customers/ })
      const copy = dialog.getByRole('option', { name: /Copy the workspace link/ })
      const resting = await groundOf(copy)

      // WHEN: the operator points at Customers
      await customers.hover()

      // THEN: the selection moves there — still one selected item
      await expect(customers).toHaveAttribute('aria-selected', 'true')
      await expect(customers).toHaveAttribute('data-selected', 'true')
      await expect(dialog.locator('[role="option"][aria-selected="true"]')).toHaveCount(1)
      await expect(invoices).not.toHaveAttribute('aria-selected', 'true')

      // WHEN: with the pointer still resting on Customers, the operator presses
      // the down arrow
      await page.keyboard.press('ArrowDown')

      // THEN: the copy action is the one selected item …
      await expect(copy).toHaveAttribute('aria-selected', 'true')
      await expect(dialog.locator('[role="option"][aria-selected="true"]')).toHaveCount(1)

      // … and Customers, still under the pointer, paints no highlight of its
      // own: it rests on the ground an unselected item rests on
      await expect.poll(() => groundOf(customers)).toBe(resting)
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-015: the command shows its keyboard hints in a footer, in the page language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the workspace with its authored command, in English
      await startServerWithSchema(commandGroupsApp)

      // WHEN: the operator opens the command
      const dialog = await openCommand(page)

      // THEN: below the list, the keys that drive it are drawn as keycaps, each
      // beside what it does
      const hints = dialog.locator('kbd')
      await expect(hints.filter({ hasText: '↑' })).toHaveCount(1)
      await expect(hints.filter({ hasText: '↓' })).toHaveCount(1)
      await expect(hints.filter({ hasText: '↵' })).toHaveCount(1)
      await expect(hints.filter({ hasText: 'Esc' })).toHaveCount(1)
      await expect(dialog).toContainText('navigate')
      await expect(dialog).toContainText('open')
      await expect(dialog).toContainText('close')
      const list = await dialog.getByRole('listbox').boundingBox()
      const esc = await hints.filter({ hasText: 'Esc' }).boundingBox()
      expect(list && esc).toBeTruthy()
      if (!list || !esc) return
      expect(esc.y).toBeGreaterThanOrEqual(list.y + list.height - 1)

      // AND: the hints are not options — the arrows never land on them
      await expect(dialog.getByRole('option')).toHaveCount(3)

      // WHEN: the same command is opened on a French page
      await startServerWithSchema(frenchCommandGroupsApp)
      const french = await openCommand(page)

      // THEN: the hints read in French
      await expect(french).toContainText('naviguer')
      await expect(french).toContainText('ouvrir')
      await expect(french).toContainText('fermer')
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-016: search results sharing an id, or sharing a link, are all listed, and React reports no duplicate key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a catalogue whose palette searches its own endpoint, and an
      // endpoint answering a product and a supplier that are both row 7
      const warnings: string[] = []
      page.on('console', (message) => {
        if (message.type() === 'error' || message.type() === 'warning') {
          warnings.push(message.text())
        }
      })
      await startServerWithSchema(searchPaletteApp)
      await page.route('**/api/search**', (route) =>
        route.fulfill({ status: 200, json: { ...SHARED_ID_SEARCH } })
      )

      // WHEN: the visitor searches for "oak"
      await page.goto('/')
      await page.keyboard.press('ControlOrMeta+k')
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('combobox').fill('oak')

      // THEN: both hits are listed, each its own option
      await expect(dialog.getByRole('option', { name: 'Oak dining table' })).toBeVisible()
      await expect(dialog.getByRole('option', { name: 'Oakwood Joinery' })).toBeVisible()

      // AND: the two people whose rows lead to the same list page are both
      // listed too — a link is not an identity
      await expect(dialog.getByRole('option', { name: 'Oakley Martin' })).toBeVisible()
      await expect(dialog.getByRole('option', { name: 'Priya Oakes' })).toBeVisible()

      // AND: the list was built with a key per hit — React logged no warning
      // about two children with the same key
      expect(warnings.filter((text) => /same key/i.test(text))).toEqual([])

      // AND: each hit still leads to its own record
      await dialog.getByRole('option', { name: 'Oakwood Joinery' }).click()
      await expect(page).toHaveURL(/\/suppliers\/7$/)
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-022: the result list says whether a search is idle, in flight or settled, and is busy only while a search is in flight',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a catalogue whose palette searches its own endpoint, and an
      // endpoint that holds its answer until the test releases it — so the
      // in-flight state lasts long enough to be read, whatever the machine
      await startServerWithSchema(searchPaletteApp)
      let releaseSearch: (() => void) | undefined
      const searchHeld = new Promise<void>((resolve) => {
        releaseSearch = resolve
      })
      await page.route('**/api/search**', async (route) => {
        const q = new URL(route.request().url()).searchParams.get('q') ?? ''
        if (q.startsWith('oak')) {
          await searchHeld
          await route.fulfill({ status: 200, json: { ...SHARED_ID_SEARCH } })
          return
        }
        await route.fulfill({ status: 200, json: { query: q, groups: [] } })
      })

      await page.goto('/')
      await page.keyboard.press('ControlOrMeta+k')
      const dialog = page.getByRole('dialog')
      const input = dialog.getByRole('combobox')
      await expect(input).toBeFocused()
      const list = dialog.locator('[data-slot="command-list"]')

      // THEN: with nothing typed, the list is idle and not busy
      await expect(list).toHaveAttribute('data-search-state', 'idle')
      await expect(list).not.toHaveAttribute('aria-busy', 'true')

      // WHEN: the visitor types a term whose answer has not arrived yet
      await input.fill('oak')

      // THEN: the list reports the search in flight, and is busy
      await expect(list).toHaveAttribute('data-search-state', 'searching')
      await expect(list).toHaveAttribute('aria-busy', 'true')

      // WHEN: the answer arrives
      releaseSearch?.()

      // THEN: the list is settled, no longer busy, and holds the results
      await expect(list).toHaveAttribute('data-search-state', 'settled')
      await expect(list).not.toHaveAttribute('aria-busy', 'true')
      await expect(dialog.getByRole('option', { name: 'Oak dining table' })).toBeVisible()

      // WHEN: the visitor types a term nothing matches
      await input.fill('zzz-nothing-matches-this')

      // THEN: once the list is settled again, it shows its no-results line —
      // the state a reader can wait on before asserting the empty answer
      await expect(list).toHaveAttribute('data-search-state', 'settled')
      await expect(list).not.toHaveAttribute('aria-busy', 'true')
      await expect(list.getByRole('status')).toHaveText('No results for “zzz-nothing-matches-this”')
      await expect(dialog.getByRole('option', { name: 'Oak dining table' })).toHaveCount(0)
    }
  )
})

// ── Authored rows beside search: kept, gated, reading the typed words ──────
//
// A catalogue whose palette searches its own endpoint AND declares groups.
// The groups are drawn above the result groups; a group or an item may carry the `visibility` a
// component takes, resolved on the server; and an item's label and href may carry `$query`, the
// words typed so far.

const askItem = {
  label: 'Ask "$query" about this catalogue',
  emptyLabel: 'Ask about this catalogue',
  icon: 'sparkles',
  href: '/assistant?q=$query',
}

const searchWithGroupsApp = {
  name: 'catalogue-with-shortcuts',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Catalogue', description: 'A catalogue that searches' },
      components: [
        { type: 'text', element: 'h1', content: 'Catalogue' },
        {
          type: 'command',
          props: { id: 'catalogue-command' },
          search: { endpoint: '/api/search', kindLabels: { record: 'Records' } },
          groups: [
            {
              label: 'Shortcuts',
              items: [
                { label: 'Invoices', icon: 'receipt', href: '/invoices' },
                {
                  label: 'Payroll',
                  icon: 'wallet',
                  href: '/payroll',
                  visibility: { when: 'authenticated' },
                },
                { label: 'Search the help for "$query"', icon: 'book', href: '/help?q=$query' },
              ],
            },
            {
              label: 'Ask the assistant',
              visibility: { runtime: 'ai' },
              items: [askItem],
            },
          ],
        },
      ],
    },
    ...['invoices', 'payroll', 'assistant', 'help'].map((name) => ({
      id: name,
      name,
      path: `/${name}`,
      meta: { lang: 'en-US', title: name, description: `The ${name} page` },
      components: [{ type: 'text', element: 'h1', content: name }],
    })),
  ],
} as unknown as AppEncoded

/** The catalogue's search endpoint: one record hit for "oak", nothing for anything else. */
const routeCatalogueSearch = (page: Page) =>
  page.route('**/api/search**', (route) => {
    const q = new URL(route.request().url()).searchParams.get('q') ?? ''
    return route.fulfill({
      status: 200,
      json: /oak/i.test(q)
        ? {
            query: q,
            groups: [
              {
                type: 'record',
                results: [
                  {
                    type: 'record',
                    entityId: '7',
                    title: 'Oak dining table',
                    href: '/invoices',
                    updatedAt: '2026-10-01T09:00:00.000Z',
                  },
                ],
              },
            ],
          }
        : { query: q, groups: [] },
    })
  })

/** Open the catalogue's command from its home page. */
const openCatalogueCommand = async (page: Page) => {
  await routeCatalogueSearch(page)
  await page.goto('/')
  await page.keyboard.press('ControlOrMeta+k')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('combobox')).toBeFocused()
  return dialog
}

/** Whether the first named group is drawn above the second in the open dialog. */
const groupIsAbove = async (dialog: Locator, upper: string, lower: string): Promise<boolean> => {
  const upperBox = await dialog.getByRole('group', { name: upper }).boundingBox()
  const lowerBox = await dialog.getByRole('group', { name: lower }).boundingBox()
  return upperBox !== null && lowerBox !== null && upperBox.y + upperBox.height <= lowerBox.y + 1
}

/** The text of the palette's config block, as the server sent it. */
const paletteConfigText = async (page: Page): Promise<string> =>
  (await page.locator('[data-command-palette-config]').first().textContent()) ?? ''

test.describe('US-PAGES-NAVIGATION-COMMAND-PALETTE-CONFIG: authored rows beside search', () => {
  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-017: with search, the authored groups are drawn above the result groups and narrowed by typing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a catalogue whose palette searches its endpoint and declares a
      // Shortcuts group, on a host with an AI provider
      await startServerWithSchema(searchWithGroupsApp)

      // WHEN: the visitor opens the palette with nothing typed
      const dialog = await openCatalogueCommand(page)

      // THEN: the authored shortcuts are offered before anything is typed
      await expect(dialog.getByRole('group', { name: 'Shortcuts' })).toBeVisible()
      await expect(dialog.getByRole('option', { name: 'Invoices' })).toBeVisible()

      // WHEN: the visitor types a word the endpoint finds a record for
      await dialog.getByRole('combobox').fill('oak')

      // THEN: the endpoint's hit is listed …
      await expect(dialog.getByRole('option', { name: 'Oak dining table' })).toBeVisible()

      // … the authored items are narrowed by the same words — Invoices does
      // not match "oak" and is gone
      await expect(dialog.getByRole('option', { name: 'Invoices' })).toHaveCount(0)

      // … and every authored group still standing comes before the results
      await expect(dialog.getByRole('group', { name: 'Records' })).toBeVisible()
      await expect(dialog.getByRole('group', { name: 'Ask the assistant' })).toBeVisible()
      expect(await groupIsAbove(dialog, 'Shortcuts', 'Records')).toBe(true)
      expect(await groupIsAbove(dialog, 'Ask the assistant', 'Records')).toBe(true)
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-018: a group whose visibility does not hold is absent from the page, not hidden in it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the catalogue on a host with an AI provider
      await startServerWithSchema(searchWithGroupsApp)

      // WHEN: the visitor opens the palette
      const dialog = await openCatalogueCommand(page)

      // THEN: the group gated on AI is offered where a model can answer
      await expect(dialog.getByRole('group', { name: 'Ask the assistant' })).toBeVisible()

      // WHEN: the same catalogue runs on a host with no AI provider
      await page.unrouteAll({ behavior: 'ignoreErrors' })
      await startServerWithSchema(searchWithGroupsApp, { env: { AI_PROVIDER: '' } })
      const noAi = await openCatalogueCommand(page)

      // THEN: the gated group is not offered …
      await expect(noAi.getByRole('group', { name: 'Ask the assistant' })).toHaveCount(0)
      await expect(noAi.getByRole('option', { name: /ask about this catalogue/i })).toHaveCount(0)

      // … and was never sent: the palette's config holds no trace of it
      expect(await paletteConfigText(page)).not.toContain('Ask the assistant')

      // AND — THE CONTROL that the palette is live: the ungated group stands
      await expect(noAi.getByRole('option', { name: 'Invoices' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-019: an item whose visibility does not hold is absent, and its group keeps the others',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the catalogue, whose Payroll shortcut is for signed-in readers
      await startServerWithSchema(searchWithGroupsApp)

      // WHEN: an anonymous visitor opens the palette
      const anonymous = await openCatalogueCommand(page)

      // THEN: Payroll is not offered, nor sent, while Invoices beside it is
      await expect(anonymous.getByRole('option', { name: 'Invoices' })).toBeVisible()
      await expect(anonymous.getByRole('option', { name: 'Payroll' })).toHaveCount(0)
      expect(await paletteConfigText(page)).not.toContain('/payroll')

      // WHEN: a reader signs in and opens it again
      await page.keyboard.press('Escape')
      await createAuthenticatedUser({
        email: 'ines.moreau@catalogue.test',
        password: 'Catalogue123!',
        name: 'Ines Moreau',
      })
      const signedIn = await openCatalogueCommand(page)

      // THEN: Payroll is offered, in its own group
      await expect(
        signedIn.getByRole('group', { name: 'Shortcuts' }).getByRole('option', { name: 'Payroll' })
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-020: an item label carrying $query reads the typed words, and reads its empty label while nothing is typed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the catalogue on a host with an AI provider
      await startServerWithSchema(searchWithGroupsApp)

      // WHEN: the visitor opens the palette with nothing typed
      const dialog = await openCatalogueCommand(page)

      // THEN: the ask item reads its empty label …
      await expect(
        dialog.getByRole('option', { name: 'Ask about this catalogue', exact: true })
      ).toHaveCount(1)

      // … and the help item, which declares no empty label, is not drawn: a
      // sentence about words that are not there would read broken
      await expect(dialog.getByRole('option', { name: /Search the help/ })).toHaveCount(0)

      // WHEN: the visitor types two words
      await dialog.getByRole('combobox').fill('teak chairs')

      // THEN: both items read the words as typed …
      await expect(
        dialog.getByRole('option', { name: 'Ask "teak chairs" about this catalogue' })
      ).toHaveCount(1)
      await expect(
        dialog.getByRole('option', { name: 'Search the help for "teak chairs"' })
      ).toHaveCount(1)

      // … and the empty label is gone
      await expect(
        dialog.getByRole('option', { name: 'Ask about this catalogue', exact: true })
      ).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-021: an item href carrying $query goes to the address with the typed words, URL-encoded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the open palette of the catalogue
      await startServerWithSchema(searchWithGroupsApp)
      const dialog = await openCatalogueCommand(page)

      // WHEN: the visitor types words holding an ampersand and chooses the ask item
      await dialog.getByRole('combobox').fill('oak & teak')
      await dialog.getByRole('option', { name: 'Ask "oak & teak" about this catalogue' }).click()

      // THEN: the assistant page is open with the words as ONE parameter — the
      // ampersand encoded, so it did not split the query string in two
      await expect(page).toHaveURL(/\/assistant\?q=/)
      expect(new URL(page.url()).searchParams.get('q')).toBe('oak & teak')
      expect(page.url()).toContain('%26')
    }
  )
})

// ── Records across every table the reader may read ──────────────
//
// The built-in palette finds pages and records. A reader looking for "oak" wants one "Records"
// group listing every match she may read — each naming the table it comes from — answered by one
// search per settled query, never one per keystroke. A row or a value she may not read through the
// records API is never a result, and the palette offers "Create new record in" only on the tables
// she may create in.

const WORKSHOP_PASSWORD = 'WorkshopPalette2026!'
const WORKSHOP_MEMBER = {
  email: 'lea.garnier@lefort-workshop.example',
  password: WORKSHOP_PASSWORD,
  name: 'Léa Garnier',
}
const WORKSHOP_VIEWER = {
  email: 'hugo.renaud@lefort-workshop.example',
  password: WORKSHOP_PASSWORD,
  name: 'Hugo Renaud',
}

/**
 * The Lefort workshop: suppliers members may add, invoices only an admin may
 * add, a confidential invoice row hidden from everyone but the admin, and a
 * supplier note only the admin may read.
 */
const workshopApp = {
  name: 'lefort-workshop',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'suppliers',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'notes', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'member', 'viewer'] as const,
        create: ['admin', 'member'] as const,
        fields: [{ field: 'notes', read: ['admin'] as const, write: ['admin'] as const }],
      },
    },
    {
      id: 2,
      name: 'invoices',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'confidential', type: 'checkbox' as const },
      ],
      permissions: {
        read: ['admin', 'member', 'viewer'] as const,
        create: ['admin'] as const,
      },
      rowLevelPermissions: {
        read: { when: { field: 'confidential', operator: 'neq' as const, value: true } },
      },
    },
  ],
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Workshop', description: 'The Lefort workshop' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Workshop' }],
    },
  ],
} as unknown as AppEncoded

const WORKSHOP_ROWS = [
  "INSERT INTO suppliers (id, name, notes) VALUES (1, 'Oak & Sons Timber', 'Pays at 30 days')",
  "INSERT INTO suppliers (id, name, notes) VALUES (2, 'Riverside Joinery', 'Our oak specialist')",
  "INSERT INTO invoices (id, title, confidential) VALUES (1, 'Oak flooring for the Lefort kitchen', false)",
  "INSERT INTO invoices (id, title, confidential) VALUES (2, 'Oak bonus for the payroll', true)",
]

/** Open the built-in palette and type `words`, character by character. */
const searchPalette = async (page: Page, words: string) => {
  await page.keyboard.press('ControlOrMeta+k')
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  await expect(palette.getByRole('combobox')).toBeFocused()
  await palette.getByRole('combobox').pressSequentially(words, { delay: 40 })
  return palette
}

/** Every fixture a test receives. */
type TestFixtures = Parameters<Parameters<typeof test>[2]>[0]

/** The body of APP-PAGES-COMMAND-PALETTE-CONFIG-024, walked by its @spec and the regression. */
async function expectOneRecordsGroup({
  page,
  startServerWithSchema,
  createAuthenticatedMember,
  executeQuery,
}: Pick<
  TestFixtures,
  'page' | 'startServerWithSchema' | 'createAuthenticatedMember' | 'executeQuery'
>) {
  // GIVEN: Léa, a member of the workshop, which holds an oak supplier and an oak invoice
  await startServerWithSchema(workshopApp)
  await executeQuery(WORKSHOP_ROWS)
  await createAuthenticatedMember(WORKSHOP_MEMBER)
  await page.goto('/')

  // WHEN: she types "oak" in the palette
  const palette = await searchPalette(page, 'oak')

  // THEN: one Records group lists the supplier and the invoice
  const records = palette.getByRole('group', { name: 'Records' })
  await expect(records.getByRole('option')).toHaveCount(2)
  await expect(records.getByRole('option', { name: /Oak & Sons Timber/ })).toContainText(
    'Suppliers'
  )
  await expect(
    records.getByRole('option', { name: /Oak flooring for the Lefort kitchen/ })
  ).toContainText('Invoices')

  // AND: no group is headed by a table's machine name
  await expect(palette.getByRole('group', { name: 'suppliers', exact: true })).toHaveCount(0)
  await expect(palette.getByRole('group', { name: 'invoices', exact: true })).toHaveCount(0)
}

/** The body of APP-PAGES-COMMAND-PALETTE-CONFIG-025, walked by its @spec and the regression. */
async function expectOnlyReadableResults({
  page,
  startServerWithSchema,
  createAuthenticatedViewer,
  executeQuery,
}: Pick<
  TestFixtures,
  'page' | 'startServerWithSchema' | 'createAuthenticatedViewer' | 'executeQuery'
>) {
  // GIVEN: Hugo, a viewer: the payroll invoice is hidden from him by its row
  // rule, and Riverside's "oak specialist" note is a field only the admin reads
  await startServerWithSchema(workshopApp)
  await executeQuery(WORKSHOP_ROWS)
  await createAuthenticatedViewer(WORKSHOP_VIEWER)
  expect((await page.request.get('/api/tables/invoices/records/2')).status()).toBe(404)
  await page.goto('/')

  // WHEN: he types "oak" in the palette
  const palette = await searchPalette(page, 'oak')

  // THEN: he finds what the records API shows him (the positive control)…
  const records = palette.getByRole('group', { name: 'Records' })
  await expect(records.getByRole('option', { name: /Oak & Sons Timber/ })).toBeVisible()
  await expect(
    records.getByRole('option', { name: /Oak flooring for the Lefort kitchen/ })
  ).toBeVisible()

  // …and nothing else: neither the hidden invoice, nor the supplier matched
  // only by a note he may not read, nor the note itself
  await expect(records.getByRole('option')).toHaveCount(2)
  await expect(palette).not.toContainText('Oak bonus for the payroll')
  await expect(palette).not.toContainText('Riverside Joinery')
  await expect(palette).not.toContainText('oak specialist')
}

/** The body of APP-PAGES-COMMAND-PALETTE-CONFIG-026, walked by its @spec and the regression. */
async function expectOneSettledSearch({
  page,
  startServerWithSchema,
  createAuthenticatedMember,
  executeQuery,
}: Pick<
  TestFixtures,
  'page' | 'startServerWithSchema' | 'createAuthenticatedMember' | 'executeQuery'
>) {
  // GIVEN: Léa in the workshop, with every search the palette sends counted
  await startServerWithSchema(workshopApp)
  await executeQuery(WORKSHOP_ROWS)
  await createAuthenticatedMember(WORKSHOP_MEMBER)
  await page.goto('/')
  const searches: string[] = []
  page.on('request', (sent) => {
    const url = new URL(sent.url())
    if (url.pathname === '/api/command-search') searches.push(url.searchParams.get('q') ?? '')
  })

  // WHEN: she types "flooring" at typing speed
  const palette = await searchPalette(page, 'flooring')

  // THEN: the invoice is found
  await expect(
    palette
      .getByRole('group', { name: 'Records' })
      .getByRole('option', { name: /Oak flooring for the Lefort kitchen/ })
  ).toBeVisible()

  // AND: one search was sent, for the whole word
  expect(searches).toEqual(['flooring'])
}

/** The body of APP-PAGES-COMMAND-PALETTE-CONFIG-027, walked by its @spec and the regression. */
async function expectCreateWhereAllowed({
  page,
  startServerWithSchema,
  createAuthenticatedMember,
  createAuthenticatedViewer,
}: Pick<
  TestFixtures,
  'page' | 'startServerWithSchema' | 'createAuthenticatedMember' | 'createAuthenticatedViewer'
>) {
  // GIVEN: Léa, a member, may add suppliers but not invoices
  await startServerWithSchema(workshopApp)
  await createAuthenticatedMember(WORKSHOP_MEMBER)
  await page.goto('/')

  // WHEN: she opens the palette
  await page.keyboard.press('ControlOrMeta+k')
  const palette = page.getByRole('dialog', { name: 'Command palette' })

  // THEN: she is offered to create a supplier, and not an invoice
  await expect(
    palette.getByRole('option', { name: /Create new record in Suppliers/i })
  ).toBeVisible()
  await expect(palette.getByRole('option', { name: /Create new record in Invoices/i })).toHaveCount(
    0
  )

  // WHEN: Hugo, a viewer who may create in neither, opens it
  await page.keyboard.press('Escape')
  await createAuthenticatedViewer(WORKSHOP_VIEWER)
  await page.goto('/')
  await page.keyboard.press('ControlOrMeta+k')

  // THEN: he is offered no "Create new record in" at all
  await expect(palette.getByRole('combobox')).toBeFocused()
  await expect(palette.getByRole('option', { name: /Create new record in/i })).toHaveCount(0)
}

test.describe('US-PAGES-NAVIGATION-COMMAND-PALETTE-CONFIG: records in the built-in palette', () => {
  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-024: typing part of a record lists the matches of every table the reader may read in one Records group, each naming its table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: Léa, a member of the workshop
      // WHEN: she types oak in the palette
      // THEN: one Records group lists both matches, each naming its table
      await expectOneRecordsGroup({
        page,
        startServerWithSchema,
        createAuthenticatedMember,
        executeQuery,
      })
      // The workflow ends on its last assertion, repeated here as the spec's own.
      await expect(
        page
          .getByRole('dialog', { name: 'Command palette' })
          .getByRole('group', { name: 'Records' })
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-025: a row or a value the reader may not read through the records API is never a result',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedViewer, executeQuery }) => {
      // GIVEN: Hugo, a viewer, with a hidden row and an admin-only field
      // WHEN: he types oak
      // THEN: he finds only what the records API shows him
      await expectOnlyReadableResults({
        page,
        startServerWithSchema,
        createAuthenticatedViewer,
        executeQuery,
      })
      // The workflow ends on its last assertion, repeated here as the spec's own.
      await expect(page.getByRole('dialog', { name: 'Command palette' })).not.toContainText(
        'oak specialist'
      )
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-026: typing a word sends one search for the settled words, not one per keystroke',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: Léa in the workshop, every search counted
      // WHEN: she types flooring at typing speed
      // THEN: one search is sent, for the whole word
      await expectOneSettledSearch({
        page,
        startServerWithSchema,
        createAuthenticatedMember,
        executeQuery,
      })
      // The workflow ends on its last assertion, repeated here as the spec's own.
      await expect(
        page
          .getByRole('dialog', { name: 'Command palette' })
          .getByRole('group', { name: 'Records' })
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-027: the palette offers "Create new record in" only on the tables the reader may create in',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: Léa, a member, then Hugo, a viewer
      // WHEN: each opens the palette
      // THEN: create is offered only on the tables each may create in
      await expectCreateWhereAllowed({
        page,
        startServerWithSchema,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      })
      // The workflow ends on its last assertion, repeated here as the spec's own.
      await expect(
        page
          .getByRole('dialog', { name: 'Command palette' })
          .getByRole('option', { name: /Create new record in/i })
      ).toHaveCount(0)
    }
  )
})

/**
 * A caption under an item: the palette draws a command item's `description`
 * under its label, and typing matches it as it matches the label.
 */
const describedItemsApp = {
  name: 'described-palette-items',
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Home', description: 'A page with a described palette' },
      components: [
        {
          type: 'command',
          props: { id: 'page-palette' },
          groups: [
            {
              label: 'Go to',
              items: [
                { label: 'Users', description: 'Accounts and roles', href: '/users' },
                { label: 'Audit log', description: 'Who did what, and when', href: '/audit' },
              ],
            },
          ],
        },
      ],
    },
  ],
} as unknown as AppEncoded

test.describe('US-PAGES-NAVIGATION-COMMAND-PALETTE-CONFIG: an item says what it leads to', () => {
  test(
    'APP-PAGES-COMMAND-PALETTE-CONFIG-028: a command item description is drawn under its label and found by typing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a palette whose items carry a caption
      await startServerWithSchema(describedItemsApp)
      await page.goto('/')

      // WHEN: the reader opens it
      await page.keyboard.press('ControlOrMeta+k')
      const palette = page.getByRole('dialog', { name: 'Command palette' })
      await expect(palette).toBeVisible()

      // THEN: each item shows its caption
      const users = palette.getByRole('option', { name: /Users/ })
      await expect(users).toContainText('Accounts and roles')

      // WHEN: the reader types a word only a caption holds
      await palette.getByRole('combobox').fill('who did')

      // THEN: the item it belongs to is the one left
      await expect(palette.getByRole('option', { name: /Audit log/ })).toBeVisible()
      await expect(users).toHaveCount(0)
    }
  )
})
