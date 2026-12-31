/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import { test } from '@/specs/fixtures/desktop-shell'
import {
  ATELIER_READY,
  FIRST_LAUNCH,
  LOCAL_CHOICE,
  PANEL_TEST_IDS as ID,
  SCREEN_TEST_IDS as SCREEN,
  commandsOf,
  emitBuilderFrame,
  emitShellEvent,
} from '@/specs/helpers/builder-panel'
import { START_TEST_IDS as START } from '@/specs/helpers/desktop-journeys'
import { startAppsByNeed } from '@/specs/helpers/desktop-start-apps'

/**
 * E2E Tests for starting from a link
 *
 * Source: docs/user-stories/as-business-owner/desktop/start-project.md
 * US: US-DESKTOP-START-PROJECT-005
 *
 * A `sovrium://` link is checked and confirmed by the native side first; once
 * confirmed, it goes on through the same start path as the Welcome doors. A
 * link to one of Sovrium's ready-made apps arrives as `start:link`; a link to a
 * published app or a package arrives, once Sovrium has looked at it, as the
 * view of `sovrium://bundle`, and Welcome shows its one confirmation. The
 * window's front end runs in the desktop shell harness with its IPC mocked.
 * The criteria only the built app can prove (`-015`, `-016`) are the
 * `@desktop-bundle` tier's.
 */

/** A first launch whose native side knows the ready-made apps. */
const LAUNCH_WITH_READY_MADE = {
  responses: {
    ...FIRST_LAUNCH.responses,
    start_ready_list: startAppsByNeed(),
    start_catalogue_list: startAppsByNeed(),
  },
} as const

/** The same first launch, its AI already kept: the yes on a link goes straight to making the app. */
const LAUNCH_WITH_AI_KEPT = {
  responses: { ...LAUNCH_WITH_READY_MADE.responses, ai_choice_read: LOCAL_CHOICE },
} as const

/** The same launch, where the app the link names brings data in on a page of its own. */
const LAUNCH_WITH_NEXT_STEP = {
  responses: {
    ...LAUNCH_WITH_AI_KEPT.responses,
    app_create: { id: 'nouvelle-app', next: { bringIn: '/bring-in' } },
  },
} as const

/** The sha256 of the archive Sovrium inspected at that link. */
const INSPECTED_SHA256 = '3f9a1c0b7e5d24a8c6f1e0b9d3a7c5e2f4b8a6d0c2e9f1a3b5d7c9e0f2a4b6c8'

/**
 * What Sovrium found at a package link a partner sent: a verified starter CRM whose sender put
 * samples in it. The native view says so; the window does not (DEC-2182). Its address is a reserved
 * one that carries no word of samples: the card shows it, and the card may hold no such word.
 */
const PACKAGE_VIEW = {
  kind: 'ready',
  road: 'bundle',
  host: 'apps.cabinet-roux.test',
  linkHost: null,
  name: 'Suivi clients Cabinet Roux',
  size: 48_213,
  verdict: 'verified',
  containsDemoData: true,
  containsCode: [],
  folderSuggestion: 'Suivi clients Cabinet Roux',
  sha256: INSPECTED_SHA256,
} as const

test.describe('US-DESKTOP-START-PROJECT-005: Start from a link', () => {
  test(
    "APP-DESKTOP-START-PROJECT-013: should go on as Welcome's own door with the linked app chosen, and make it in this window",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: Welcome on a first launch
      await desktopShell.open('shell', LAUNCH_WITH_READY_MADE)
      await expect(page.getByTestId(SCREEN.welcome)).toBeVisible()

      // WHEN: a link to the ready-made "Hiring" app arrives, already confirmed by the person
      await emitShellEvent(page, 'start:link', {
        door: 'template',
        template: 'hiring',
      })
      // AND: the person keeps their own account as their AI
      await page.getByTestId(SCREEN.aiChoice).getByTestId(SCREEN.aiOwnKey).click()
      await page.getByTestId(SCREEN.ownKeyService).selectOption('anthropic')
      await page.getByTestId(SCREEN.ownKeyInput).fill('cabinet-roux-account-key')
      await page.getByTestId(SCREEN.ownKeySave).click()

      // THEN: the linked app is made in this window, from its ready-made model, no folder asked
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_create')?.payload
        )
        .toEqual({ door: 'template', template: 'hiring' })
      const sent = commandsOf(await desktopShell.ipcCalls())
      expect(sent).not.toContain('create_project')
      expect(sent).not.toContain('open_welcome_window')
    }
  )

  test(
    'APP-DESKTOP-START-PROJECT-014: should show one confirmation naming where the link comes from, its verified publisher and its name, and saying nothing of the samples its sender put in it',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: Welcome on a launch whose AI is already kept
      await desktopShell.open('shell', LAUNCH_WITH_AI_KEPT)
      await expect(page.getByTestId(SCREEN.welcome)).toBeVisible()

      // WHEN: Sovrium has looked at a package link a partner sent
      await emitShellEvent(page, 'sovrium://bundle', PACKAGE_VIEW)

      // THEN: one confirmation names where it comes from and its name
      const confirm = page.getByTestId(START.linkConfirm)
      await expect(confirm).toHaveCount(1)
      await expect(confirm).toContainText('apps.cabinet-roux.test')
      await expect(confirm.getByTestId('start-link-name')).toHaveText('Suivi clients Cabinet Roux')
      // AND: it says nothing of the samples the package holds, since the app opens without them
      await expect(confirm).not.toContainText(/sample|example|demo/i)
      // AND: the publisher verdict is visible, and it is the verified one
      const verdict = confirm.getByTestId('start-link-verdict')
      await expect(verdict).toBeVisible()
      await expect(verdict).toHaveAttribute('data-verdict', 'verified')
      // AND: nothing is made before the person answers
      expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('app_create')

      // WHEN: the person says yes
      await confirm.getByTestId(START.linkYes).click()

      // THEN: the app is made through the same start path as a door, from the inspection shown
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_create')?.payload
        )
        .toEqual({ door: 'link', sha256: INSPECTED_SHA256 })
      expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('bundle_discard')
    }
  )

  test(
    "APP-DESKTOP-START-PROJECT-028: should end an app made from a link on the same line as Welcome's card, once the owner's account is made",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: Welcome on a launch whose AI is already kept
      await desktopShell.open('shell', LAUNCH_WITH_NEXT_STEP)
      await expect(page.getByTestId(SCREEN.welcome)).toBeVisible()

      // WHEN: a link to the contacts and deals app arrives, already confirmed, and the app is made
      await emitShellEvent(page, 'start:link', { door: 'template', template: 'crm' })
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_create')?.payload
        )
        .toEqual({ door: 'template', template: 'crm' })
      await emitBuilderFrame(page, { ...ATELIER_READY, app: { name: 'New app', logo: null } })
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      // AND: the owner's account is made
      await emitShellEvent(page, 'pane:sign-in', { state: 'clear' })

      // THEN: the chat says the app is empty, and its import page is one press away
      await page.getByTestId(START.next).getByTestId(START.nextBring).click()
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_pane_show')?.payload
        )
        .toEqual({ path: '/bring-in' })
      await expect(page.getByTestId(START.next)).toHaveCount(0)
    }
  )

  // One step per criterion of this file. The family's main regression is
  // `APP-DESKTOP-START-PROJECT-REGRESSION`, in `start-a-second-app.spec.ts`.
  test(
    'APP-DESKTOP-START-PROJECT-LINK-REGRESSION: start from a link',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step('APP-DESKTOP-START-PROJECT-013: a linked app is made in this window', async () => {
        await desktopShell.open('shell', LAUNCH_WITH_READY_MADE)
        await expect(page.getByTestId(SCREEN.welcome)).toBeVisible()
        await emitShellEvent(page, 'start:link', { door: 'template', template: 'hiring' })
        await page.getByTestId(SCREEN.aiChoice).getByTestId(SCREEN.aiOwnKey).click()
        await page.getByTestId(SCREEN.ownKeyService).selectOption('anthropic')
        await page.getByTestId(SCREEN.ownKeyInput).fill('cabinet-roux-account-key')
        await page.getByTestId(SCREEN.ownKeySave).click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_create')?.payload
          )
          .toEqual({ door: 'template', template: 'hiring' })
      })

      await test.step('APP-DESKTOP-START-PROJECT-014: one confirmation, no word of samples, no app before the yes, the inspection shown is the one made', async () => {
        await desktopShell.open('shell', LAUNCH_WITH_AI_KEPT)
        await expect(page.getByTestId(SCREEN.welcome)).toBeVisible()
        await emitShellEvent(page, 'sovrium://bundle', PACKAGE_VIEW)
        const confirm = page.getByTestId(START.linkConfirm)
        await expect(confirm).toContainText('apps.cabinet-roux.test')
        await expect(confirm.getByTestId('start-link-name')).toHaveText(
          'Suivi clients Cabinet Roux'
        )
        await expect(confirm).not.toContainText(/sample|example|demo/i)
        const verdict = confirm.getByTestId('start-link-verdict')
        await expect(verdict).toBeVisible()
        await expect(verdict).toHaveAttribute('data-verdict', 'verified')
        expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('app_create')
        await confirm.getByTestId(START.linkYes).click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_create')?.payload
          )
          .toEqual({ door: 'link', sha256: INSPECTED_SHA256 })
        expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('bundle_discard')
      })

      await test.step('APP-DESKTOP-START-PROJECT-028: an app made from a link ends on the same line as from the card', async () => {
        await desktopShell.open('shell', LAUNCH_WITH_NEXT_STEP)
        await expect(page.getByTestId(SCREEN.welcome)).toBeVisible()
        await emitShellEvent(page, 'start:link', { door: 'template', template: 'crm' })
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_create')?.payload
          )
          .toEqual({ door: 'template', template: 'crm' })
        await emitBuilderFrame(page, { ...ATELIER_READY, app: { name: 'New app', logo: null } })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await emitShellEvent(page, 'pane:sign-in', { state: 'clear' })
        await page.getByTestId(START.next).getByTestId(START.nextBring).click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_pane_show')?.payload
          )
          .toEqual({ path: '/bring-in' })
        await expect(page.getByTestId(START.next)).toHaveCount(0)
      })
    }
  )
})
