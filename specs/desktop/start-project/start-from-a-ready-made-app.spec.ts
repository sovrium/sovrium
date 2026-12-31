/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { TEMPLATE_NEEDS } from '@/cli/commands/templates-needs'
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
import { appsOf, startApp, startAppsByNeed } from '@/specs/helpers/desktop-start-apps'
import type { StartGroup, StartLocale } from '@/specs/helpers/desktop-start-apps'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E Tests for starting from an app of the catalogue
 *
 * Source: docs/user-stories/as-business-owner/desktop/start-project.md
 * US: US-DESKTOP-START-PROJECT-002
 *
 * The window's front end runs in the desktop shell harness with its IPC mocked:
 * the lists are what the native side answers (`start_ready_list`, the apps that
 * passed the ready-to-use bar, none while fewer than four did;
 * `start_catalogue_list`, every app offered by need), built from the shipped
 * catalogue. That the native side answers none at three and four at four is its
 * own `cargo test` (`-029`). The real walk is the `@desktop-bundle` tier's
 * (`-012`).
 */

/** A first launch whose native side knows the apps: the ready-made ones, and every one. */
const launchWith = (ready: readonly StartGroup[], locale: StartLocale = 'en') => ({
  responses: {
    ...FIRST_LAUNCH.responses,
    start_ready_list: ready,
    start_catalogue_list: startAppsByNeed(locale),
  },
})

/** The ready-made door open on every app of the catalogue. */
const EVERY_APP_READY = launchWith(startAppsByNeed())

/** Four apps passed the bar: the door is open on them alone. */
const FOUR_READY = ['crm', 'prospecting', 'invoicing', 'social-media'] as const

/**
 * A window whose AI is already kept, so the app chosen is made at once; `next`
 * is what `app_create` answers for an app of the catalogue.
 */
const makingLaunch = (next: Readonly<Record<string, unknown>>, locale: StartLocale = 'en') => ({
  responses: {
    ...launchWith(startAppsByNeed(locale), locale).responses,
    ai_choice_read: LOCAL_CHOICE,
    app_create: { id: 'nouvelle-app', next },
  },
})

/** The same window, where an app made from a tool put no record on a page apart: no `next`. */
const MADE_FROM_A_TOOL = {
  responses: {
    ...makingLaunch({}).responses,
    start_tools_list: [
      {
        id: 'google-sheets',
        name: 'Google Sheets',
        bringsOver: 'Sheets and their rows',
        exportFile: true,
        connect: false,
      },
    ],
    start_tool_file: { chosen: true },
    app_create: {
      id: 'cabinet-roux',
      report: { cameAcross: [{ what: 'Clients', count: 148 }], left: [] },
    },
  },
}

/** The same window, where an app made from a description is answered its id alone. */
const MADE_FROM_A_DESCRIPTION = {
  responses: { ...makingLaunch({}).responses, app_create: { id: 'nouvelle-app' } },
}

/** The card of Welcome that opens the apps of the catalogue. */
const templateCard = (page: Page): Locator =>
  page.getByTestId(SCREEN.welcome).locator('[data-door="template"]')

/** The names listed, in order, once the list is drawn: the first line of each app's card. */
async function listedNames(page: Page): Promise<readonly string[]> {
  const apps = page.getByTestId(START.readyApp)
  await expect(apps.first()).toBeVisible()
  return (await apps.allInnerTexts()).map((text) => text.split('\n')[0]?.trim() ?? '')
}

const namesOf = (groups: readonly StartGroup[]): readonly string[] =>
  appsOf(groups).map((app) => app.name)

/** Say where the sign-in of the app on the right stands, as the native side does. */
const paneSignIn = (page: Page, state: 'first-account' | 'refused' | 'clear'): Promise<void> =>
  emitShellEvent(page, 'pane:sign-in', { state })

/** The app just made is running: its builder is ready, and the panel takes the window. */
async function appIsReady(page: Page, locale: StartLocale = 'en'): Promise<void> {
  await emitBuilderFrame(page, { ...ATELIER_READY, app: { name: 'New app', logo: null }, locale })
  await expect(page.getByTestId(ID.panel)).toBeVisible()
}

/** Make the app `slug` from Welcome's card, up to its panel. */
async function makeFromTheCard(
  page: Page,
  slug: string,
  locale: StartLocale = 'en'
): Promise<void> {
  await templateCard(page).click()
  await page
    .getByTestId(START.readyApp)
    .filter({ hasText: startApp(slug, locale).name })
    .click()
  await appIsReady(page, locale)
}

test.describe('US-DESKTOP-START-PROJECT-002: Start from a ready-made app', () => {
  test(
    'APP-DESKTOP-START-PROJECT-005: should group the ready-made apps by need, each with one sentence on what it does',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: Welcome on a first launch
      await desktopShell.open('shell', EVERY_APP_READY)

      // WHEN: the person chooses to start from a ready-made app
      await templateCard(page).click()

      // THEN: the apps are grouped by need, in the order of the needs
      const groups = page.getByTestId(START.readyList).getByTestId(START.readyGroup)
      await expect(groups).toHaveCount(TEMPLATE_NEEDS.length)
      const needs = await groups.evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-need'))
      )
      expect(needs).toEqual([...TEMPLATE_NEEDS])
      // AND: each app says in one sentence what it does
      const hiring = startApp('hiring')
      await expect(page.getByTestId(START.readyApp).filter({ hasText: hiring.name })).toContainText(
        hiring.does
      )
    }
  )

  test(
    'APP-DESKTOP-START-PROJECT-006: should make the chosen ready-made app in this same window, after the AI choice',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the ready-made apps on a first launch
      await desktopShell.open('shell', EVERY_APP_READY)
      await templateCard(page).click()

      // WHEN: the person picks "Hiring", then keeps their own account
      await page
        .getByTestId(START.readyApp)
        .filter({ hasText: startApp('hiring').name })
        .click()
      await page.getByTestId(SCREEN.aiChoice).getByTestId(SCREEN.aiOwnKey).click()
      await page.getByTestId(SCREEN.ownKeyService).selectOption('anthropic')
      await page.getByTestId(SCREEN.ownKeyInput).fill('cabinet-roux-account-key')
      await page.getByTestId(SCREEN.ownKeySave).click()

      // THEN: that app is made in this window, from its ready-made model, no folder asked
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
    'APP-DESKTOP-START-PROJECT-020: should list every app of the catalogue by need while no app is offered as ready-made, or while that cannot be read',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      const every = startAppsByNeed()

      // GIVEN: a first launch where the native side offers no app as ready-made
      await desktopShell.open('shell', launchWith([]))

      // THEN: Welcome still has its three cards, the second one not calling its apps ready-made,
      // and promises nothing of Sovrium Cloud
      await expect(page.getByTestId(SCREEN.welcomeDoor)).toHaveCount(3)
      await expect
        .poll(async () => commandsOf(await desktopShell.ipcCalls()))
        .toContain('start_ready_list')
      await expect(templateCard(page)).toHaveAttribute('data-ready', 'false')
      await expect(page.locator('body')).not.toContainText(/cloud/i)

      // WHEN: the person opens that card
      await templateCard(page).click()

      // THEN: every app of the catalogue is listed, by need, on the ordinary list's own screen
      const door = page.getByTestId(START.catalogueDoor)
      await expect(door.getByTestId(START.readyGroup)).toHaveCount(every.length)
      expect(await listedNames(page)).toEqual(namesOf(every))
      await expect(page.getByTestId(START.readyDoor)).toHaveCount(0)
      await expect(page.locator('body')).not.toContainText(/cloud/i)

      // GIVEN: another launch, where the native side cannot say which apps are ready-made
      const { start_ready_list: _unread, ...responses } = launchWith([]).responses
      await desktopShell.open('shell', {
        responses,
        failures: { start_ready_list: 'not available here' },
      })

      // WHEN: the person opens the card
      await expect(templateCard(page)).toHaveAttribute('data-ready', 'false')
      await templateCard(page).click()

      // THEN: the same list opens, with no refusal shown
      await expect(page.getByTestId(START.catalogueDoor)).toBeVisible()
      expect(await listedNames(page)).toEqual(namesOf(every))
      await expect(page.locator('body')).not.toContainText('not available here')
    }
  )

  test(
    'APP-DESKTOP-START-PROJECT-021: should offer the ready-made apps alone once the native side answers them',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: four apps that passed the ready-to-use bar
      const four = startAppsByNeed('en', FOUR_READY)
      expect(appsOf(four)).toHaveLength(4)
      await desktopShell.open('shell', launchWith(four))

      // THEN: Welcome's card says its apps are ready-made
      await expect(templateCard(page)).toHaveAttribute('data-ready', 'true')

      // WHEN: the person opens it
      await templateCard(page).click()

      // THEN: those four are listed, by need, and no other
      await expect(page.getByTestId(START.readyDoor)).toBeVisible()
      await expect(page.getByTestId(START.readyApp)).toHaveCount(4)
      expect(await listedNames(page)).toEqual(namesOf(four))
      await expect(page.getByTestId(START.catalogueDoor)).toHaveCount(0)
    }
  )

  test(
    'APP-DESKTOP-START-PROJECT-022: should lead from the ready-made apps to every app of the catalogue, and back',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the ready-made door open on four apps, Hiring not one of them
      await desktopShell.open('shell', launchWith(startAppsByNeed('en', FOUR_READY)))
      await templateCard(page).click()
      const ready = page.getByTestId(START.readyDoor)
      await expect(ready.getByTestId(START.readyApp)).toHaveCount(4)

      // WHEN: the person asks to see the other apps
      await ready.getByTestId(START.seeCatalogue).click()

      // THEN: every app of the catalogue is listed, Hiring among them
      const door = page.getByTestId(START.catalogueDoor)
      await expect(door).toBeVisible()
      expect(await listedNames(page)).toEqual(namesOf(startAppsByNeed()))
      await expect(
        door.getByTestId(START.readyApp).filter({ hasText: startApp('hiring').name })
      ).toBeVisible()

      // WHEN: the person goes back
      await door.getByRole('button').first().click()

      // THEN: the ready-made apps show again
      await expect(ready.getByTestId(START.readyApp)).toHaveCount(4)
    }
  )

  test(
    "APP-DESKTOP-START-PROJECT-023: should name the sales, prospecting, invoicing and social media apps for their job in the ordinary list, in the person's language, and make the one chosen",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: no app offered as ready-made, and an AI already kept
      const launch = launchWith([])
      await desktopShell.open('shell', {
        responses: { ...launch.responses, ai_choice_read: LOCAL_CHOICE },
      })

      // WHEN: the person opens the ordinary list
      await templateCard(page).click()

      // THEN: the four apps are there under the name of their job
      const names = await listedNames(page)
      expect(names).toEqual(
        expect.arrayContaining([
          'Contacts and deals',
          'Finding new clients',
          'Quotes and invoices',
          'Social media posts',
        ])
      )

      // WHEN: the person picks the one for their contacts and deals
      await page.getByTestId(START.readyApp).filter({ hasText: 'Contacts and deals' }).click()

      // THEN: that app is made
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_create')?.payload
        )
        .toEqual({ door: 'template', template: 'crm' })

      // GIVEN: the same list, asked for in French
      await desktopShell.open('shell', launchWith([], 'fr'))
      await templateCard(page).click()

      // THEN: the four are named for their job in French
      expect(await listedNames(page)).toEqual(
        expect.arrayContaining(FOUR_READY.map((slug) => startApp(slug, 'fr').name))
      )
    }
  )

  test(
    "APP-DESKTOP-START-PROJECT-024: should say the new app is empty and open the app's own import page in one press, once the owner's account is made",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the contacts and deals app just made, which brings data in on a page of its own
      await desktopShell.open('shell', makingLaunch({ bringIn: '/bring-in' }))
      await makeFromTheCard(page, 'crm')
      const next = page.getByTestId(START.next)

      // THEN: nothing is said while Sovrium has not said where the sign-in stands
      await expect(next).toHaveCount(0)

      // WHEN: the app asks for its owner's account
      await paneSignIn(page, 'first-account')

      // THEN: the chat says why, and only that
      await expect(page.getByTestId(START.accountWhy)).toBeVisible()
      await expect(next).toHaveCount(0)

      // WHEN: the account is made
      await paneSignIn(page, 'clear')

      // THEN: the line takes that place, in plain words, with nothing about records that are not there
      await expect(next).toBeVisible()
      await expect(page.getByTestId(START.accountWhy)).toHaveCount(0)
      expect((await next.innerText()).trim()).not.toBe('')
      await expect(next).not.toContainText(/example|sample|demo|cloud|template|seed|csv|schema/i)

      // WHEN: the person chooses to bring their data in
      await next.getByTestId(START.nextBring).click()

      // THEN: the app on the right opens its import page, once
      await expect
        .poll(async () =>
          (await desktopShell.ipcCalls())
            .filter((call) => call.cmd === 'app_pane_show')
            .map((call) => call.payload)
        )
        .toEqual([{ path: '/bring-in' }])
      // AND: the line is gone for good, whatever the sign-in does next
      await expect(next).toHaveCount(0)
      await paneSignIn(page, 'refused')
      await expect(page.getByTestId('pane-sign-in-refused')).toBeVisible()
      await paneSignIn(page, 'clear')
      await expect(page.getByTestId('pane-sign-in-refused')).toHaveCount(0)
      await expect(next).toHaveCount(0)
    }
  )

  test(
    'APP-DESKTOP-START-PROJECT-025: should take the line away for good once the person closes it or sends a first message',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      const next = page.getByTestId(START.next)

      // GIVEN: the line shown after a new app is made
      await desktopShell.open('shell', makingLaunch({ bringIn: '/bring-in' }))
      await makeFromTheCard(page, 'crm')
      await paneSignIn(page, 'clear')
      await expect(next).toBeVisible()

      // WHEN: the person closes it
      await next.getByTestId(START.nextClose).click()

      // THEN: it is gone, nothing was opened, and a later sign-in does not bring it back
      await expect(next).toHaveCount(0)
      expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('app_pane_show')
      await paneSignIn(page, 'first-account')
      await expect(page.getByTestId(START.accountWhy)).toBeVisible()
      await paneSignIn(page, 'clear')
      await expect(page.getByTestId(START.accountWhy)).toHaveCount(0)
      await expect(next).toHaveCount(0)

      // GIVEN: the same line after another new app
      await desktopShell.open('shell', makingLaunch({ bringIn: '/bring-in' }))
      await makeFromTheCard(page, 'crm')
      await paneSignIn(page, 'clear')
      await expect(next).toBeVisible()

      // WHEN: the person writes a first message instead
      await page.getByTestId(ID.input).fill('Add the VAT number to companies')
      await page.getByTestId(ID.send).click()

      // THEN: the message is sent, and the line is gone
      await expect
        .poll(async () => commandsOf(await desktopShell.ipcCalls()))
        .toContain('builder_send')
      await expect(next).toHaveCount(0)
    }
  )

  test(
    "APP-DESKTOP-START-PROJECT-026: should say the new app is empty with nothing to press when the app has no import page, in the person's language",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      const next = page.getByTestId(START.next)

      // GIVEN: a new app that has no page to bring data in on
      await desktopShell.open('shell', makingLaunch({}))
      await makeFromTheCard(page, 'website')

      // WHEN: the owner's account is made
      await paneSignIn(page, 'clear')

      // THEN: the line shows, can be closed, and offers no import
      await expect(next).toBeVisible()
      await expect(next.getByTestId(START.nextClose)).toBeVisible()
      await expect(next.getByTestId(START.nextBring)).toHaveCount(0)
      const english = (await next.innerText()).trim()

      // GIVEN: the same app, made in French
      await desktopShell.open('shell', makingLaunch({}, 'fr'))
      await makeFromTheCard(page, 'website', 'fr')

      // WHEN: the owner's account is made
      await paneSignIn(page, 'clear')

      // THEN: the line is in French, not the English one, and says tu
      await expect(next).toBeVisible()
      expect((await next.innerText()).trim()).not.toBe(english)
      await expect(next).not.toContainText(/\b(vous|votre|vos)\b/i)
    }
  )

  test(
    'APP-DESKTOP-START-PROJECT-027: should say nothing of the kind after an app made from a description, or from a tool when no record has a page apart',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      const next = page.getByTestId(START.next)

      // POSITIVE CONTROL: an app of the catalogue ends on the line
      await desktopShell.open('shell', makingLaunch({ bringIn: '/bring-in' }))
      await makeFromTheCard(page, 'crm')
      await paneSignIn(page, 'clear')
      await expect(next).toBeVisible()

      // GIVEN: an app made from Google Sheets, its report read and the app opened
      await desktopShell.open('shell', MADE_FROM_A_TOOL)
      await page.getByTestId(SCREEN.welcome).locator('[data-door="tool"]').click()
      await page.getByTestId(START.tool).filter({ hasText: 'Google Sheets' }).click()
      await page.getByTestId(START.toolExportFile).click()
      await page.getByTestId(START.toolStart).click()
      await expect(page.getByTestId(START.report)).toContainText('148')
      await page.getByTestId(START.openApp).click()
      await appIsReady(page)

      // WHEN: the owner's account is made
      await paneSignIn(page, 'first-account')
      await expect(page.getByTestId(START.accountWhy)).toBeVisible()
      await paneSignIn(page, 'clear')

      // THEN: the chat says nothing of an empty app
      await expect(page.getByTestId(START.accountWhy)).toHaveCount(0)
      await expect(next).toHaveCount(0)

      // GIVEN: an app made from a description
      await desktopShell.open('shell', MADE_FROM_A_DESCRIPTION)
      await page.getByTestId(SCREEN.welcome).locator('[data-door="describe"]').click()
      await appIsReady(page)

      // WHEN: the owner's account is made
      await paneSignIn(page, 'first-account')
      await expect(page.getByTestId(START.accountWhy)).toBeVisible()
      await paneSignIn(page, 'clear')

      // THEN: the chat says nothing of an empty app
      await expect(page.getByTestId(START.accountWhy)).toHaveCount(0)
      await expect(next).toHaveCount(0)
    }
  )

  // One step per criterion of this file; -012 is the `@desktop-bundle` tier's.
  // The family's main regression is `APP-DESKTOP-START-PROJECT-REGRESSION`, in
  // `start-a-second-app.spec.ts`.
  test(
    'APP-DESKTOP-START-PROJECT-READY-MADE-REGRESSION: start from a ready-made app',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step('APP-DESKTOP-START-PROJECT-005: ready-made apps grouped by need', async () => {
        await desktopShell.open('shell', EVERY_APP_READY)
        await templateCard(page).click()
        await expect(page.getByTestId(START.readyList).getByTestId(START.readyGroup)).toHaveCount(
          TEMPLATE_NEEDS.length
        )
      })

      await test.step('APP-DESKTOP-START-PROJECT-006: the chosen app made in this window', async () => {
        await page
          .getByTestId(START.readyApp)
          .filter({ hasText: startApp('hiring').name })
          .click()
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

      const next = page.getByTestId(START.next)
      const every = startAppsByNeed()

      await test.step('APP-DESKTOP-START-PROJECT-020: every app by need while none is ready-made, or while that cannot be read', async () => {
        await desktopShell.open('shell', launchWith([]))
        await expect(page.getByTestId(SCREEN.welcomeDoor)).toHaveCount(3)
        await expect
          .poll(async () => commandsOf(await desktopShell.ipcCalls()))
          .toContain('start_ready_list')
        await expect(templateCard(page)).toHaveAttribute('data-ready', 'false')
        await expect(page.locator('body')).not.toContainText(/cloud/i)
        await templateCard(page).click()
        await expect(
          page.getByTestId(START.catalogueDoor).getByTestId(START.readyGroup)
        ).toHaveCount(every.length)
        expect(await listedNames(page)).toEqual(namesOf(every))
        await expect(page.getByTestId(START.readyDoor)).toHaveCount(0)

        const { start_ready_list: _unread, ...responses } = launchWith([]).responses
        await desktopShell.open('shell', {
          responses,
          failures: { start_ready_list: 'not available here' },
        })
        await expect(templateCard(page)).toHaveAttribute('data-ready', 'false')
        await templateCard(page).click()
        await expect(page.getByTestId(START.catalogueDoor)).toBeVisible()
        expect(await listedNames(page)).toEqual(namesOf(every))
        await expect(page.locator('body')).not.toContainText('not available here')
      })

      await test.step('APP-DESKTOP-START-PROJECT-021: the ready-made apps alone once the native side answers them', async () => {
        const four = startAppsByNeed('en', FOUR_READY)
        await desktopShell.open('shell', launchWith(four))
        await expect(templateCard(page)).toHaveAttribute('data-ready', 'true')
        await templateCard(page).click()
        await expect(page.getByTestId(START.readyDoor)).toBeVisible()
        await expect(page.getByTestId(START.readyApp)).toHaveCount(4)
        expect(await listedNames(page)).toEqual(namesOf(four))
        await expect(page.getByTestId(START.catalogueDoor)).toHaveCount(0)
      })

      await test.step('APP-DESKTOP-START-PROJECT-022: from the ready-made apps to every app, and back', async () => {
        const ready = page.getByTestId(START.readyDoor)
        await ready.getByTestId(START.seeCatalogue).click()
        const door = page.getByTestId(START.catalogueDoor)
        await expect(door).toBeVisible()
        expect(await listedNames(page)).toEqual(namesOf(every))
        await door.getByRole('button').first().click()
        await expect(ready.getByTestId(START.readyApp)).toHaveCount(4)
      })

      await test.step('APP-DESKTOP-START-PROJECT-023: four apps named for their job, in both languages, and the one chosen made', async () => {
        await desktopShell.open('shell', launchWith([], 'fr'))
        await templateCard(page).click()
        expect(await listedNames(page)).toEqual(
          expect.arrayContaining(FOUR_READY.map((slug) => startApp(slug, 'fr').name))
        )

        await desktopShell.open('shell', {
          responses: { ...launchWith([]).responses, ai_choice_read: LOCAL_CHOICE },
        })
        await templateCard(page).click()
        expect(await listedNames(page)).toEqual(
          expect.arrayContaining([
            'Contacts and deals',
            'Finding new clients',
            'Quotes and invoices',
            'Social media posts',
          ])
        )
        await page.getByTestId(START.readyApp).filter({ hasText: 'Contacts and deals' }).click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_create')?.payload
          )
          .toEqual({ door: 'template', template: 'crm' })
      })

      await test.step('APP-DESKTOP-START-PROJECT-024: the new app said empty, its import page opened in one press', async () => {
        await desktopShell.open('shell', makingLaunch({ bringIn: '/bring-in' }))
        await makeFromTheCard(page, 'crm')
        await expect(next).toHaveCount(0)
        await paneSignIn(page, 'first-account')
        await expect(page.getByTestId(START.accountWhy)).toBeVisible()
        await expect(next).toHaveCount(0)
        await paneSignIn(page, 'clear')
        await expect(next).toBeVisible()
        await expect(page.getByTestId(START.accountWhy)).toHaveCount(0)
        await expect(next).not.toContainText(/example|sample|demo|cloud|template|seed|csv|schema/i)
        await next.getByTestId(START.nextBring).click()
        await expect
          .poll(async () =>
            (await desktopShell.ipcCalls())
              .filter((call) => call.cmd === 'app_pane_show')
              .map((call) => call.payload)
          )
          .toEqual([{ path: '/bring-in' }])
        await expect(next).toHaveCount(0)
        await paneSignIn(page, 'refused')
        await expect(page.getByTestId('pane-sign-in-refused')).toBeVisible()
        await paneSignIn(page, 'clear')
        await expect(page.getByTestId('pane-sign-in-refused')).toHaveCount(0)
        await expect(next).toHaveCount(0)
      })

      await test.step('APP-DESKTOP-START-PROJECT-025: the line gone for good once closed, or once a first message is sent', async () => {
        await desktopShell.open('shell', makingLaunch({ bringIn: '/bring-in' }))
        await makeFromTheCard(page, 'crm')
        await paneSignIn(page, 'clear')
        await next.getByTestId(START.nextClose).click()
        await expect(next).toHaveCount(0)
        expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('app_pane_show')
        await paneSignIn(page, 'first-account')
        await expect(page.getByTestId(START.accountWhy)).toBeVisible()
        await paneSignIn(page, 'clear')
        await expect(page.getByTestId(START.accountWhy)).toHaveCount(0)
        await expect(next).toHaveCount(0)

        await desktopShell.open('shell', makingLaunch({ bringIn: '/bring-in' }))
        await makeFromTheCard(page, 'crm')
        await paneSignIn(page, 'clear')
        await expect(next).toBeVisible()
        await page.getByTestId(ID.input).fill('Add the VAT number to companies')
        await page.getByTestId(ID.send).click()
        await expect
          .poll(async () => commandsOf(await desktopShell.ipcCalls()))
          .toContain('builder_send')
        await expect(next).toHaveCount(0)
      })

      await test.step('APP-DESKTOP-START-PROJECT-026: nothing to press but the close when the app has no import page, in both languages', async () => {
        await desktopShell.open('shell', makingLaunch({}))
        await makeFromTheCard(page, 'website')
        await paneSignIn(page, 'clear')
        await expect(next.getByTestId(START.nextClose)).toBeVisible()
        await expect(next.getByTestId(START.nextBring)).toHaveCount(0)
        const english = (await next.innerText()).trim()

        await desktopShell.open('shell', makingLaunch({}, 'fr'))
        await makeFromTheCard(page, 'website', 'fr')
        await paneSignIn(page, 'clear')
        await expect(next).toBeVisible()
        expect((await next.innerText()).trim()).not.toBe(english)
        await expect(next).not.toContainText(/\b(vous|votre|vos)\b/i)
      })

      await test.step('APP-DESKTOP-START-PROJECT-027: nothing of the kind after a description, or a tool whose records have no page apart', async () => {
        await desktopShell.open('shell', MADE_FROM_A_TOOL)
        await page.getByTestId(SCREEN.welcome).locator('[data-door="tool"]').click()
        await page.getByTestId(START.tool).filter({ hasText: 'Google Sheets' }).click()
        await page.getByTestId(START.toolExportFile).click()
        await page.getByTestId(START.toolStart).click()
        await expect(page.getByTestId(START.report)).toContainText('148')
        await page.getByTestId(START.openApp).click()
        await appIsReady(page)
        await paneSignIn(page, 'first-account')
        await expect(page.getByTestId(START.accountWhy)).toBeVisible()
        await paneSignIn(page, 'clear')
        await expect(page.getByTestId(START.accountWhy)).toHaveCount(0)
        await expect(next).toHaveCount(0)

        await desktopShell.open('shell', MADE_FROM_A_DESCRIPTION)
        await page.getByTestId(SCREEN.welcome).locator('[data-door="describe"]').click()
        await appIsReady(page)
        await paneSignIn(page, 'first-account')
        await expect(page.getByTestId(START.accountWhy)).toBeVisible()
        await paneSignIn(page, 'clear')
        await expect(page.getByTestId(START.accountWhy)).toHaveCount(0)
        await expect(next).toHaveCount(0)
      })
    }
  )
})
