/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { captureCliCommand, createTempConfigFile } from '@/specs/fixtures/cli'
import {
  expectAtRest,
  expectInFlight,
  holdRequests,
  watchDismissal,
} from '@/specs/fixtures/in-flight'
import type { AppEncoded } from '@/domain/models/app'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Dialog Component
 *
 */

/**
 * Wait until every island the page carries has mounted — vacuously true on a
 * page that carries none. An overlay that opens itself does so on mount, so a
 * "no dialog" assertion made before this is a statement about the served HTML
 * only.
 */
const settleIslands = (page: Page) =>
  page.waitForFunction(() =>
    [...document.querySelectorAll('[data-island]')].every((host) =>
      host.hasAttribute('data-island-ready')
    )
  )

/** Two sailing club members: one holding a membership, one without (APP-PAGES-DIALOG-017). */
const seedClubMembers = (executeQuery: (sql: string) => Promise<unknown>) =>
  executeQuery(
    "INSERT INTO members (slug, full_name, membership) VALUES ('lea-moreau', 'Léa Moreau', 'Annual 2026'), ('yanis-roux', 'Yanis Roux', NULL)"
  )

/**
 * Four overlays on one page, each opened and closed the way a reader does
 * (APP-PAGES-DIALOG-024..028). `overlayMotions` reads what they animated.
 */
const reducedMotionSchema = {
  name: 'overlay-motion-app',
  pages: [
    {
      name: 'workspace',
      path: '/',
      meta: { lang: 'en-US', title: 'Workspace', description: 'A page with four overlays' },
      components: [
        {
          type: 'button',
          props: {
            id: 'open-terms',
            label: 'Read the terms',
            interactions: { click: { modal: 'terms-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: { id: 'terms-dialog', title: 'Terms of service' },
          children: [{ type: 'text', content: 'Invoices are payable within thirty days.' }],
        },
        {
          type: 'select',
          props: { id: 'country-select', label: 'Country' },
          options: [
            { label: 'France', value: 'fr' },
            { label: 'Germany', value: 'de' },
          ],
          defaultValue: 'de',
        },
        {
          type: 'dropdown-menu',
          triggerLabel: 'Account',
          props: { id: 'account-menu' },
          menuItems: [
            { label: 'Profile', action: { type: 'navigate', path: '/profile' } },
            { label: 'Billing', action: { type: 'navigate', path: '/billing' } },
          ],
        },
        { type: 'command', props: { id: 'page-palette' } },
      ],
    },
  ],
} as const

/** Log every timed animation an overlay starts, from before the page's first paint. */
const recordOverlayMotions = (page: Page) =>
  page.addInitScript(() => {
    const motions: string[] = []
    Object.assign(window, { overlayMotions: motions })
    document.addEventListener(
      'animationstart',
      (event) => {
        const target = event.target as Element
        const overlay = target.closest(
          '[data-slot="dialog-content"], [data-slot="dialog-overlay"], [data-slot="select-content"], [data-slot="dropdown-menu-content"]'
        )
        if (!overlay) return
        // A zero-length animation moves nothing, however the page reached it.
        if (Number.parseFloat(getComputedStyle(target).animationDuration) < 0.02) return
        motions.push(`${overlay.getAttribute('data-slot')}: ${event.animationName}`)
      },
      true
    )
  })

/** What has animated so far, and a clean slate for the next overlay. */
const takeOverlayMotions = (page: Page): Promise<readonly string[]> =>
  page.evaluate(() => {
    const log = (window as unknown as { overlayMotions: string[] }).overlayMotions
    return log.splice(0)
  })

/** The four overlays, each by the gesture that opens it and the shape it opens to. */
const OPEN_OVERLAY = {
  dialog: async (page: Page) => {
    await page.locator('#open-terms').click()
    await expect(page.getByRole('dialog', { name: 'Terms of service' })).toBeVisible()
  },
  select: async (page: Page) => {
    await page.getByRole('combobox', { name: 'Country' }).click()
    await expect(page.getByRole('option', { name: 'France' })).toBeVisible()
  },
  'dropdown menu': async (page: Page) => {
    await page.getByRole('button', { name: 'Account' }).click()
    await expect(page.getByRole('menuitem', { name: 'Billing' })).toBeVisible()
  },
  'command palette': async (page: Page) => {
    await page.keyboard.press('ControlOrMeta+k')
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible()
  },
} as const

/** Boot the page with the given preference, its islands mounted and nothing yet open. */
const openMotionPage = async (
  page: Page,
  startServerWithSchema: (app: typeof reducedMotionSchema) => Promise<unknown>,
  reducedMotion: 'reduce' | 'no-preference'
) => {
  await startServerWithSchema(reducedMotionSchema)
  await page.emulateMedia({ reducedMotion })
  await recordOverlayMotions(page)
  await page.goto('/')
  await settleIslands(page)
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

/**
 * Let the page render two frames. An animation event is dispatched by the frame
 * AFTER the one that started the animation, so this is the earliest point at
 * which `overlayMotions` can hold what an overlay just did.
 */
const waitForTwoFrames = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  )

/**
 * Open an overlay, close it with Escape, and hand back everything it animated.
 *
 * The overlay is left on screen for two frames before Escape, as a reader sees it
 * before closing it. Without that pause Playwright can press Escape inside the very
 * frame the overlay mounted in: a dialog closed while still in its starting style
 * is unmounted with no exit motion, and its entrance is dropped before any
 * `animationstart` fires, so the log reads empty under ANY motion preference —
 * which reddens APP-PAGES-DIALOG-028 and lets 024–027 pass without proving anything.
 */
const motionsOf = async (page: Page, overlay: keyof typeof OPEN_OVERLAY) => {
  await OPEN_OVERLAY[overlay](page)
  await waitForTwoFrames(page)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('listbox')).toHaveCount(0)
  await expect(page.getByRole('menu')).toHaveCount(0)
  await waitForTwoFrames(page)
  return takeOverlayMotions(page)
}

// ── One close control across overlays ───────────────────────────
//
// The close control of every overlay is one mark — shadcn/ui's X icon, an `aria-hidden` svg and the
// button's only content — named in the page language.

/** A French meeting app: a dialog, a zero-JS dialog, a drawer and a record drawer. */
const meetingRoomApp = {
  name: 'salle-de-reunion',
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const }],
  },
  tables: [
    {
      id: 1,
      name: 'taches',
      fields: [
        { id: 1, name: 'titre', type: 'single-line-text' as const },
        { id: 2, name: 'statut', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'reunion',
      path: '/reunion',
      meta: { lang: 'fr-FR', title: 'Réunion', description: 'La réunion du lundi' },
      components: [
        {
          type: 'button',
          props: {
            id: 'open-agenda',
            label: 'Ordre du jour',
            interactions: { click: { modal: 'agenda-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: { id: 'agenda-dialog', title: 'Ordre du jour' },
          children: [{ type: 'text', content: 'Point budget, puis recrutement.' }],
        },
        {
          type: 'button',
          props: {
            id: 'open-notes',
            label: 'Notes de version',
            interactions: { click: { modal: 'notes-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: { id: 'notes-dialog', title: 'Notes de version' },
          children: [{ type: 'text', content: 'Les champs formule acceptent les dates.' }],
        },
        {
          type: 'button',
          props: {
            id: 'open-filters',
            label: 'Filtres',
            interactions: { click: { modal: 'filters-drawer' } },
          },
        },
        {
          type: 'sheet',
          props: { id: 'filters-drawer', title: 'Filtres' },
          drawerSide: 'right',
          drawerSize: 'md',
          children: [{ type: 'text', element: 'p', content: 'Afficher les tâches en retard.' }],
        },
      ],
    },
    {
      name: 'taches',
      path: '/taches',
      meta: { lang: 'fr-FR', title: 'Tâches', description: 'Les tâches de la réunion' },
      components: [
        {
          type: 'sheet',
          id: 'tache-detail',
          dataSource: { table: 'taches' },
          recordFields: [
            { name: 'titre', type: 'single-line-text' },
            { name: 'statut', type: 'single-line-text' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * The close control of an overlay: what it holds, and the name it is announced
 * by. It shows one `aria-hidden` icon and no text, so the screen reader says
 * its name and nothing else. The text read is the RENDERED text: a record
 * sheet's close button also carries its word, hidden and `aria-hidden`, which
 * an app whose controls are scaled shows beside the icon (APP-DESIGN-055); on a
 * page whose controls stay fixed nobody sees or hears it.
 */
async function expectTheOneCloseControl(overlay: Locator): Promise<void> {
  const close = overlay.getByRole('button', { name: 'Fermer', exact: true })
  await expect(close).toHaveCount(1)
  await expect(close.locator(':scope > svg[aria-hidden="true"]')).toHaveCount(1)
  const text = await close.evaluate((el) => (el as HTMLElement).innerText.trim())
  expect(text).toBe('')
}

/** An account menu whose Keyboard shortcuts item opens a dialog nothing else opens. */
const dialogFromMenuApp: AppEncoded = {
  name: 'dialog-from-menu-app',
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-GB', title: 'Home', description: 'The workspace' },
      components: [
        {
          type: 'dropdown-menu',
          triggerLabel: 'Account',
          props: { id: 'account-menu' },
          menuItems: [
            { label: 'Profile', action: { type: 'navigate', path: '/profile' } },
            {
              label: 'Keyboard shortcuts',
              action: { action: 'openDialog', component: 'shortcuts-dialog' },
            },
          ],
        },
        {
          type: 'dialog',
          props: { id: 'shortcuts-dialog', title: 'Keyboard shortcuts' },
          children: [{ type: 'text', content: 'Press ⌘K to search everywhere.' }],
        },
      ],
    },
  ],
}

test.describe('US-PAGES-OVERLAYS-007: Dialog Component', () => {
  const dialogSchema = {
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'profile',
        path: '/profile',
        components: [
          {
            type: 'button',
            props: {
              id: 'edit-profile-btn',
              label: 'Edit Profile',
              interactions: { click: { modal: 'edit-profile-dialog' } },
            },
          },
          {
            type: 'dialog',
            props: {
              id: 'edit-profile-dialog',
              title: 'Edit Profile',
              description: 'Make changes to your profile here. Click save when you are done.',
            },
            children: [
              {
                type: 'field',
                fieldLabel: 'Display Name',
                children: [
                  {
                    type: 'input',
                    props: { id: 'display-name', defaultValue: 'Alice Johnson' },
                    inputType: 'text',
                  },
                ],
              },
              {
                type: 'button',
                props: { id: 'save-btn', label: 'Save changes' },
              },
            ],
          },
        ],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-DIALOG-001: type: dialog renders a modal with title, description, and content',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a button that triggers a dialog
      await startServerWithSchema(dialogSchema)
      await page.goto('/profile')

      // WHEN: user clicks the trigger button
      await page.locator('#edit-profile-btn').click()

      // THEN: the dialog appears with title, description, and child content
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog).toContainText('Edit Profile')
      await expect(dialog).toContainText('Make changes to your profile here.')
      await expect(dialog.locator('#display-name')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DIALOG-002: Escape key closes the dialog',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an open dialog
      await startServerWithSchema(dialogSchema)
      await page.goto('/profile')
      await page.locator('#edit-profile-btn').click()
      await expect(page.getByRole('dialog')).toBeVisible()

      // WHEN: user presses Escape
      await page.keyboard.press('Escape')

      // THEN: the dialog is closed
      await expect(page.getByRole('dialog')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-DIALOG-003: clicking the backdrop overlay closes the dialog',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an open dialog
      await startServerWithSchema(dialogSchema)
      await page.goto('/profile')
      await page.locator('#edit-profile-btn').click()
      await expect(page.getByRole('dialog')).toBeVisible()

      // WHEN: user clicks outside the dialog (on the overlay backdrop)
      const overlay = page.locator('[data-radix-dialog-overlay], [data-overlay]')
      await overlay.waitFor({ state: 'visible' })
      await overlay.click({ position: { x: 10, y: 10 } })

      // THEN: the dialog is closed
      await expect(page.getByRole('dialog')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-DIALOG-004: dialog children (form fields and buttons) are interactive',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an open dialog with a text field and save button
      await startServerWithSchema(dialogSchema)
      await page.goto('/profile')
      await page.locator('#edit-profile-btn').click()
      await expect(page.getByRole('dialog')).toBeVisible()

      // WHEN: user modifies the display name field
      const nameField = page.getByRole('dialog').getByLabel('Display Name')
      await nameField.clear()
      await nameField.fill('Bob Williams')

      // THEN: the field reflects the new value and save button is available
      await expect(nameField).toHaveValue('Bob Williams')
      await expect(page.getByRole('button', { name: 'Save changes' })).toBeVisible()
    }
  )

  // ── island-bundle hydration gate ────────────────

  test(
    'APP-PAGES-DIALOG-005: a standalone (open) dialog hydrates on a dialog-only page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page whose ONLY island is an alert-dialog — no co-located,
      // island-gated component to load the runtime bundle for it. This guards the
      // bundle gate in `ISLAND_COMPONENT_TYPES`: 'dialog'/'alert-dialog' must be a
      // member or the page never emits the `<script src=".../islands/...">` tag,
      // and the dialog stays a hidden SSR placeholder (never hydrates).
      await startServerWithSchema({
        name: 'dialog-only-hydration',
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            components: [
              {
                type: 'alert-dialog',
                props: {
                  'data-testid': 'standalone-dialog',
                  title: 'Standalone dialog',
                  description: 'This dialog must hydrate without any co-located island.',
                  confirmLabel: 'Got it',
                },
              },
            ],
          },
        ],
      })

      // WHEN: the page renders.
      await page.goto('/')

      // THEN: the island bundle loads and the dialog hydrates (the SSR placeholder
      // is replaced by the live React island).
      await page
        .locator('[data-island="alert-dialog"][data-island-ready]')
        .first()
        .waitFor({ state: 'attached', timeout: 15_000 })

      // AND: the live (open-by-default) dialog's confirm button is interactive.
      await expect(page.getByRole('button', { name: 'Got it' })).toBeVisible()
    }
  )

  // ── closed-by-default contract ───────────────────────────────────
  // A page with a dialog, its trigger button, and an unrelated sibling button.
  // The dialog mounts CLOSED, so neither its content nor its backdrop covers the page on load; the
  // `data-click-modal` trigger wiring (`useExternalOpenTrigger`) opens it on click.
  const closedByDefaultSchema = {
    name: 'dialog-closed-by-default',
    pages: [
      {
        id: '2',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'button',
            props: { id: 'sibling-btn', label: 'Sibling action' },
          },
          {
            type: 'button',
            props: {
              id: 'open-dlg-btn',
              label: 'Open dialog',
              interactions: { click: { modal: 'home-dialog' } },
            },
          },
          {
            type: 'dialog',
            props: {
              id: 'home-dialog',
              title: 'Home dialog',
              description: 'Dialog body content',
            },
            children: [{ type: 'text', content: 'dialog body content' }],
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-DIALOG-006: a dialog mounts CLOSED — on load the content and backdrop are not visible',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page that declares a dialog with a separate trigger button
      await startServerWithSchema(closedByDefaultSchema)

      // WHEN: the page loads and the dialog island hydrates (without anyone
      // activating the trigger)
      await page.goto('/')
      await page
        .locator('[data-island="dialog"][data-island-ready]')
        .first()
        .waitFor({ state: 'attached', timeout: 15_000 })

      // THEN: the dialog content is NOT visible and the backdrop overlay is NOT
      // present — the dialog mounts closed.
      await expect(page.getByRole('dialog')).toBeHidden()
      await expect(page.locator('[data-overlay]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DIALOG-007: while closed, the dialog backdrop does not intercept clicks on sibling elements',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a loaded page with a closed dialog and a sibling button
      await startServerWithSchema(closedByDefaultSchema)
      await page.goto('/')
      await page
        .locator('[data-island="dialog"][data-island-ready]')
        .first()
        .waitFor({ state: 'attached', timeout: 15_000 })

      // WHEN/THEN: the unrelated sibling button is clickable — no full-screen
      // backdrop is covering the page (the click resolves rather than timing out
      // against an intercepting overlay).
      await expect(page.locator('#sibling-btn')).toBeVisible()
      await page.locator('#sibling-btn').click({ timeout: 5000 })
    }
  )

  test(
    'APP-PAGES-DIALOG-008: activating the trigger opens the dialog, and closing it restores the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a loaded page with a closed dialog and its trigger button
      await startServerWithSchema(closedByDefaultSchema)
      await page.goto('/')
      await page
        .locator('[data-island="dialog"][data-island-ready]')
        .first()
        .waitFor({ state: 'attached', timeout: 15_000 })
      await expect(page.getByRole('dialog')).toBeHidden()

      // WHEN: the user activates the dialog's trigger
      await page.locator('#open-dlg-btn').click()

      // THEN: the dialog opens with its title + body content
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog).toContainText('Home dialog')
      await expect(dialog).toContainText('dialog body content')

      // AND: closing the dialog (Escape) restores the page — the sibling button
      // is clickable again.
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toBeHidden()
      await page.locator('#sibling-btn').click({ timeout: 5000 })
    }
  )

  // ── Every dialog is an island ───────────────────────────────────────────────
  //
  // A dialog always mounts its island: it keeps the focus inside the panel while
  // it is open and gives it back to what opened it when it closes (WCAG 2.4.3).
  // A `hydrate: false` key is refused at load, so nothing in the config can take the focus
  // behaviour away from a dialog.
  const twoDialogsSchema = {
    name: 'dialog-two-islands',
    pages: [
      {
        id: '3',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'button',
            props: {
              id: 'open-notes-btn',
              label: 'Release notes',
              interactions: { click: { modal: 'notes-dialog' } },
            },
          },
          {
            type: 'button',
            props: {
              id: 'open-editor-btn',
              label: 'Edit profile',
              interactions: { click: { modal: 'editor-dialog' } },
            },
          },
          {
            type: 'dialog',
            props: {
              id: 'notes-dialog',
              title: 'Release notes',
              description: 'What changed in this version.',
            },
            children: [
              { type: 'text', content: 'Formula fields now support dates.' },
              { type: 'button', content: 'Read the changelog', props: { id: 'changelog-btn' } },
            ],
          },
          {
            type: 'dialog',
            props: { id: 'editor-dialog', title: 'Edit profile' },
            children: [{ type: 'text', content: 'Editor body content.' }],
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-DIALOG-009: every dialog on a page mounts as an island',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: one page carrying two dialogs, neither saying anything about hydration
      await startServerWithSchema(twoDialogsSchema)

      // WHEN: the page renders
      await page.goto('/')

      // THEN: both dialogs mounted an island, the release notes as well as the editor
      await expect(page.locator('[data-island="dialog"]')).toHaveCount(2)
      await expect(
        page.locator('[data-island="dialog"][data-island-props*="notes-dialog"]')
      ).toHaveCount(1)
      await expect(
        page.locator('[data-island="dialog"][data-island-props*="editor-dialog"]')
      ).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-DIALOG-010: a dialog opens from its trigger, renders its authored children and keeps the focus inside it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the release notes dialog, closed on load
      await startServerWithSchema(twoDialogsSchema)
      await page.goto('/')
      const dialog = page.getByRole('dialog', { name: 'Release notes' })
      await expect(dialog).toBeHidden()

      // WHEN: the visitor activates its trigger
      await page.locator('#open-notes-btn').click()

      // THEN: it shows its title, its description and its children
      await expect(dialog).toBeVisible()
      await expect(dialog).toContainText('What changed in this version.')
      await expect(dialog).toContainText('Formula fields now support dates.')

      // AND: however many times she presses Tab, the focus stays inside it
      for (let press = 0; press < 4; press++) {
        await page.keyboard.press('Tab')
        expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(
          true
        )
      }
    }
  )

  test(
    'APP-PAGES-DIALOG-011: a dialog closed by Escape, by a click outside it or by its close button gives the focus back to its trigger',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the release notes dialog and its trigger
      await startServerWithSchema(twoDialogsSchema)
      await page.goto('/')
      const trigger = page.locator('#open-notes-btn')
      const dialog = page.getByRole('dialog', { name: 'Release notes' })

      // WHEN: it is opened and Escape is pressed
      await trigger.click()
      await expect(dialog).toBeVisible()
      await page.keyboard.press('Escape')

      // THEN: it closes and the focus is back on the trigger
      await expect(dialog).toBeHidden()
      await expect(trigger).toBeFocused()

      // WHEN: it is reopened and the page outside it is clicked
      await trigger.click()
      await expect(dialog).toBeVisible()
      await page.mouse.click(5, 5)

      // THEN: it closes, the focus back on the trigger
      await expect(dialog).toBeHidden()
      await expect(trigger).toBeFocused()

      // WHEN: it is reopened and its close button is pressed
      await trigger.click()
      await expect(dialog).toBeVisible()
      await dialog.getByRole('button', { name: 'Close', exact: true }).click()

      // THEN: it closes, the focus back on the trigger
      await expect(dialog).toBeHidden()
      await expect(trigger).toBeFocused()
    }
  )

  test(
    'APP-PAGES-DIALOG-012: a dialog written with hydrate is refused at load, naming that every dialog mounts as an island',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a config whose release notes dialog still asks to skip its island
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'dialog-hydrate-refused',
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                {
                  type: 'dialog',
                  hydrate: false,
                  props: { id: 'notes-dialog', title: 'Release notes' },
                  children: [{ type: 'text', content: 'Formula fields now support dates.' }],
                },
              ],
            },
          ],
        }),
        'json'
      )

      // WHEN: the config is validated
      const result = await captureCliCommand('validate', [configPath])

      // THEN: it is refused, naming the key and what replaces it
      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain('`hydrate` has been removed from `dialog`')
      expect(result.stderr).toContain('every dialog mounts as an island')
    }
  )

  // APP-PAGES-DIALOG-023 — the account menu's Keyboard shortcuts. `openDialog` (DEC-798) is the
  // twin of `openSheet`.
  test(
    'APP-PAGES-DIALOG-023: a dropdown menu item whose action is openDialog opens that dialog, which stays closed until then, and Escape gives the focus back to the menu trigger',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an account menu holding a Keyboard shortcuts item that opens a
      // dialog nothing else opens
      await startServerWithSchema(dialogFromMenuApp)
      await page.goto('/')

      // THEN (control): the dialog is closed while nothing has opened it
      const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
      await expect(page.getByRole('button', { name: 'Account' })).toBeVisible()
      await expect(dialog).toHaveCount(0)

      // WHEN: the reader opens the menu and picks Keyboard shortcuts
      await page.getByRole('button', { name: 'Account' }).click()
      await page.getByRole('menuitem', { name: 'Keyboard shortcuts' }).click()

      // THEN: the dialog is open, holding its content
      await expect(dialog).toBeVisible()
      await expect(dialog).toContainText('Press ⌘K to search everywhere.')

      // WHEN: the reader presses Escape
      await page.keyboard.press('Escape')

      // THEN: it closes and the focus is back on the menu's trigger
      await expect(dialog).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Account' })).toBeFocused()
    }
  )

  test(
    'APP-PAGES-DIALOG-024: under reduced motion a dialog opens and closes without an entrance or exit animation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page holding a dialog, read with prefers-reduced-motion: reduce
      await openMotionPage(page, startServerWithSchema, 'reduce')

      // WHEN: the reader opens it and closes it again
      const motions = await motionsOf(page, 'dialog')

      // THEN: nothing zoomed, slid or faded on the way in or out
      expect(motions).toEqual([])
    }
  )

  test(
    'APP-PAGES-DIALOG-025: under reduced motion a select opens and closes without an entrance or exit animation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page holding a select, read with prefers-reduced-motion: reduce
      await openMotionPage(page, startServerWithSchema, 'reduce')

      // WHEN: the reader opens it and closes it again
      const motions = await motionsOf(page, 'select')

      // THEN: nothing zoomed, slid or faded on the way in or out
      expect(motions).toEqual([])
    }
  )

  test(
    'APP-PAGES-DIALOG-026: under reduced motion a dropdown menu opens and closes without an entrance or exit animation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page holding a dropdown menu, read with prefers-reduced-motion: reduce
      await openMotionPage(page, startServerWithSchema, 'reduce')

      // WHEN: the reader opens it and closes it again
      const motions = await motionsOf(page, 'dropdown menu')

      // THEN: nothing zoomed, slid or faded on the way in or out
      expect(motions).toEqual([])
    }
  )

  test(
    'APP-PAGES-DIALOG-027: under reduced motion the command palette opens and closes without an entrance or exit animation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page holding the command palette, read with prefers-reduced-motion: reduce
      await openMotionPage(page, startServerWithSchema, 'reduce')

      // WHEN: the reader opens it and closes it again
      const motions = await motionsOf(page, 'command palette')

      // THEN: nothing zoomed, slid or faded on the way in or out
      expect(motions).toEqual([])
    }
  )

  test(
    'APP-PAGES-DIALOG-028: with no motion preference every overlay keeps its entrance animation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same page, read with no motion preference
      await openMotionPage(page, startServerWithSchema, 'no-preference')

      for (const overlay of Object.keys(OPEN_OVERLAY) as (keyof typeof OPEN_OVERLAY)[]) {
        // WHEN: the reader opens the overlay and closes it again
        const motions = await motionsOf(page, overlay)

        // THEN: it animated, so a reduced-motion rule cannot have leaked to everyone
        expect(motions.length, `${overlay} animates`).toBeGreaterThan(0)
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-DIALOG-REGRESSION: user can open, interact with, and close a dialog',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      createAuthenticatedUser,
      signOut,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      await startServerWithSchema(dialogSchema)
      await page.goto('/profile')
      await page
        .locator('[data-island="dialog"][data-island-ready]')
        .first()
        .waitFor({ state: 'attached', timeout: 15_000 })

      await test.step('APP-PAGES-DIALOG-006: the dialog mounts CLOSED on load', async () => {
        await expect(page.getByRole('dialog')).toBeHidden()
        await expect(page.locator('[data-overlay]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-DIALOG-007: while closed, the backdrop does not intercept the trigger button', async () => {
        // The trigger button is a sibling of the (closed) dialog — it is clickable
        // because no full-screen backdrop is covering the page.
        await expect(page.locator('#edit-profile-btn')).toBeVisible()
        await page.locator('#edit-profile-btn').click({ timeout: 5000 })
        // The click opened the dialog (verified next); close it to reset state.
        await expect(page.getByRole('dialog')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toBeHidden()
      })

      await test.step('APP-PAGES-DIALOG-008: activating the trigger opens the dialog, closing restores the page', async () => {
        await page.locator('#edit-profile-btn').click()
        await expect(page.getByRole('dialog')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toBeHidden()
        await page.locator('#edit-profile-btn').click({ timeout: 5000 })
        // leave it open for the subsequent content/interaction steps
        await expect(page.getByRole('dialog')).toBeVisible()
      })

      await test.step('APP-PAGES-DIALOG-001: renders dialog with title and content', async () => {
        const dialog = page.getByRole('dialog')
        await expect(dialog).toBeVisible()
        await expect(dialog).toContainText('Edit Profile')
        await expect(dialog).toContainText('Make changes to your profile here.')
      })

      await test.step('APP-PAGES-DIALOG-004: children are interactive', async () => {
        const nameField = page.getByRole('dialog').getByLabel('Display Name')
        await nameField.clear()
        await nameField.fill('Bob Williams')
        await expect(nameField).toHaveValue('Bob Williams')
      })

      await test.step('APP-PAGES-DIALOG-002: Escape closes dialog', async () => {
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toBeHidden()
      })

      await test.step('APP-PAGES-DIALOG-003: clicking the backdrop closes the dialog', async () => {
        // Re-opening is safe: the Escape-close assertion above has already run,
        // and the DIALOG-005 step below re-opens the same dialog anyway.
        await page.locator('#edit-profile-btn').click()
        await expect(page.getByRole('dialog')).toBeVisible()

        const overlay = page.locator('[data-radix-dialog-overlay], [data-overlay]')
        await overlay.waitFor({ state: 'visible' })
        await overlay.click({ position: { x: 10, y: 10 } })
        await expect(page.getByRole('dialog')).toBeHidden()
      })

      await test.step('APP-PAGES-DIALOG-005: the dialog island hydrated from its SSR placeholder', async () => {
        // The trigger-driven dialog on /profile is a hydrated island. Re-open it
        // to confirm the island bundle loaded and the SSR placeholder was replaced
        // by the live React island (the bundle-gate guarantee of DIALOG-005, the
        // standalone-page case being covered exhaustively by the @spec test).
        await page.locator('#edit-profile-btn').click()
        await expect(page.getByRole('dialog')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toBeHidden()
      })

      await test.step('APP-PAGES-DIALOG-REGRESSION-2: every dialog is an island that holds the focus and gives it back — APP-PAGES-DIALOG-009: both dialogs of a page mount an island', async () => {
        await startServerWithSchema(twoDialogsSchema, { freshDatabase: true })
        await page.goto('/')
        await expect(page.locator('[data-island="dialog"]')).toHaveCount(2)
      })

      await test.step('APP-PAGES-DIALOG-010: the trigger opens it, its children render and the focus stays inside', async () => {
        const dialog = page.getByRole('dialog', { name: 'Release notes' })
        await page.locator('#open-notes-btn').click()
        await expect(dialog).toBeVisible()
        await expect(dialog).toContainText('Formula fields now support dates.')
        for (let press = 0; press < 4; press++) {
          await page.keyboard.press('Tab')
          expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(
            true
          )
        }
      })

      await test.step('APP-PAGES-DIALOG-011: Escape, a click outside and the close button each give the focus back', async () => {
        const trigger = page.locator('#open-notes-btn')
        const dialog = page.getByRole('dialog', { name: 'Release notes' })
        await page.keyboard.press('Escape')
        await expect(dialog).toBeHidden()
        await expect(trigger).toBeFocused()
        await trigger.click()
        await expect(dialog).toBeVisible()
        await page.mouse.click(5, 5)
        await expect(dialog).toBeHidden()
        await expect(trigger).toBeFocused()
        await trigger.click()
        await expect(dialog).toBeVisible()
        await dialog.getByRole('button', { name: 'Close', exact: true }).click()
        await expect(dialog).toBeHidden()
        await expect(trigger).toBeFocused()
      })

      await test.step('APP-PAGES-DIALOG-012: a dialog written with hydrate is refused at load', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'dialog-hydrate-refused',
            pages: [
              {
                name: 'home',
                path: '/',
                components: [
                  { type: 'dialog', hydrate: false, props: { id: 'notes', title: 'Notes' } },
                ],
              },
            ],
          }),
          'json'
        )
        const result = await captureCliCommand('validate', [configPath])
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('`hydrate` has been removed from `dialog`')
      })

      {
        await test.step('APP-PAGES-DIALOG-REGRESSION-3: a member never meets the HR dialog, and HR opens it from its button', async () => {
          await startServerWithSchema(hrDirectoryApp, { freshDatabase: true })
        })

        await test.step('APP-PAGES-DIALOG-014: HR opens the dialog from its button', async () => {
          await createAuthenticatedAdmin({
            email: 'noor.haddad@meridian.example',
            name: 'Noor Haddad',
          })
          await page.goto('/directory')
          await expect(page.getByRole('dialog', { name: 'Add person' })).toHaveCount(0)
          await page.getByRole('button', { name: 'Add person' }).click()
          await expect(page.getByRole('dialog', { name: 'Add person' })).toBeVisible()
        })

        await test.step('APP-PAGES-DIALOG-013: a member meets neither the button nor the dialog', async () => {
          await signOut()
          await createAuthenticatedUser({
            email: 'tomas.ferreira@meridian.example',
            name: 'Tomás Ferreira',
          })
          const response = await page.goto('/directory')
          await settleIslands(page)
          await expect(page.getByRole('dialog')).toHaveCount(0)
          expect((await response?.text()) ?? '').not.toContain('add-person-dialog')
        })
      }

      {
        await test.step('APP-PAGES-DIALOG-REGRESSION-4: a dialog whose declared trigger is not drawn yet waits closed for it — APP-PAGES-DIALOG-015: a trigger left off this URL by a query gate does not open its dialog', async () => {
          await startServerWithSchema(peoplePageApp, { freshDatabase: true })
          await page.goto('/people')
          await settleIslands(page)
          await expect(page.getByRole('dialog')).toHaveCount(0)
          await page.goto('/people?view=manage')
          await settleIslands(page)
          await expect(page.getByRole('dialog')).toHaveCount(0)
          await page.getByRole('button', { name: 'Add person' }).click()
          await expect(page.getByRole('dialog', { name: 'Add person' })).toBeVisible()
        })

        await test.step('APP-PAGES-DIALOG-016: a trigger in an unopened tab panel does not open its dialog', async () => {
          await startServerWithSchema(teamTabsApp)
          await page.goto('/workspace')
          await settleIslands(page)
          await expect(page.getByRole('dialog')).toHaveCount(0)
          await page.getByRole('tab', { name: 'Team' }).click()
          await page.getByRole('button', { name: 'Invite teammate' }).click()
          await expect(page.getByRole('dialog', { name: 'Invite a teammate' })).toBeVisible()
        })
      }

      {
        await test.step('APP-PAGES-DIALOG-REGRESSION-5: a dialog whose trigger a record rule hides waits closed, and opens where the trigger shows', async () => {
          await startServerWithSchema(clubMemberApp, { freshDatabase: true })
          await seedClubMembers(executeQuery)
        })

        await test.step('APP-PAGES-DIALOG-017: closed where the rule hides the trigger, opened from it where it shows', async () => {
          await page.goto('/members/lea-moreau')
          await settleIslands(page)
          await expect(page.getByRole('dialog')).toHaveCount(0)
          await page.goto('/members/yanis-roux')
          await settleIslands(page)
          await expect(page.getByRole('dialog')).toHaveCount(0)
          await page.getByRole('button', { name: 'Choose a membership' }).click()
          await expect(page.getByRole('dialog', { name: 'Choose a membership' })).toBeVisible()
        })
      }

      {
        await test.step('APP-PAGES-DIALOG-REGRESSION-6: a dialog waits for the action inside it — APP-PAGES-DIALOG-018: Escape and the backdrop wait for the form, and its success still closes it', async () => {
          await startServerWithSchema(invitePendingDialogApp, { freshDatabase: true })
          const invite = await holdRequests(page, '**/api/mock/invite', {
            answer: { status: 200, body: {} },
          })
          await page.goto('/team')
          await page.locator('#open-invite').click()
          const dialog = page.getByRole('dialog', { name: 'Invite a member' })
          await dialog.getByRole('textbox', { name: 'Email' }).fill('lea.martin@atelier.example')
          const submit = dialog.locator('button[type="submit"]')
          await submit.click()
          await expectInFlight(submit, 'Sending…')
          const dismissed = await watchDismissal(page, '[role="dialog"]')
          await page.keyboard.press('Escape')
          expect(await dismissed()).toBe(false)
          await page.locator('[data-overlay]').click({ position: { x: 10, y: 10 } })
          expect(await dismissed()).toBe(false)
          invite.release()
          await expect(page.locator('[data-toast]', { hasText: 'Invitation sent' })).toBeVisible()
          await expect(dialog).toBeHidden()
        })

        await test.step('APP-PAGES-DIALOG-019: a dialog holding a button waits for its action', async () => {
          await startServerWithSchema(staticOpsDialogApp, { freshDatabase: true })
          const run = await holdRequests(page, '**/api/automations/recount-stock/form-action')
          await page.goto('/stock')
          await page.locator('#open-ops-btn').click()
          const overlay = page.getByRole('dialog', { name: 'Operations' })
          const recount = overlay.locator('#recount-btn')
          await recount.click()
          await expectInFlight(recount, 'Running…')
          const dismissed = await watchDismissal(page, '[role="dialog"]')
          await page.keyboard.press('Escape')
          expect(await dismissed()).toBe(false)
          await page.locator('[data-overlay]').click({ position: { x: 10, y: 10 } })
          expect(await dismissed()).toBe(false)
          await expect(overlay.getByRole('button', { name: 'Close', exact: true })).toBeDisabled()
          run.release()
          await expectAtRest(recount, 'Recount the stock')
          await expect(overlay).toBeVisible()
          await page.keyboard.press('Escape')
          await expect(overlay).toBeHidden()
        })
      }

      {
        // APP-PAGES-DIALOG-CLOSE-CONTROL-REGRESSION
        await test.step('APP-PAGES-DIALOG-CLOSE-CONTROL-REGRESSION: boot its app', async () => {
          await startServerWithSchema(meetingRoomApp, { freshDatabase: true })
        })

        await test.step('APP-PAGES-DIALOG-020: two dialogs, a drawer and a record drawer share the hidden X icon named Fermer', async () => {
          const created = await page.request.post('/api/tables/taches/records', {
            data: { titre: 'Préparer le budget', statut: 'en cours' },
          })
          const id = String(((await created.json()) as { id: number | string }).id)
          await page.goto('/reunion')
          await page.locator('#open-agenda').click()
          await expectTheOneCloseControl(page.getByRole('dialog', { name: 'Ordre du jour' }))
          await page.keyboard.press('Escape')
          await page.locator('#open-notes').click()
          await expectTheOneCloseControl(page.getByRole('dialog', { name: 'Notes de version' }))
          await page.keyboard.press('Escape')
          await page.locator('#open-filters').click()
          await expectTheOneCloseControl(page.getByRole('dialog', { name: 'Filtres' }))
          await page.goto(`/taches?record=${id}`)
          await expect(
            page.getByRole('dialog').getByRole('textbox', { name: 'titre' })
          ).toHaveValue('Préparer le budget')
          await expectTheOneCloseControl(page.getByRole('dialog'))
        })
      }

      {
        // ── Story: APP-PAGES-DIALOG-FOOTER-REGRESSION (-021, -022)
        await test.step('APP-PAGES-DIALOG-FOOTER-REGRESSION: a project lead renames a project from a dialog whose actions sit in its footer — APP-PAGES-DIALOG-021: the footer holds the actions under the body', async () => {
          await startServerWithSchema(renameProjectApp({}), { freshDatabase: true })
          const dialog = await openRenameDialog(page)
          await expect(
            dialog.locator('[data-slot="dialog-footer"]').getByRole('button')
          ).toHaveText(['Cancel', 'Save name'])
          await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toHaveCount(1)
        })

        await test.step('APP-PAGES-DIALOG-022: without its close button, Escape closes it', async () => {
          await startServerWithSchema(renameProjectApp({ showCloseButton: false }))
          const dialog = await openRenameDialog(page)
          await expect(dialog.getByRole('button')).toHaveCount(2)
          await page.keyboard.press('Escape')
          await expect(dialog).toBeHidden()
        })
      }

      await test.step('APP-PAGES-DIALOG-023: a menu item opens a dialog by action, and Escape returns to the menu trigger', async () => {
        await startServerWithSchema(dialogFromMenuApp, { freshDatabase: true })
        await page.goto('/')
        const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
        const trigger = page.getByRole('button', { name: 'Account' })
        await expect(trigger).toBeVisible()
        await expect(dialog).toHaveCount(0)
        await trigger.click()
        await page.getByRole('menuitem', { name: 'Keyboard shortcuts' }).click()
        await expect(dialog).toContainText('Press ⌘K to search everywhere.')
        await page.keyboard.press('Escape')
        await expect(dialog).toHaveCount(0)
        await expect(trigger).toBeFocused()
      })

      await test.step('APP-PAGES-DIALOG-028: with no motion preference every overlay keeps its entrance animation', async () => {
        await startServerWithSchema(reducedMotionSchema, { freshDatabase: true })
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await recordOverlayMotions(page)
        await page.goto('/')
        await settleIslands(page)

        for (const overlay of Object.keys(OPEN_OVERLAY) as (keyof typeof OPEN_OVERLAY)[]) {
          expect((await motionsOf(page, overlay)).length, `${overlay} animates`).toBeGreaterThan(0)
        }
      })

      // The same page, read again under reduced motion: the motion log is
      // already installed for every navigation of this page.
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto('/')
      await settleIslands(page)

      await test.step('APP-PAGES-DIALOG-024: under reduced motion a dialog opens and closes without an entrance or exit animation', async () => {
        expect(await motionsOf(page, 'dialog')).toEqual([])
      })

      await test.step('APP-PAGES-DIALOG-025: under reduced motion a select opens and closes without an entrance or exit animation', async () => {
        expect(await motionsOf(page, 'select')).toEqual([])
      })

      await test.step('APP-PAGES-DIALOG-026: under reduced motion a dropdown menu opens and closes without an entrance or exit animation', async () => {
        expect(await motionsOf(page, 'dropdown menu')).toEqual([])
      })

      await test.step('APP-PAGES-DIALOG-027: under reduced motion the command palette opens and closes without an entrance or exit animation', async () => {
        expect(await motionsOf(page, 'command palette')).toEqual([])
      })
    }
  )

  // ─────────────────────────────────────────────────────────────────────────
  // A dialog is gated with the trigger that opens it (APP-PAGES-DIALOG-013..014)
  //
  // An "Add person" button gated to `roles: [admin]` is absent for a member, and so is the dialog
  // it opens, though that dialog declares no gate of its own: the author writes the rule once.
  //
  // An overlay addressed by triggers (`interactions.click.modal: <id>`) follows them — when every
  // trigger that opens it is removed for a viewer, the overlay is removed with them, absent from
  // the HTML exactly as a gated component is (not rendered and hidden). An overlay that declares
  // its own `visibility` keeps it, ANDed with the triggers'.
  // ─────────────────────────────────────────────────────────────────────────

  const hrDirectoryApp = {
    name: 'dialog-gated-trigger',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'employees',
        permissions: {
          read: 'authenticated',
          create: ['admin'],
          update: ['admin'],
          delete: ['admin'],
        },
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'salary', type: 'currency', currency: 'EUR' },
        ],
      },
    ],
    // Adding a person from the page is a `forms[]` entry placed with formRef.
    forms: [
      {
        id: 1,
        name: 'add-person',
        title: 'Add person',
        submitTo: { table: 'employees' },
        display: { submitLabel: 'Add person' },
        fields: [
          { kind: 'table-field', column: 'name', label: 'Name' },
          { kind: 'table-field', column: 'salary', label: 'Salary' },
        ],
      },
    ],
    pages: [
      {
        id: '1',
        name: 'directory',
        path: '/directory',
        meta: { lang: 'en-US', title: 'Directory', description: 'Everyone at Meridian' },
        components: [
          { type: 'text', element: 'h1', content: 'Directory' },
          {
            type: 'button',
            visibility: { roles: ['admin'] },
            content: 'Add person',
            props: {
              id: 'add-person-btn',
              interactions: { click: { modal: 'add-person-dialog' } },
            },
          },
          {
            type: 'dialog',
            props: { id: 'add-person-dialog', title: 'Add person' },
            children: [{ type: 'form', formRef: 'add-person' }],
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-DIALOG-013: a dialog whose every trigger is gated away for a viewer is absent from that viewer page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser }) => {
      // GIVEN: an HR directory whose "Add person" button is for admins only,
      // and a member signed in
      await startServerWithSchema(hrDirectoryApp)
      await createAuthenticatedUser({
        email: 'tomas.ferreira@meridian.example',
        name: 'Tomás Ferreira',
      })

      // WHEN: the member opens the directory
      const response = await page.goto('/directory')
      await expect(page.getByRole('heading', { name: 'Directory' })).toBeVisible()

      // THEN (control): the gated button is not offered
      await expect(page.getByRole('button', { name: 'Add person' })).toHaveCount(0)

      // THEN: the dialog it opens is not on the page — neither open nor hidden,
      // before or after the page's scripts have run
      await settleIslands(page)
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByLabel('Salary')).toHaveCount(0)
      const html = (await response?.text()) ?? ''
      expect(html).not.toContain('add-person-dialog')
      expect(html).not.toContain('Salary')
    }
  )

  test(
    'APP-PAGES-DIALOG-014: for a viewer the trigger is shown to, the dialog is closed until the trigger opens it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin }) => {
      // GIVEN: the same directory, with HR (an admin) signed in
      await startServerWithSchema(hrDirectoryApp)
      await createAuthenticatedAdmin({ email: 'noor.haddad@meridian.example', name: 'Noor Haddad' })

      // WHEN: HR opens the directory
      await page.goto('/directory')
      await expect(page.getByRole('heading', { name: 'Directory' })).toBeVisible()

      // THEN: the dialog is not open on arrival
      await expect(page.getByRole('dialog', { name: 'Add person' })).toHaveCount(0)

      // WHEN: HR clicks Add person
      await page.getByRole('button', { name: 'Add person' }).click()

      // THEN: the dialog opens on its form
      const dialog = page.getByRole('dialog', { name: 'Add person' })
      await expect(dialog).toBeVisible()
      await expect(dialog.getByLabel('Salary')).toBeVisible()
    }
  )

  // ── a trigger the page declares but has not drawn yet ─────────────────────
  // Whether a dialog has a trigger is a fact of the page config — some
  // `interactions.click.modal` names it — not of what happens to be in the
  // document at load. A trigger can be declared yet not drawn: it sits in a
  // branch a `visibility.query` gate leaves out of this URL, or in a tab panel
  // nobody has opened. That dialog is still trigger-controlled, so it stays
  // closed. (A dialog NO config names keeps opening on its own —
  // APP-PAGES-DIALOG-005.)
  const peoplePageApp = {
    name: 'dialog-undrawn-trigger',
    pages: [
      {
        id: '1',
        name: 'people',
        path: '/people',
        query: { view: { default: 'list', enum: ['list', 'manage'] } },
        components: [
          { type: 'text', element: 'h1', content: 'People' },
          {
            type: 'container',
            visibility: { query: { name: 'view', eq: 'manage' } },
            children: [
              {
                type: 'button',
                content: 'Add person',
                props: {
                  id: 'add-person-btn',
                  interactions: { click: { modal: 'add-person-dialog' } },
                },
              },
            ],
          },
          {
            type: 'dialog',
            props: { id: 'add-person-dialog', title: 'Add person' },
            children: [{ type: 'text', content: 'Name, role and start date.' }],
          },
        ],
      },
    ],
  } as const

  const teamTabsApp = {
    name: 'dialog-trigger-in-tab',
    pages: [
      {
        id: '1',
        name: 'workspace',
        path: '/workspace',
        components: [
          { type: 'text', element: 'h1', content: 'Workspace' },
          {
            type: 'tabs',
            defaultTab: 'overview',
            panels: [
              { id: 'overview', label: 'Overview' },
              { id: 'team', label: 'Team' },
            ],
            children: [
              { type: 'text', element: 'p', content: 'Three projects are active this week.' },
              {
                type: 'button',
                content: 'Invite teammate',
                props: {
                  id: 'invite-btn',
                  interactions: { click: { modal: 'invite-dialog' } },
                },
              },
            ],
          },
          {
            type: 'dialog',
            props: { id: 'invite-dialog', title: 'Invite a teammate' },
            children: [{ type: 'text', content: 'They will get an email invitation.' }],
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-DIALOG-015: a dialog whose trigger a query gate leaves off this URL stays closed on load',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a people page whose "Add person" trigger shows only in the
      // `manage` view, beside the dialog it opens
      await startServerWithSchema(peoplePageApp)

      // WHEN: the page is opened in its default `list` view, where the trigger
      // is not drawn
      await page.goto('/people')
      await expect(page.getByRole('heading', { name: 'People' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Add person' })).toHaveCount(0)
      await settleIslands(page)

      // THEN: the dialog is not open over the page
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByText('Name, role and start date.')).toBeHidden()

      // WHEN: the same page is opened in the `manage` view (control: the
      // trigger is drawn there, and the dialog still waits for it)
      await page.goto('/people?view=manage')
      await settleIslands(page)
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await page.getByRole('button', { name: 'Add person' }).click()

      // THEN: the trigger opens it
      await expect(page.getByRole('dialog', { name: 'Add person' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DIALOG-016: a dialog whose trigger sits in a tab panel not yet opened stays closed until the trigger opens it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a workspace page whose "Invite teammate" trigger lives in the
      // Team tab, while the page opens on the Overview tab
      await startServerWithSchema(teamTabsApp)

      // WHEN: the page is opened
      await page.goto('/workspace')
      await expect(page.getByText('Three projects are active this week.')).toBeVisible()
      await settleIslands(page)

      // THEN: the invitation dialog is not open over the page
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByText('They will get an email invitation.')).toBeHidden()

      // WHEN: the reader opens the Team tab and presses Invite teammate
      await page.getByRole('tab', { name: 'Team' }).click()
      await page.getByRole('button', { name: 'Invite teammate' }).click()

      // THEN: the dialog opens
      await expect(page.getByRole('dialog', { name: 'Invite a teammate' })).toBeVisible()
    }
  )

  // ── a trigger a record-visibility rule hides ──────────────────────────────
  // The same rule as the undrawn trigger above: on a page bound to one record, a "Choose a
  // membership" button declares `visibility: { record: { field: 'membership', isEmpty: true } }`.
  // For a member who already holds a membership the button is not drawn, and the dialog it opens
  // stays closed. A dialog is closed whenever its trigger is absent, whatever the reason; a
  // record-visibility rule is one more reason.
  const clubMemberApp = {
    name: 'dialog-record-hidden-trigger',
    tables: [
      {
        id: 1,
        name: 'members',
        permissions: { read: 'all' },
        fields: [
          { id: 1, name: 'slug', type: 'single-line-text' },
          { id: 2, name: 'full_name', type: 'single-line-text' },
          { id: 3, name: 'membership', type: 'single-line-text' },
        ],
      },
    ],
    pages: [
      {
        id: '1',
        name: 'member',
        path: '/members/:slug',
        meta: { lang: 'en-US', title: 'Member', description: 'One sailing club member' },
        dataSource: { table: 'members', mode: 'single', param: 'slug' },
        components: [
          { type: 'text', element: 'h1', content: '$record.full_name' },
          {
            type: 'button',
            visibility: { record: { field: 'membership', isEmpty: true } },
            content: 'Choose a membership',
            props: {
              id: 'choose-membership-btn',
              interactions: { click: { modal: 'membership-dialog' } },
            },
          },
          {
            type: 'dialog',
            props: { id: 'membership-dialog', title: 'Choose a membership' },
            children: [{ type: 'text', content: 'Annual, seasonal or junior.' }],
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-DIALOG-017: a dialog whose only trigger a record-visibility rule hides on this record stays closed, and opens from that trigger on a record where it shows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a member page bound to one record, whose "Choose a membership"
      // button shows only while the record has no membership
      await startServerWithSchema(clubMemberApp)
      await seedClubMembers(executeQuery)

      // WHEN: the page of a member who already holds a membership is opened
      await page.goto('/members/lea-moreau')
      await expect(page.getByRole('heading', { name: 'Léa Moreau' })).toBeVisible()
      await settleIslands(page)

      // THEN (control): the rule hides the button on this record
      await expect(page.getByRole('button', { name: 'Choose a membership' })).toHaveCount(0)

      // THEN: the dialog is not open over the page
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByText('Annual, seasonal or junior.')).toBeHidden()

      // WHEN: the page of a member with no membership is opened
      await page.goto('/members/yanis-roux')
      await expect(page.getByRole('heading', { name: 'Yanis Roux' })).toBeVisible()
      await settleIslands(page)

      // THEN: the button shows, and the dialog still waits closed for it
      await expect(page.getByRole('button', { name: 'Choose a membership' })).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // WHEN: the reader presses it
      await page.getByRole('button', { name: 'Choose a membership' }).click()

      // THEN: the dialog opens
      await expect(page.getByRole('dialog', { name: 'Choose a membership' })).toBeVisible()
    }
  )
})

// ── A dialog waits for the action inside it ──────────────────────────────────
//
// Closing a dialog while the request its form or button sent is on its way would hide the outcome —
// and, for a form, its field errors — while the request still landed. While a pending control sits
// inside it, a dialog ignores Escape and the backdrop, and its own close control is disabled; a
// close the action asks for on success still closes it. Each spec holds the request at a gate.

/** A team page whose invite dialog holds an endpoint form that closes it on success. */
const invitePendingDialogApp = {
  name: 'invite-dialog-app',
  pages: [
    {
      name: 'team',
      path: '/team',
      meta: { lang: 'en-GB', title: 'Team', description: 'Who works here' },
      components: [
        {
          type: 'button',
          props: {
            id: 'open-invite',
            label: 'Invite a member',
            interactions: { click: { modal: 'invite-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: { id: 'invite-dialog', title: 'Invite a member' },
          children: [
            {
              type: 'form',
              endpoint: {
                url: '/api/mock/invite',
                method: 'POST',
                submitLabel: 'Send the invitation',
                onSuccess: { type: 'toast', message: 'Invitation sent', close: true },
              },
              fields: [{ field: 'email', control: 'email', label: 'Email' }],
            },
          ],
        },
      ],
    },
  ],
} as const

/** A stock page whose dialog holds an awaited recount button. */
const staticOpsDialogApp = {
  name: 'stock-ops-app',
  automations: [
    {
      name: 'recount-stock',
      trigger: { type: 'manual' },
      actions: [
        {
          name: 'logRecount',
          type: 'code',
          operator: 'runTypescript',
          props: {
            code: 'async function execute(context: CodeContext) { context.log.info("Recounted"); }',
          },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'stock',
      path: '/stock',
      meta: { lang: 'en-GB', title: 'Stock', description: 'The warehouse stock' },
      components: [
        {
          type: 'button',
          props: {
            id: 'open-ops-btn',
            label: 'Operations',
            interactions: { click: { modal: 'ops-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: { id: 'ops-dialog', title: 'Operations' },
          children: [
            {
              type: 'button',
              content: 'Recount the stock',
              props: { id: 'recount-btn' },
              action: {
                type: 'automation',
                name: 'recount-stock',
                await: true,
                onSuccess: { toast: { message: 'Stock recounted', variant: 'success' } },
              },
            },
          ],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-OVERLAYS-007: a dialog waits for the action inside it', () => {
  test(
    'APP-PAGES-DIALOG-018: while a form in a dialog is sending, Escape and the backdrop leave it open, and a success that closes it still does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the invite dialog, its request held and then answered with success
      await startServerWithSchema(invitePendingDialogApp)
      const invite = await holdRequests(page, '**/api/mock/invite', {
        answer: { status: 200, body: {} },
      })
      await page.goto('/team')
      await page.locator('#open-invite').click()
      const dialog = page.getByRole('dialog', { name: 'Invite a member' })
      await expect(dialog).toBeVisible()

      // WHEN: the manager sends an invitation, then presses Escape and clicks the backdrop
      await dialog.getByRole('textbox', { name: 'Email' }).fill('lea.martin@atelier.example')
      const submit = dialog.locator('button[type="submit"]')
      await submit.click()
      await expectInFlight(submit, 'Sending…')
      const dismissed = await watchDismissal(page, '[role="dialog"]')
      await page.keyboard.press('Escape')

      // THEN: the dialog did not start to close
      expect(await dismissed()).toBe(false)

      // WHEN: the backdrop is clicked
      await page.locator('[data-overlay]').click({ position: { x: 10, y: 10 } })

      // THEN: the dialog is still open, its form still sending
      expect(await dismissed()).toBe(false)
      await expectInFlight(submit, 'Sending…')

      // WHEN: the invitation is accepted
      invite.release()

      // THEN: the success the form asked for closes the dialog
      await expect(page.locator('[data-toast]', { hasText: 'Invitation sent' })).toBeVisible()
      await expect(dialog).toBeHidden()
    }
  )

  test(
    'APP-PAGES-DIALOG-019: a dialog holding a button keeps its action in sight: Escape and the backdrop wait, and its close button is disabled',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the operations dialog, its recount held
      await startServerWithSchema(staticOpsDialogApp)
      const run = await holdRequests(page, '**/api/automations/recount-stock/form-action')
      await page.goto('/stock')
      await page.locator('#open-ops-btn').click()
      const overlay = page.getByRole('dialog', { name: 'Operations' })
      await expect(overlay).toBeVisible()
      const recount = overlay.locator('#recount-btn')

      // WHEN: the operator starts the recount, then presses Escape and clicks the backdrop
      await recount.click()
      await expectInFlight(recount, 'Running…')
      const dismissed = await watchDismissal(page, '[role="dialog"]')
      await page.keyboard.press('Escape')

      // THEN: the dialog did not start to close
      expect(await dismissed()).toBe(false)

      // WHEN: the backdrop is clicked
      await page.locator('[data-overlay]').click({ position: { x: 10, y: 10 } })

      // THEN: it is still open, and its close button is disabled while the recount runs
      expect(await dismissed()).toBe(false)
      await expect(overlay.getByRole('button', { name: 'Close', exact: true })).toBeDisabled()

      // WHEN: the run ends
      run.release()

      // THEN: the button is given back and the dialog is still open — the
      // Escape and the click made while it ran were not kept for later
      await expectAtRest(recount, 'Recount the stock')
      await expect(page.locator('[data-toast]', { hasText: 'Stock recounted' })).toBeVisible()
      await expect(overlay).toBeVisible()

      // WHEN (control): Escape is pressed now that nothing is pending
      await page.keyboard.press('Escape')

      // THEN: it closes
      await expect(overlay).toBeHidden()
    }
  )
})

test.describe('US-PAGES-OVERLAYS-007: Dialog — one close control across overlays', () => {
  test(
    'APP-PAGES-DIALOG-020: on a French page, the close control of two dialogs, a drawer and a record drawer is the same aria-hidden X icon inside a button named Fermer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a French meeting app with each kind of overlay, and one task
      await startServerWithSchema(meetingRoomApp)
      const created = await page.request.post('/api/tables/taches/records', {
        data: { titre: 'Préparer le budget', statut: 'en cours' },
      })
      expect(created.status()).toBe(201)
      const id = String(((await created.json()) as { id: number | string }).id)

      // WHEN: the reader opens the dialog
      await page.goto('/reunion')
      await page.locator('#open-agenda').click()
      const agenda = page.getByRole('dialog', { name: 'Ordre du jour' })
      await expect(agenda).toBeVisible()

      // THEN: its close control is the hidden X icon, named « Fermer »
      await expectTheOneCloseControl(agenda)
      await page.keyboard.press('Escape')
      await expect(agenda).toBeHidden()

      // WHEN: the reader opens the second dialog
      await page.locator('#open-notes').click()
      const notes = page.getByRole('dialog', { name: 'Notes de version' })
      await expect(notes).toBeVisible()

      // THEN: the same control, in French — not « Close dialog »
      await expectTheOneCloseControl(notes)
      await page.keyboard.press('Escape')
      await expect(notes).toBeHidden()

      // WHEN: the reader opens the drawer
      await page.locator('#open-filters').click()
      const filters = page.getByRole('dialog', { name: 'Filtres' })
      await expect(filters).toBeVisible()

      // THEN: the same control
      await expectTheOneCloseControl(filters)

      // WHEN: the reader opens a task in the record drawer
      await page.goto(`/taches?record=${id}`)
      const task = page.getByRole('dialog')
      await expect(task.getByRole('textbox', { name: 'titre' })).toHaveValue('Préparer le budget')

      // THEN: the same control, not a bare glyph spelled out to a screen reader
      await expectTheOneCloseControl(task)
    }
  )
})

// ── Footer slot and close button ──────
//
// `footer` and `showCloseButton` on `dialog` (Reference: shadcn/ui Dialog, its DialogFooter and
// close button). The footer is read through shadcn's own `data-slot="dialog-footer"`.

/** A project page whose "Rename project" dialog carries a footer of actions. */
const renameProjectApp = (dialog: Record<string, unknown>) => ({
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'project',
      path: '/projects/harbour-renovation',
      meta: { lang: 'en-US', title: 'Harbour renovation', description: 'A project' },
      components: [
        {
          type: 'button',
          props: {
            id: 'open-rename',
            label: 'Rename project',
            interactions: { click: { modal: 'rename-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: { id: 'rename-dialog' },
          title: 'Rename project',
          description: 'The new name appears everywhere the project is listed.',
          children: [{ type: 'input', props: { id: 'project-name', name: 'name' } }],
          footer: [
            { type: 'button', variant: 'outline', label: 'Cancel' },
            { type: 'button', label: 'Save name' },
          ],
          ...dialog,
        },
      ],
    },
  ],
})

/** Open the rename dialog and return it. */
const openRenameDialog = async (page: Page): Promise<Locator> => {
  await page.goto('/projects/harbour-renovation')
  await settleIslands(page)
  await page.locator('#open-rename').click()
  const dialog = page.getByRole('dialog', { name: 'Rename project' })
  await expect(dialog).toBeVisible()
  return dialog
}

test.describe('US-PAGES-OVERLAYS-007: Dialog — footer and close button', () => {
  test(
    'APP-PAGES-DIALOG-021: footer draws its components in the dialog footer, under the body',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A rename dialog whose actions are declared as its footer
      await startServerWithSchema(renameProjectApp({}))

      // WHEN: The dialog is opened
      const dialog = await openRenameDialog(page)

      // THEN: Both actions sit in the footer, in the order written …
      const footer = dialog.locator('[data-slot="dialog-footer"]')
      await expect(footer.getByRole('button')).toHaveText(['Cancel', 'Save name'])

      // … and the footer is drawn below the body it closes
      const body = await dialog.locator('#project-name').boundingBox()
      const footerBox = await footer.boundingBox()
      expect(body && footerBox).toBeTruthy()
      if (!body || !footerBox) return
      expect(footerBox.y).toBeGreaterThanOrEqual(body.y + body.height)

      // AND: The body keeps its own field outside the footer
      await expect(footer.locator('#project-name')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DIALOG-022: showCloseButton false draws no close button, and Escape still closes the dialog',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: The rename dialog without its close button
      await startServerWithSchema(renameProjectApp({ showCloseButton: false }))

      // WHEN: The dialog is opened
      const dialog = await openRenameDialog(page)

      // THEN: There is no close button, only the two footer actions
      await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toHaveCount(0)
      await expect(dialog.getByRole('button')).toHaveCount(2)

      // WHEN: The reader presses Escape
      await page.keyboard.press('Escape')

      // THEN: The dialog closes all the same
      await expect(dialog).toBeHidden()
    }
  )
})
