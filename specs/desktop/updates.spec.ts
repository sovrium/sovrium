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
  PANEL_TEST_IDS as PANEL,
  SCREEN_TEST_IDS as SCREEN,
  STUDIO_WINDOW,
  commandsOf,
  emitBuilderFrame,
  emitShellEvent,
} from '@/specs/helpers/builder-panel'
import type { DesktopIpcFixture, DesktopShell } from '@/specs/fixtures/desktop-shell'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for Sovrium's own update, as an app's window tells it
 *
 * Source: docs/user-stories/as-business-owner/desktop/updates.md
 * US: US-DESKTOP-UPDATES
 *
 * The window's front end runs in the desktop shell harness with its IPC mocked,
 * and the spec plays the native side: `update_read` answers what is known when
 * the window opens, `update:changed` tells every change after that, and the
 * person's choices are the `update_*` commands the window sends. What the native
 * side decides (what counts as a security update, when a check is due, the order
 * of an installation) is proven there, by `cargo test`.
 */

/** What the native side says of the update: `UpdateView` in the window's own model. */
interface UpdateView extends Readonly<Record<string, unknown>> {
  readonly offer: { readonly security: boolean } | null
  readonly later: boolean
  readonly step: { readonly kind: string; readonly percent?: number | null }
}

const IDLE = { kind: 'idle' } as const
const NO_UPDATE: UpdateView = { offer: null, later: false, step: IDLE }
const ORDINARY: UpdateView = {
  offer: { security: false },
  later: false,
  step: IDLE,
}
const SECURITY: UpdateView = {
  offer: { security: true },
  later: false,
  step: IDLE,
}

/** What no message about an update may show: an advisory, a severity, a version, a command. */
const TECHNICAL =
  /GHSA|CVE|[Cc]riti(cal|que)|\b[Hh]igh\b|\b[Ss]evere|\d+\.\d+\.\d+|sovrium update|https?:/

/** The studio's window as it opens on `view`, with every update command answered. */
const studioKnowing = (view: UpdateView, ipc: DesktopIpcFixture = {}): DesktopIpcFixture => ({
  ...ipc,
  responses: {
    ...STUDIO_WINDOW.responses,
    settings_write: null,
    update_read: view,
    update_check: 'up-to-date',
    update_install: null,
    update_later: null,
    update_cancel: null,
    ...ipc.responses,
  },
})

/** Welcome, no app open yet, as it opens on `view`. */
async function openWelcome(
  page: Page,
  desktopShell: DesktopShell,
  view: UpdateView
): Promise<void> {
  const { responses } = studioKnowing(view)
  await desktopShell.open('shell', { responses: { ...responses, ...FIRST_LAUNCH.responses } })
  await expect(page.getByTestId(SCREEN.welcome)).toBeVisible()
}

/** The studio's window, its chat ready. */
async function openStudio(
  page: Page,
  desktopShell: DesktopShell,
  ipc: DesktopIpcFixture,
  locale: 'en' | 'fr' = 'en'
): Promise<void> {
  await desktopShell.open('shell', ipc)
  await emitBuilderFrame(page, { ...ATELIER_READY, locale })
  await expect(page.getByTestId(PANEL.input)).toBeVisible()
}

/** The studio's window, with Settings open. */
async function openSettings(
  page: Page,
  desktopShell: DesktopShell,
  ipc: DesktopIpcFixture,
  locale: 'en' | 'fr' = 'en'
): Promise<void> {
  await openStudio(page, desktopShell, ipc, locale)
  await page.getByTestId(SCREEN.openSettings).click()
  await expect(page.getByTestId(SCREEN.settings)).toBeVisible()
}

/** The native side tells the window what is now true of the update. */
const tellWindow = (page: Page, view: UpdateView): Promise<void> =>
  emitShellEvent(page, 'update:changed', view)

/** How many times the window sent `command`. */
const timesSent = async (desktopShell: DesktopShell, command: string): Promise<number> =>
  commandsOf(await desktopShell.ipcCalls()).filter((cmd) => cmd === command).length

/** What each Later of the window said of the message it put off, in order. */
const messagesPutOff = async (desktopShell: DesktopShell): Promise<readonly unknown[]> =>
  (await desktopShell.ipcCalls())
    .filter((call) => call.cmd === 'update_later')
    .map((call) => call.payload)

/** The message is on screen, at `step`, with nothing technical in it; returns its words. */
async function expectMessageAt(page: Page, step: string): Promise<string> {
  const message = page.getByTestId(SCREEN.updateMessage)
  await expect(message).toBeVisible()
  await expect(message).toHaveAttribute('data-step', step)
  const words = await message.innerText()
  expect(words).not.toMatch(TECHNICAL)
  return words
}

/** Which of the message's three choices the person has. */
async function expectChoices(
  page: Page,
  choices: { readonly install: boolean; readonly later: boolean; readonly cancel: boolean }
): Promise<void> {
  await expect(page.getByTestId(SCREEN.updateInstall)).toHaveCount(choices.install ? 1 : 0)
  await expect(page.getByTestId(SCREEN.updateLater)).toHaveCount(choices.later ? 1 : 0)
  await expect(page.getByTestId(SCREEN.updateCancel)).toHaveCount(choices.cancel ? 1 : 0)
}

const OFFERED = { install: true, later: true, cancel: false } as const
const UNDER_WAY = { install: false, later: false, cancel: true } as const
const NO_CHOICE = { install: false, later: false, cancel: false } as const

/** The answers with a sentence and nothing on offer, and what each one must say. */
const PLAIN_ANSWERS = [
  { answer: 'up-to-date', says: /latest version/i, never: /security|could not/i },
  { answer: 'no-fix-yet', says: /latest version.*security problem.*fix/is, never: /could not/i },
  { answer: 'notices-unread', says: /security notices could not/i, never: /latest version/i },
  { answer: 'not-checked', says: /could not check/i, never: /latest version|security/i },
] as const

/** Ask for a check in Settings, and read the sentence it ends on. */
async function askAndRead(page: Page): Promise<string> {
  await page.getByTestId(SCREEN.updateCheck).click()
  const answer = page.getByTestId(SCREEN.updateAnswer)
  await expect(answer).not.toBeEmpty()
  return answer.innerText()
}

/** The interface on a French computer. */
const onAFrenchComputer = (page: Page): Promise<unknown> =>
  page.addInitScript(() =>
    Object.defineProperty(navigator, 'languages', { get: () => ['fr-FR', 'fr'] })
  )

test.describe("US-DESKTOP-UPDATES: Sovrium's own update", () => {
  test(
    'APP-DESKTOP-UPDATES-001: should say a new version is ready, with one click to install it and one to put it off',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a new version on offer
      await openStudio(page, desktopShell, studioKnowing(ORDINARY))

      // WHEN: the person looks at the studio's window
      const words = await expectMessageAt(page, 'idle')

      // THEN: one message says a new version is ready, with its two choices
      await expect(page.getByTestId(SCREEN.updateMessage)).toHaveCount(1)
      expect(words).toMatch(/new version/i)
      expect(words).not.toMatch(/security/i)
      await expectChoices(page, OFFERED)
      // AND: nothing was installed or checked by opening the window; it only read what is known
      expect(await timesSent(desktopShell, 'update_read')).toBe(1)
      expect(await timesSent(desktopShell, 'update_install')).toBe(0)
      expect(await timesSent(desktopShell, 'update_check')).toBe(0)

      // WHEN: the person chooses to update
      await page.getByTestId(SCREEN.updateInstall).click()

      // THEN: that one click asks for the installation
      await expect.poll(() => timesSent(desktopShell, 'update_install')).toBe(1)
    }
  )

  test(
    'APP-DESKTOP-UPDATES-002: should say when the new version fixes a serious security problem, in words alone',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a new version on offer that fixes a serious security problem
      await openStudio(page, desktopShell, studioKnowing(SECURITY))

      // WHEN: the person looks at the studio's window
      const words = await expectMessageAt(page, 'idle')

      // THEN: the message says it fixes a security problem, with the same two choices
      expect(words).toMatch(/fixes a security problem/i)
      await expectChoices(page, OFFERED)
      // AND: it is announced politely, as an ordinary one is
      await expect(page.getByTestId(SCREEN.updateMessage)).toHaveAttribute('role', 'status')
    }
  )

  test(
    'APP-DESKTOP-UPDATES-003: should say nothing with nothing newer, or when what is known could not be read',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      const quiet = [
        { why: 'nothing newer', ipc: studioKnowing(NO_UPDATE) },
        {
          why: 'the state could not be read',
          ipc: studioKnowing(NO_UPDATE, { failures: { update_read: 'the store is unreadable' } }),
        },
        // Every other desktop spec opens a window that never answers these commands
        { why: 'no answer to any update command', ipc: STUDIO_WINDOW },
      ]
      for (const { why, ipc } of quiet) {
        // GIVEN: nothing to say of an update
        // WHEN: the studio's window opens
        await openStudio(page, desktopShell, ipc)

        // THEN: the window asked, and says nothing
        await expect.poll(() => timesSent(desktopShell, 'update_read'), why).toBe(1)
        await expect(page.getByTestId(SCREEN.updateMessage), why).toHaveCount(0)
        // AND: the chat works as usual
        await page.getByTestId(PANEL.input).fill('Add a phone number to each customer')
        await expect(page.getByTestId(PANEL.send), why).toBeEnabled()
        expect(desktopShell.pageErrors(), why).toEqual([])
        // AND: a version found later is told in that same window (the positive control)
        await tellWindow(page, ORDINARY)
        await expect(page.getByTestId(SCREEN.updateMessage), why).toBeVisible()
      }
    }
  )

  test(
    'APP-DESKTOP-UPDATES-004: should answer a check asked for in Settings with one plain sentence for what it came to',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      const heard = new Set<string>()
      for (const { answer, says, never } of PLAIN_ANSWERS) {
        // GIVEN: Settings, with checks on
        await openSettings(
          page,
          desktopShell,
          studioKnowing(NO_UPDATE, { responses: { update_check: answer } })
        )
        await expect(page.getByTestId(SCREEN.updateAnswer)).toBeEmpty()

        // WHEN: the person asks to check
        const sentence = await askAndRead(page)

        // THEN: one plain sentence says what it came to
        expect(sentence, answer).toMatch(says)
        expect(sentence, answer).not.toMatch(never)
        expect(sentence, answer).not.toMatch(TECHNICAL)
        expect(await timesSent(desktopShell, 'update_check'), answer).toBe(1)
        // AND: the person may ask again
        await expect(page.getByTestId(SCREEN.updateCheck)).toBeEnabled()
        heard.add(sentence)
      }
      expect(heard.size).toBe(PLAIN_ANSWERS.length)

      // GIVEN: a check that is refused before it answers
      await openSettings(
        page,
        desktopShell,
        studioKnowing(NO_UPDATE, { failures: { update_check: 'the check did not end' } })
      )
      // WHEN: the person asks to check
      // THEN: it reads as a check that could not be made, without the refusal's own words
      const refused = await askAndRead(page)
      expect(refused).toMatch(/could not check/i)
      expect(refused).not.toContain('did not end')

      // GIVEN: a check that takes its time
      await openSettings(
        page,
        desktopShell,
        studioKnowing(NO_UPDATE, { pending: ['update_check'] })
      )
      // WHEN: the person asks to check
      await page.getByTestId(SCREEN.updateCheck).click()
      // THEN: the button waits, with no answer yet
      await expect(page.getByTestId(SCREEN.updateCheck)).toBeDisabled()
      await expect(page.getByTestId(SCREEN.updateAnswer)).toBeEmpty()
    }
  )

  test(
    'APP-DESKTOP-UPDATES-005: should bring back in Settings an update put off, and say when it leaves a security problem unfixed',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      const found = [
        { answer: 'offer', adds: undefined },
        { answer: 'offer-without-fix', adds: /security problem/i },
      ] as const
      for (const { answer, adds } of found) {
        // GIVEN: an update put off until later, and Settings open
        await openSettings(
          page,
          desktopShell,
          studioKnowing({ ...ORDINARY, later: true }, { responses: { update_check: answer } })
        )
        await expect(page.getByTestId(SCREEN.updateMessage), answer).toHaveCount(0)

        // WHEN: the person asks to check, and the native side finds it still on offer
        await page.getByTestId(SCREEN.updateCheck).click()
        await tellWindow(page, ORDINARY)

        // THEN: the message is back, in Settings, with its two choices
        await expectMessageAt(page, 'idle')
        await expect(
          page.getByTestId(SCREEN.settings).getByTestId(SCREEN.updateMessage),
          answer
        ).toBeVisible()
        await expectChoices(page, OFFERED)
        // AND: a sentence is added only when a known security problem stays unfixed
        await expect(page.getByTestId(SCREEN.updateCheck), answer).toBeEnabled()
        const sentence = page.getByTestId(SCREEN.updateAnswer)
        if (adds === undefined) await expect(sentence, answer).toBeEmpty()
        else await expect(sentence, answer).toHaveText(adds)
      }
    }
  )

  test(
    'APP-DESKTOP-UPDATES-006: should say in Settings who is asked and what they see, with checks on or off',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      for (const checkUpdates of [true, false]) {
        // GIVEN: checks on, then off
        const settings = { ...STUDIO_WINDOW.responses.settings_read, checkUpdates }
        await openSettings(
          page,
          desktopShell,
          studioKnowing(NO_UPDATE, { responses: { settings_read: settings } })
        )

        // WHEN: the person reads Sovrium's part of Settings
        const part = page.getByTestId(SCREEN.settingsSovriumPart)
        await expect(part.getByRole('switch')).toBeChecked({ checked: checkUpdates })
        const words = await part.innerText()

        // THEN: both sites are named, with what is read there and what they see
        expect(words).toContain('sovrium.com')
        expect(words).toMatch(/security notices.*GitHub/is)
        expect(words).toMatch(/internet address/i)
      }
    }
  )

  test(
    'APP-DESKTOP-UPDATES-007: should drop the message and the offer to check once the person switches checks off',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: an update on offer, and Settings open with checks on
      await openSettings(page, desktopShell, studioKnowing(ORDINARY))
      await expect(page.getByTestId(SCREEN.updateMessage)).toBeVisible()
      await expect(page.getByTestId(SCREEN.updateCheck)).toBeVisible()

      // WHEN: the person switches checks off, and the native side takes it in
      await page.getByTestId(SCREEN.updates).getByRole('switch').click()
      await tellWindow(page, NO_UPDATE)

      // THEN: the choice is sent to be kept
      const writes = (await desktopShell.ipcCalls()).filter((call) => call.cmd === 'settings_write')
      expect(writes).toHaveLength(1)
      expect(JSON.stringify(writes[0]?.payload)).toContain('"checkUpdates":false')
      // AND: the message is gone, and Settings no longer offers to check
      await expect(page.getByTestId(SCREEN.updateMessage)).toHaveCount(0)
      await expect(page.getByTestId(SCREEN.updateCheck)).toHaveCount(0)
      expect(await timesSent(desktopShell, 'update_check')).toBe(0)
    }
  )

  test(
    'APP-DESKTOP-UPDATES-008: should put the message off in the window, and in one where nobody clicked',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the message in the studio's window
      await openStudio(page, desktopShell, studioKnowing(ORDINARY))
      await expectMessageAt(page, 'idle')

      // WHEN: the person chooses Later, and the native side tells every window
      await page.getByTestId(SCREEN.updateLater).click()
      // THEN: it says that what was put off is an ordinary update
      await expect.poll(() => messagesPutOff(desktopShell)).toEqual([{ security: false }])
      await tellWindow(page, { ...ORDINARY, later: true })
      // AND: the message leaves the window, and nothing is installed
      await expect(page.getByTestId(SCREEN.updateMessage)).toHaveCount(0)
      expect(await timesSent(desktopShell, 'update_install')).toBe(0)

      // GIVEN: another window showing it, where nobody clicked
      await openStudio(page, desktopShell, studioKnowing(ORDINARY))
      await expectMessageAt(page, 'idle')
      // WHEN: it hears that the message was put off elsewhere
      await tellWindow(page, { ...ORDINARY, later: true })
      // THEN: its message leaves too, without a command of its own
      await expect(page.getByTestId(SCREEN.updateMessage)).toHaveCount(0)
      expect(await timesSent(desktopShell, 'update_later')).toBe(0)

      // WHEN: the update turns out to fix a serious security problem, and is put off in its turn
      await tellWindow(page, SECURITY)
      await page.getByTestId(SCREEN.updateLater).click()
      // THEN: it says that what was put off is a security update
      await expect.poll(() => messagesPutOff(desktopShell)).toEqual([{ security: true }])

      // WHEN: a window opens while it is still put off
      await openStudio(page, desktopShell, studioKnowing({ ...ORDINARY, later: true }))
      // THEN: it says nothing
      await expect.poll(() => timesSent(desktopShell, 'update_read')).toBe(1)
      await expect(page.getByTestId(SCREEN.updateMessage)).toHaveCount(0)
    }
  )

  test(
    'APP-DESKTOP-UPDATES-009: should show the download and its progress, and let the person cancel it',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: an update the person chose to install
      await openStudio(page, desktopShell, studioKnowing(ORDINARY))
      await page.getByTestId(SCREEN.updateInstall).click()

      // WHEN: the download starts, its size not known yet
      await tellWindow(page, { ...ORDINARY, step: { kind: 'downloading', percent: null } })
      // THEN: the window says so with no progress to show, and offers only to cancel
      await expectMessageAt(page, 'downloading')
      const progress = page.getByTestId(SCREEN.updateMessage).getByRole('progressbar')
      await expect(progress).toHaveCount(0)
      await expectChoices(page, UNDER_WAY)

      // WHEN: part of it has arrived
      await tellWindow(page, { ...ORDINARY, step: { kind: 'downloading', percent: 42 } })
      // THEN: the progress shows how much
      await expect(progress).toHaveAttribute('aria-valuenow', '42')

      // WHEN: the person cancels, and the native side gives up on it
      await page.getByTestId(SCREEN.updateCancel).click()
      await expect.poll(() => timesSent(desktopShell, 'update_cancel')).toBe(1)
      await tellWindow(page, ORDINARY)
      // THEN: the message is back with its two choices
      await expectMessageAt(page, 'idle')
      await expectChoices(page, OFFERED)
    }
  )

  test(
    'APP-DESKTOP-UPDATES-010: should say Sovrium restarts once the change is finished and can be cancelled, then leave nothing to choose once the installation begins',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: an update downloaded while an AI is changing an app
      await openStudio(page, desktopShell, studioKnowing(SECURITY))

      // WHEN: the native side waits for that change
      await tellWindow(page, { ...SECURITY, step: { kind: 'waiting' } })
      // THEN: the window says Sovrium restarts afterwards, and it can still be cancelled
      expect(await expectMessageAt(page, 'waiting')).toMatch(/restarts once/i)
      await expectChoices(page, UNDER_WAY)

      // WHEN: the installation begins
      await tellWindow(page, { ...SECURITY, step: { kind: 'installing' } })
      // THEN: the window says so, and nothing can be chosen
      await expectMessageAt(page, 'installing')
      await expectChoices(page, NO_CHOICE)
    }
  )

  test(
    'APP-DESKTOP-UPDATES-011: should say an installation failed, offer to try again, and keep the conversation usable',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: an installation the person asked for
      await openStudio(page, desktopShell, studioKnowing(ORDINARY))
      await page.getByTestId(SCREEN.updateInstall).click()
      await expect.poll(() => timesSent(desktopShell, 'update_install')).toBe(1)

      // WHEN: it fails
      await tellWindow(page, { ...ORDINARY, step: { kind: 'failed' } })

      // THEN: the window says so, and offers to try again or to put it off
      expect(await expectMessageAt(page, 'failed')).toMatch(/could not be installed/i)
      await expectChoices(page, OFFERED)
      // AND: the conversation can be used
      await page.getByTestId(PANEL.input).fill('Add a phone number to each customer')
      await expect(page.getByTestId(PANEL.send)).toBeEnabled()

      // WHEN: the person tries again
      await page.getByTestId(SCREEN.updateInstall).click()
      // THEN: a second installation is asked for
      await expect.poll(() => timesSent(desktopShell, 'update_install')).toBe(2)
    }
  )

  test(
    'APP-DESKTOP-UPDATES-012: should lead from the hidden panel to the message, and only when there is one',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the panel hidden, with nothing to say
      await openStudio(page, desktopShell, studioKnowing(NO_UPDATE))
      await page.getByTestId(PANEL.hide).click()
      await expect(page.getByTestId(PANEL.rail)).toBeVisible()
      await expect(page.getByTestId(SCREEN.railUpdate)).toHaveCount(0)

      // WHEN: a new version is found
      await tellWindow(page, ORDINARY)
      // THEN: the rail shows a button that says what it is for
      await expect(page.getByTestId(SCREEN.railUpdate)).toHaveAccessibleName(/update/i)

      // WHEN: the person chooses it
      await page.getByTestId(SCREEN.railUpdate).click()
      // THEN: the panel opens on the message
      await expect(page.getByTestId(PANEL.panel)).toBeVisible()
      await expectMessageAt(page, 'idle')
    }
  )

  test(
    'APP-DESKTOP-UPDATES-013: should not speak of an update on offer on the Welcome screen, and show one being installed',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the Welcome screen, no app open yet
      await openWelcome(page, desktopShell, SECURITY)

      // WHEN: an update is on offer, known at opening then told again
      await tellWindow(page, SECURITY)
      // THEN: the window does not speak of it
      await expect(page.getByTestId(SCREEN.updateMessage)).toHaveCount(0)

      // WHEN: its installation is asked for elsewhere, and it downloads
      await tellWindow(page, { ...SECURITY, step: { kind: 'downloading', percent: 40 } })
      // THEN: Welcome shows how far it is, and offers to cancel
      await expectMessageAt(page, 'downloading')
      await expect(page.getByTestId(SCREEN.updateMessage).getByRole('progressbar')).toHaveAttribute(
        'aria-valuenow',
        '40'
      )
      await expectChoices(page, UNDER_WAY)
      await expect(page.getByTestId(SCREEN.welcome)).toBeVisible()

      // WHEN: the person cancels, and the native side gives up on it
      await page.getByTestId(SCREEN.updateCancel).click()
      await expect.poll(() => timesSent(desktopShell, 'update_cancel')).toBe(1)
      await tellWindow(page, SECURITY)
      // THEN: with nothing under way, Welcome is silent again
      await expect(page.getByTestId(SCREEN.updateMessage)).toHaveCount(0)

      // WHEN: an installation fails
      await tellWindow(page, { ...SECURITY, step: { kind: 'failed' } })
      // THEN: Welcome says so, with its two choices
      await expectMessageAt(page, 'failed')
      await expectChoices(page, OFFERED)

      // WHEN: that is over, and the first app opens in that window
      await tellWindow(page, SECURITY)
      await expect(page.getByTestId(SCREEN.updateMessage)).toHaveCount(0)
      await emitBuilderFrame(page, ATELIER_READY)
      // THEN: the offer shows there
      await expectMessageAt(page, 'idle')
    }
  )

  test(
    'APP-DESKTOP-UPDATES-014: should speak of an update in French on a French computer, in the panel and in Settings',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a French computer, with a security update on offer
      await onAFrenchComputer(page)
      const ipc = studioKnowing(SECURITY, { responses: { update_check: 'offer-without-fix' } })
      await openStudio(page, desktopShell, ipc, 'fr')
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr')

      // WHEN: the person reads the message at each step
      const steps = [
        IDLE,
        { kind: 'downloading', percent: 42 },
        { kind: 'waiting' },
        { kind: 'installing' },
        { kind: 'failed' },
      ]
      for (const step of steps) {
        await tellWindow(page, { ...SECURITY, step })
        const words = await expectMessageAt(page, step.kind)
        // THEN: it is in French
        expect(words, step.kind).toMatch(/mise à jour/i)
        expect(words, step.kind).not.toMatch(/\b(update|later|cancel|restarts?|security|again)\b/i)
      }

      // WHEN: the person opens Settings and asks to check
      await page.getByTestId(SCREEN.openSettings).click()
      const answer = await askAndRead(page)
      // THEN: the answer, the button and what is said of the two sites are in French
      expect(answer).toMatch(/problème de sécurité/i)
      const part = await page.getByTestId(SCREEN.settingsSovriumPart).innerText()
      expect(part).toMatch(/avis de sécurité/i)
      expect(part).toMatch(/adresse internet/i)
      expect(part).not.toMatch(/\b(check|updates?|security|notices|address)\b/i)
    }
  )

  test(
    "APP-DESKTOP-UPDATES-REGRESSION: an app's window speaks of an update only when there is one, and does what the person chooses",
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step('APP-DESKTOP-UPDATES-013: Welcome speaks of an installation alone', async () => {
        await openWelcome(page, desktopShell, SECURITY)
        await tellWindow(page, SECURITY)
        await expect(page.getByTestId(SCREEN.updateMessage)).toHaveCount(0)
        await tellWindow(page, { ...SECURITY, step: { kind: 'downloading', percent: 40 } })
        await expectMessageAt(page, 'downloading')
        await expectChoices(page, UNDER_WAY)
        await tellWindow(page, SECURITY)
        await expect(page.getByTestId(SCREEN.updateMessage)).toHaveCount(0)
        await emitBuilderFrame(page, ATELIER_READY)
        await expectMessageAt(page, 'idle')
      })

      await test.step('APP-DESKTOP-UPDATES-003: nothing newer, nothing said', async () => {
        await openStudio(page, desktopShell, studioKnowing(NO_UPDATE))
        await expect.poll(() => timesSent(desktopShell, 'update_read')).toBe(1)
        await expect(page.getByTestId(SCREEN.updateMessage)).toHaveCount(0)
        expect(desktopShell.pageErrors()).toEqual([])
      })

      await test.step('APP-DESKTOP-UPDATES-012: the rail leads to the message', async () => {
        await page.getByTestId(PANEL.hide).click()
        await expect(page.getByTestId(PANEL.rail)).toBeVisible()
        await expect(page.getByTestId(SCREEN.railUpdate)).toHaveCount(0)
        await tellWindow(page, ORDINARY)
        await page.getByTestId(SCREEN.railUpdate).click()
        await expect(page.getByTestId(PANEL.panel)).toBeVisible()
      })

      await test.step('APP-DESKTOP-UPDATES-001: a new version, two choices, one click', async () => {
        expect(await expectMessageAt(page, 'idle')).toMatch(/new version/i)
        await expectChoices(page, OFFERED)
        expect(await timesSent(desktopShell, 'update_install')).toBe(0)
        await page.getByTestId(SCREEN.updateInstall).click()
        await expect.poll(() => timesSent(desktopShell, 'update_install')).toBe(1)
      })

      await test.step('APP-DESKTOP-UPDATES-009: the download, then a cancel', async () => {
        await tellWindow(page, { ...ORDINARY, step: { kind: 'downloading', percent: 42 } })
        await expectMessageAt(page, 'downloading')
        const progress = page.getByTestId(SCREEN.updateMessage).getByRole('progressbar')
        await expect(progress).toHaveAttribute('aria-valuenow', '42')
        await expectChoices(page, UNDER_WAY)
        await page.getByTestId(SCREEN.updateCancel).click()
        await expect.poll(() => timesSent(desktopShell, 'update_cancel')).toBe(1)
      })

      await test.step('APP-DESKTOP-UPDATES-002: a security update says so', async () => {
        await tellWindow(page, SECURITY)
        expect(await expectMessageAt(page, 'idle')).toMatch(/fixes a security problem/i)
      })

      await test.step('APP-DESKTOP-UPDATES-010: waits, then nothing to choose', async () => {
        await tellWindow(page, { ...SECURITY, step: { kind: 'waiting' } })
        await expectMessageAt(page, 'waiting')
        await expectChoices(page, UNDER_WAY)
        await tellWindow(page, { ...SECURITY, step: { kind: 'installing' } })
        await expectMessageAt(page, 'installing')
        await expectChoices(page, NO_CHOICE)
      })

      await test.step('APP-DESKTOP-UPDATES-011: a failure, then another try', async () => {
        await tellWindow(page, { ...SECURITY, step: { kind: 'failed' } })
        await expectMessageAt(page, 'failed')
        await expectChoices(page, OFFERED)
        await page.getByTestId(SCREEN.updateInstall).click()
        await expect.poll(() => timesSent(desktopShell, 'update_install')).toBe(2)
      })

      await test.step('APP-DESKTOP-UPDATES-008: Later puts the message off', async () => {
        await tellWindow(page, SECURITY)
        await page.getByTestId(SCREEN.updateLater).click()
        await expect.poll(() => messagesPutOff(desktopShell)).toEqual([{ security: true }])
        await tellWindow(page, { ...SECURITY, later: true })
        await expect(page.getByTestId(SCREEN.updateMessage)).toHaveCount(0)
      })

      await test.step('APP-DESKTOP-UPDATES-006: who is asked, and what they see', async () => {
        await page.getByTestId(SCREEN.openSettings).click()
        const part = page.getByTestId(SCREEN.settingsSovriumPart)
        await expect(part).toContainText('sovrium.com')
        await expect(part).toContainText(/internet address/i)
      })

      await test.step('APP-DESKTOP-UPDATES-004: a check asked for is answered', async () => {
        expect(await askAndRead(page)).toMatch(/latest version/i)
        await expect(page.getByTestId(SCREEN.updateCheck)).toBeEnabled()
      })

      await test.step('APP-DESKTOP-UPDATES-005: asking brings the message back', async () => {
        await expect(page.getByTestId(SCREEN.updateMessage)).toHaveCount(0)
        await page.getByTestId(SCREEN.updateCheck).click()
        await tellWindow(page, SECURITY)
        await expectMessageAt(page, 'idle')
      })

      await test.step('APP-DESKTOP-UPDATES-007: checks off, no message, no check', async () => {
        await page.getByTestId(SCREEN.updates).getByRole('switch').click()
        await tellWindow(page, NO_UPDATE)
        await expect.poll(() => timesSent(desktopShell, 'settings_write')).toBe(1)
        await expect(page.getByTestId(SCREEN.updateMessage)).toHaveCount(0)
        await expect(page.getByTestId(SCREEN.updateCheck)).toHaveCount(0)
      })

      await test.step('APP-DESKTOP-UPDATES-014: in French on a French computer', async () => {
        await onAFrenchComputer(page)
        const ipc = studioKnowing(SECURITY, { responses: { update_check: 'no-fix-yet' } })
        await openStudio(page, desktopShell, ipc, 'fr')
        expect(await expectMessageAt(page, 'idle')).toMatch(/mise à jour/i)
        await page.getByTestId(SCREEN.openSettings).click()
        expect(await askAndRead(page)).toMatch(/problème de sécurité/i)
      })
    }
  )
})
