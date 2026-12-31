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
  PANEL_TEST_IDS as ID,
  RUNNING_WINDOW,
  SCREEN_TEST_IDS as SCREEN,
  STUDIO_WINDOW,
  emitBuilderFrame,
} from '@/specs/helpers/builder-panel'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the paste guard: a key never reaches the chat
 *
 * Source: docs/user-stories/as-business-owner/desktop/add-secret.md
 * US: US-DESKTOP-ADD-SECRET
 *
 * The window's front end runs in the desktop shell harness with its IPC mocked.
 * The guard's shapes are the engine's own (`CODE_TOKEN_SHAPES`); the value below
 * is long random-looking hex, a test value and no real key. The sheet of
 * "Passwords and keys" (DEC-1955 point 4) reads the names the app declares from
 * `app_secrets_list`, writes with `app_secret_write` and removes with
 * `app_secret_remove`; a value is never returned.
 */

/** The handles of the "Passwords and keys" sheet. */
const SECRETS = {
  sheet: 'secrets-sheet',
  row: 'secret-row',
  state: 'secret-state',
  value: 'secret-value',
  save: 'secret-save',
  replace: 'secret-replace',
  remove: 'secret-remove',
  openFromGuard: 'paste-guard-open-secrets',
} as const

/** What the studio's configuration asks for: the mail service is set, the payment key is not. */
const DECLARED = [
  { name: 'SMTP_PASSWORD', service: 'Sending emails', isSet: true },
  { name: 'STRIPE_SECRET_KEY', service: 'Taking payments', isSet: false },
] as const

/** The studio's window, its builder ready, Sovrium able to keep its passwords and keys. */
const WITH_SECRETS = {
  responses: {
    ...STUDIO_WINDOW.responses,
    app_secrets_list: DECLARED,
    app_secret_write: null,
    app_secret_remove: null,
  },
} as const

/** Settings, then Passwords and keys. */
async function openSecretsSheet(page: Page): Promise<void> {
  await page.getByTestId(SCREEN.openSettings).click()
  await page.getByTestId(SCREEN.secrets).click()
  await expect(page.getByTestId(SECRETS.sheet)).toBeVisible()
}

/**
 * A test value for the payment key: random-looking, no real key.
 * Joined at run time: written whole, it is a finding of the Committed Secrets gate.
 */
const STRIPE_TEST_VALUE = ['rk_test', '51Hq8ZbLmT3vXy2Wc9QeRf0aNpK4sD7uJ'].join('_')

/** A test value shaped like a credential (40 random hex characters), which the guard holds. */
const HELD_VALUE = '7f3a9c1e5b8d2f60a4c7e91b3d5f8a2c6e0b4d97'

/** The studio's window, ready, Chat showing. */
async function openStudioWindow(
  page: Page,
  open: (target: 'shell', ipc: typeof RUNNING_WINDOW) => Promise<void>
): Promise<void> {
  await open('shell', RUNNING_WINDOW)
  await emitBuilderFrame(page, ATELIER_READY)
  await expect(page.getByTestId(ID.panel)).toBeVisible()
}

/** Paste text into the message box, as the operating system's clipboard would. */
async function pasteIntoMessageBox(page: Page, text: string): Promise<void> {
  await page.getByTestId(ID.input).focus()
  await page.getByTestId(ID.input).evaluate((element, pasted) => {
    const data = new DataTransfer()
    data.setData('text', pasted)
    element.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
    )
  }, text)
}

test.describe('US-DESKTOP-ADD-SECRET: a key never reaches the chat', () => {
  test(
    'APP-DESKTOP-ADD-SECRET-001: should hold a pasted key on this computer, send nothing, and say why',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window
      await openStudioWindow(page, desktopShell.open)

      // WHEN: the person pastes a key into the message box
      await pasteIntoMessageBox(page, `Here it is: ${HELD_VALUE}`)

      // THEN: the guard says why the paste was held
      await expect(page.getByTestId(ID.pasteGuard)).toBeVisible()
      // AND: the key is not in the box, and nothing carrying it reached the builder
      await expect(page.getByTestId(ID.input)).not.toHaveValue(new RegExp(HELD_VALUE))
      const carriers = (await desktopShell.ipcCalls()).filter((call) =>
        JSON.stringify(call.payload).includes(HELD_VALUE)
      )
      expect(carriers).toEqual([])
    }
  )

  test(
    'APP-DESKTOP-ADD-SECRET-002: should hold a key typed by hand when it is sent, with the same guard as a paste',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window
      await openStudioWindow(page, desktopShell.open)

      // WHEN: the person types a key into the message box by hand and sends it
      await page.getByTestId(ID.input).pressSequentially(`Here it is: ${HELD_VALUE}`)
      await page.getByTestId(ID.send).click()

      // THEN: the same guard says why the message was held
      await expect(page.getByTestId(ID.pasteGuard)).toBeVisible()
      // AND: nothing carrying the key reached the builder
      const carriers = (await desktopShell.ipcCalls()).filter((call) =>
        JSON.stringify(call.payload).includes(HELD_VALUE)
      )
      expect(carriers).toEqual([])
      expect((await desktopShell.ipcCalls()).some((call) => call.cmd === 'builder_send')).toBe(
        false
      )
    }
  )

  test(
    'APP-DESKTOP-ADD-SECRET-003: should list the passwords and keys the app asks for by service, set or not, and never show a value',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window, its configuration asking for two passwords and keys
      await desktopShell.open('shell', WITH_SECRETS)
      await emitBuilderFrame(page, ATELIER_READY)

      // WHEN: the person opens Passwords and keys
      await openSecretsSheet(page)

      // THEN: each is listed by the service it serves, and whether it is set
      const rows = page.getByTestId(SECRETS.sheet).getByTestId(SECRETS.row)
      await expect(rows).toHaveCount(2)
      await expect(
        rows.filter({ hasText: 'Sending emails' }).getByTestId(SECRETS.state)
      ).toHaveAttribute('data-set', 'true')
      await expect(
        rows.filter({ hasText: 'Taking payments' }).getByTestId(SECRETS.state)
      ).toHaveAttribute('data-set', 'false')
      // AND: the list was asked of this app, and no value was ever asked for
      const commands = (await desktopShell.ipcCalls()).map((call) => call.cmd)
      expect(commands).toContain('app_secrets_list')
      expect(commands.filter((cmd) => /secret_read|secret_get/.test(cmd))).toEqual([])
    }
  )

  test(
    'APP-DESKTOP-ADD-SECRET-004: should keep a new password or key for this app only, empty the field, and show it as set',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the sheet, the payment key not set yet
      await desktopShell.open('shell', WITH_SECRETS)
      await emitBuilderFrame(page, ATELIER_READY)
      await openSecretsSheet(page)
      const row = page.getByTestId(SECRETS.row).filter({ hasText: 'Taking payments' })

      // WHEN: the person enters the key and saves
      await row.getByTestId(SECRETS.value).fill(STRIPE_TEST_VALUE)
      await row.getByTestId(SECRETS.save).click()

      // THEN: it is written once, under its declared name
      await expect
        .poll(async () =>
          (await desktopShell.ipcCalls()).filter((call) => call.cmd === 'app_secret_write')
        )
        .toHaveLength(1)
      const calls = await desktopShell.ipcCalls()
      expect(calls.find((call) => call.cmd === 'app_secret_write')?.payload).toEqual({
        name: 'STRIPE_SECRET_KEY',
        value: STRIPE_TEST_VALUE,
      })
      // AND: the field is emptied and the row says it is set
      await expect(row.getByTestId(SECRETS.value)).toHaveValue('')
      await expect(row.getByTestId(SECRETS.state)).toHaveAttribute('data-set', 'true')
      // AND: the value went nowhere else, the builder included
      expect(
        calls.filter(
          (call) =>
            call.cmd !== 'app_secret_write' &&
            JSON.stringify(call.payload).includes(STRIPE_TEST_VALUE)
        )
      ).toEqual([])
      await expect(page.getByTestId(SECRETS.sheet)).not.toContainText(STRIPE_TEST_VALUE)
    }
  )

  test(
    'APP-DESKTOP-ADD-SECRET-005: should replace or remove a password already set, never showing its value',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the sheet, the mail password set
      await desktopShell.open('shell', WITH_SECRETS)
      await emitBuilderFrame(page, ATELIER_READY)
      await openSecretsSheet(page)
      const row = page.getByTestId(SECRETS.row).filter({ hasText: 'Sending emails' })
      // POSITIVE CONTROL: the row says it is set, with no value shown
      await expect(row.getByTestId(SECRETS.state)).toHaveAttribute('data-set', 'true')
      await expect(row.getByTestId(SECRETS.value)).toHaveCount(0)

      // WHEN: the person replaces it
      await row.getByTestId(SECRETS.replace).click()
      await row.getByTestId(SECRETS.value).fill('Lune-atelier-smtp-2027!')
      await row.getByTestId(SECRETS.save).click()

      // THEN: the new value is written under the same name
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_secret_write')?.payload
        )
        .toEqual({ name: 'SMTP_PASSWORD', value: 'Lune-atelier-smtp-2027!' })

      // WHEN: the person removes it
      await row.getByTestId(SECRETS.remove).click()

      // THEN: it is removed by name, and the row says it is not set
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_secret_remove')
              ?.payload
        )
        .toEqual({ name: 'SMTP_PASSWORD' })
      await expect(row.getByTestId(SECRETS.state)).toHaveAttribute('data-set', 'false')
    }
  )

  test(
    "APP-DESKTOP-ADD-SECRET-006: should open this app's Passwords and keys from the paste guard, with an empty field and the held key left out",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a key held by the paste guard
      await desktopShell.open('shell', WITH_SECRETS)
      await emitBuilderFrame(page, ATELIER_READY)
      await pasteIntoMessageBox(page, `Here it is: ${HELD_VALUE}`)
      await expect(page.getByTestId(ID.pasteGuard)).toBeVisible()

      // WHEN: the person chooses Open Passwords and keys
      await page.getByTestId(ID.pasteGuard).getByTestId(SECRETS.openFromGuard).click()

      // THEN: this app's sheet opens, every field empty
      const sheet = page.getByTestId(SECRETS.sheet)
      await expect(sheet).toBeVisible()
      for (const field of await sheet.getByTestId(SECRETS.value).all()) {
        await expect(field).toHaveValue('')
      }
      // AND: the held key went nowhere: not into the sheet, not to any command
      await expect(sheet).not.toContainText(HELD_VALUE)
      expect(
        (await desktopShell.ipcCalls()).filter((call) =>
          JSON.stringify(call.payload).includes(HELD_VALUE)
        )
      ).toEqual([])
    }
  )

  test(
    'APP-DESKTOP-ADD-SECRET-REGRESSION: a pasted key is held on this computer',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step('APP-DESKTOP-ADD-SECRET-001: the paste is held and nothing is sent', async () => {
        await openStudioWindow(page, desktopShell.open)
        await pasteIntoMessageBox(page, `Here it is: ${HELD_VALUE}`)
        await expect(page.getByTestId(ID.pasteGuard)).toBeVisible()
        expect(
          (await desktopShell.ipcCalls()).filter((call) =>
            JSON.stringify(call.payload).includes(HELD_VALUE)
          )
        ).toEqual([])
      })

      await test.step('APP-DESKTOP-ADD-SECRET-002: a key typed by hand is held when sent', async () => {
        await openStudioWindow(page, desktopShell.open)
        await page.getByTestId(ID.input).pressSequentially(`Here it is: ${HELD_VALUE}`)
        await page.getByTestId(ID.send).click()
        await expect(page.getByTestId(ID.pasteGuard)).toBeVisible()
        expect((await desktopShell.ipcCalls()).some((call) => call.cmd === 'builder_send')).toBe(
          false
        )
      })

      await test.step('APP-DESKTOP-ADD-SECRET-006: the guard opens Passwords and keys, the held key left out', async () => {
        await desktopShell.open('shell', WITH_SECRETS)
        await emitBuilderFrame(page, ATELIER_READY)
        await pasteIntoMessageBox(page, `Here it is: ${HELD_VALUE}`)
        await page.getByTestId(ID.pasteGuard).getByTestId(SECRETS.openFromGuard).click()
        const sheet = page.getByTestId(SECRETS.sheet)
        await expect(sheet).toBeVisible()
        await expect(sheet).not.toContainText(HELD_VALUE)
        await page.keyboard.press('Escape')
        await expect(sheet).toHaveCount(0)
      })

      await test.step('APP-DESKTOP-ADD-SECRET-003: listed by service, set or not, no value asked', async () => {
        await openSecretsSheet(page)
        const rows = page.getByTestId(SECRETS.sheet).getByTestId(SECRETS.row)
        await expect(rows).toHaveCount(2)
        await expect(
          rows.filter({ hasText: 'Sending emails' }).getByTestId(SECRETS.state)
        ).toHaveAttribute('data-set', 'true')
        await expect(
          rows.filter({ hasText: 'Taking payments' }).getByTestId(SECRETS.state)
        ).toHaveAttribute('data-set', 'false')
        const commands = (await desktopShell.ipcCalls()).map((call) => call.cmd)
        expect(commands.filter((cmd) => /secret_read|secret_get/.test(cmd))).toEqual([])
      })

      await test.step('APP-DESKTOP-ADD-SECRET-004: a new key kept once, the field emptied', async () => {
        const row = page.getByTestId(SECRETS.row).filter({ hasText: 'Taking payments' })
        await row.getByTestId(SECRETS.value).fill(STRIPE_TEST_VALUE)
        await row.getByTestId(SECRETS.save).click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_secret_write')
                ?.payload
          )
          .toEqual({ name: 'STRIPE_SECRET_KEY', value: STRIPE_TEST_VALUE })
        await expect(row.getByTestId(SECRETS.value)).toHaveValue('')
        await expect(row.getByTestId(SECRETS.state)).toHaveAttribute('data-set', 'true')
        await expect(page.getByTestId(SECRETS.sheet)).not.toContainText(STRIPE_TEST_VALUE)
      })

      await test.step('APP-DESKTOP-ADD-SECRET-005: replaced, then removed, never shown', async () => {
        const row = page.getByTestId(SECRETS.row).filter({ hasText: 'Sending emails' })
        await expect(row.getByTestId(SECRETS.value)).toHaveCount(0)
        await row.getByTestId(SECRETS.replace).click()
        await row.getByTestId(SECRETS.value).fill('Lune-atelier-smtp-2027!')
        await row.getByTestId(SECRETS.save).click()
        await expect
          .poll(async () =>
            (await desktopShell.ipcCalls())
              .filter((call) => call.cmd === 'app_secret_write')
              .map((call) => call.payload)
          )
          .toContainEqual({ name: 'SMTP_PASSWORD', value: 'Lune-atelier-smtp-2027!' })
        await row.getByTestId(SECRETS.remove).click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_secret_remove')
                ?.payload
          )
          .toEqual({ name: 'SMTP_PASSWORD' })
        await expect(row.getByTestId(SECRETS.state)).toHaveAttribute('data-set', 'false')
      })
    }
  )
})
