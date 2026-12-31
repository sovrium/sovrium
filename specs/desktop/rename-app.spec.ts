/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomBytes } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { expect } from '@/specs/fixtures'
import { test } from '@/specs/fixtures/desktop-shell'
import {
  ATELIER_LOGO,
  ATELIER_READY,
  PANEL_TEST_IDS as ID,
  SCREEN_TEST_IDS as SCREEN,
  STUDIO_WINDOW,
  emitBuilderFrame,
} from '@/specs/helpers/builder-panel'
import {
  STUDIO_DISPLAY_NAME,
  STUDIO_NAME,
  helloAndReady,
  isType,
  makeStudio,
  startBuilder,
  studioConfigText,
  type Frame,
} from '@/specs/helpers/builder-process'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for renaming the app by hand
 *
 * Source: docs/user-stories/as-business-owner/desktop/rename-app.md
 * US: US-DESKTOP-RENAME-APP
 * Contract: src/domain/models/api/config/builder-channel.ts (`rename`, `renamed`)
 *
 * Two halves. The panel's (-001 to -005): the window's front end in the desktop
 * shell harness with its IPC mocked, the builder's answers emitted as the
 * native side hands them over. The builder's (-006 to -008): each spec plays the
 * native side, spawns the builder for a small design studio, sends `hello`, then
 * the `rename` frame the panel's Save turns into, and reads the answer and the
 * app's own configuration; no AI is chosen, a rename by hand needs none. The
 * window title and the list of apps (-009) are the native side's (`cargo test`).
 */

test.use({ serverMode: 'inprocess' })

const RENAME = '5d6e7f80-1a2b-4c3d-8e4f-5a6b7c8d9e0f'
const READ = '6e7f8091-2b3c-4d4e-9f50-6b7c8d9e0f1a'
const NEW_NAME = 'Atelier Lune & Fils'

/** The `ready` that announces the app under `name`: a restart may still be sending the one before. */
const readyNamed =
  (name: string) =>
  (frame: Frame): boolean =>
    isType('ready')(frame) && (frame.app as Frame).name === name

type IpcCalls = () => Promise<ReadonlyArray<{ readonly cmd: string; readonly payload: unknown }>>

/** The studio's window with Settings open on the rename form, through the Name row. */
async function openRenameFromSettings(
  page: Page,
  open: (target: 'shell', ipc: typeof STUDIO_WINDOW) => Promise<void>
): Promise<void> {
  await open('shell', STUDIO_WINDOW)
  await emitBuilderFrame(page, ATELIER_READY)
  await page.getByTestId(SCREEN.openSettings).click()
  await page.getByTestId(SCREEN.name).getByRole('button').click()
  await expect(page.getByTestId(SCREEN.renameInput)).toBeVisible()
}

/** Every rename the panel asked of the native side, in order. */
async function renamesSent(
  calls: IpcCalls
): Promise<ReadonlyArray<{ readonly id?: string; readonly name?: string }>> {
  return (await calls())
    .filter((call) => call.cmd === 'builder_rename')
    .map((call) => call.payload as { readonly id?: string; readonly name?: string })
}

/** Type a new name and send it; returns the id the answer must carry. */
async function sendRename(page: Page, calls: IpcCalls, typed: string): Promise<string> {
  await page.getByTestId(SCREEN.renameInput).fill(typed)
  await page.getByTestId(SCREEN.renameSave).click()
  await expect.poll(async () => (await renamesSent(calls)).length).toBe(1)
  return String((await renamesSent(calls))[0]?.id)
}

/** The refusal is the box's description, and the box is marked invalid while it shows. */
async function expectRefusalTiedToBox(page: Page, sentence: string): Promise<void> {
  const box = page.getByTestId(SCREEN.renameInput)
  await expect(box).toHaveAttribute('aria-invalid', 'true')
  const describedBy = await box.getAttribute('aria-describedby')
  expect(describedBy, 'the box names no description').toMatch(/\S/)
  await expect(page.locator(`[id="${describedBy}"]`)).toHaveText(sentence)
  await expect(page.locator(`[id="${describedBy}"]`)).toHaveAttribute(
    'data-testid',
    SCREEN.renameError
  )
}

/** 115 characters: over the display name's 100. */
const LONG_NAME =
  'Atelier Lune, studio de design graphique et de communication visuelle pour les artisans de Bretagne et de Normandie'

/** The two names the studio's configuration declares. */
async function namesOf(
  text: Promise<string>
): Promise<{ readonly name: unknown; readonly displayName: unknown }> {
  const parsed = Bun.YAML.parse(await text) as Readonly<Record<string, unknown>>
  return { name: parsed['name'], displayName: parsed['displayName'] }
}

const answersRename =
  (id: string) =>
  (frame: Frame): boolean =>
    frame.type === 'renamed' && frame.id === id

test.describe('US-DESKTOP-RENAME-APP: rename the app by hand', () => {
  test(
    "APP-DESKTOP-RENAME-APP-001: should open the rename form on the current name from the menu on the app's name, and send the new name trimmed",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window
      await desktopShell.open('shell', STUDIO_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)

      // WHEN: the person chooses "Rename this app…" in the menu on the app's name
      await page.getByTestId(ID.appName).click()
      await page.getByTestId(SCREEN.appsMenuRename).click()

      // THEN: Settings opens on the form, its one box holding the current name
      await expect(page.getByTestId(SCREEN.settings)).toBeVisible()
      const box = page.getByTestId(SCREEN.renameInput)
      await expect(box).toHaveValue('Atelier Lune')

      // WHEN: the person types the new name with stray spaces and chooses Save
      await box.fill('  Atelier Lune & Fils  ')
      await page.getByTestId(SCREEN.renameSave).click()

      // THEN: the native side is asked once to rename, trimmed, with an id for the answer
      await expect.poll(async () => (await renamesSent(desktopShell.ipcCalls)).length).toBe(1)
      const [sent] = await renamesSent(desktopShell.ipcCalls)
      expect(sent?.name).toBe('Atelier Lune & Fils')
      expect(String(sent?.id)).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
      )
      // AND: no message went to the AI for it
      expect((await desktopShell.ipcCalls()).some((call) => call.cmd === 'builder_send')).toBe(
        false
      )
    }
  )

  test(
    'APP-DESKTOP-RENAME-APP-002: should send the new name trimmed when the person presses Enter in the form opened from the Name row',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: Settings open on the rename form, through the Name row's Rename
      await openRenameFromSettings(page, desktopShell.open)
      await expect(page.getByTestId(SCREEN.renameInput)).toHaveValue('Atelier Lune')

      // WHEN: the person types a new name and presses Enter
      await page.getByTestId(SCREEN.renameInput).fill('Atelier Lune et Fils ')
      await page.getByTestId(SCREEN.renameInput).press('Enter')

      // THEN: the same rename is asked, trimmed
      await expect.poll(async () => (await renamesSent(desktopShell.ipcCalls)).length).toBe(1)
      expect((await renamesSent(desktopShell.ipcCalls))[0]?.name).toBe('Atelier Lune et Fils')
    }
  )

  test(
    'APP-DESKTOP-RENAME-APP-003: should keep Save unavailable for an empty, blank or unchanged box, and send nothing on Escape or Cancel',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: Settings open on the rename form
      await openRenameFromSettings(page, desktopShell.open)
      const box = page.getByTestId(SCREEN.renameInput)
      const save = page.getByTestId(SCREEN.renameSave)

      // WHEN: the box is emptied, holds only spaces, or holds the current name
      // THEN: Save cannot be chosen
      await box.fill('')
      await expect(save).toBeDisabled()
      await box.fill('    ')
      await expect(save).toBeDisabled()
      await box.fill('Atelier Lune')
      await expect(save).toBeDisabled()
      // AND: a real new name makes it available (the control works)
      await box.fill('Atelier Lune & Fils')
      await expect(save).toBeEnabled()

      // WHEN: the person presses Escape
      await box.press('Escape')

      // THEN: the form closes, and the Name row still shows the old name
      await expect(box).toHaveCount(0)
      await expect(page.getByTestId(SCREEN.name)).toContainText('Atelier Lune')
      await expect(page.getByTestId(SCREEN.name)).not.toContainText('Fils')

      // WHEN: the person opens the form again, types, and chooses Cancel
      await page.getByTestId(SCREEN.name).getByRole('button').click()
      await page.getByTestId(SCREEN.renameInput).fill('Boulangerie Lune')
      await page.getByTestId(SCREEN.renameCancel).click()

      // THEN: the form closes, and nothing was ever sent
      await expect(page.getByTestId(SCREEN.renameInput)).toHaveCount(0)
      expect(await renamesSent(desktopShell.ipcCalls)).toEqual([])
    }
  )

  test(
    'APP-DESKTOP-RENAME-APP-004: should show the refusal in one sentence under the box, keep what was typed, and hold Save only while saving',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: Settings open on the rename form, and a name over 100 characters sent
      await openRenameFromSettings(page, desktopShell.open)
      const id = await sendRename(page, desktopShell.ipcCalls, LONG_NAME)

      // THEN: while it is being saved, Save cannot be chosen again
      await expect(page.getByTestId(SCREEN.renameSave)).toBeDisabled()
      // AND: before any refusal, the box is not marked invalid
      await expect(page.getByTestId(SCREEN.renameInput)).not.toHaveAttribute('aria-invalid', 'true')

      // WHEN: Sovrium refuses the name
      await emitBuilderFrame(page, {
        v: 1,
        type: 'renamed',
        id,
        ok: false,
        code: 'invalid-name',
        text: 'A name can be at most 100 characters long.',
      })

      // THEN: the sentence shows under the box, which still holds what was typed
      await expect(page.getByTestId(SCREEN.renameError)).toHaveText(
        'A name can be at most 100 characters long.'
      )
      await expect(page.getByTestId(SCREEN.renameInput)).toHaveValue(LONG_NAME)
      await expect(page.getByTestId(SCREEN.renameSave)).toBeEnabled()
      // AND: the box is marked invalid, and its description is the refusal itself
      await expectRefusalTiedToBox(page, 'A name can be at most 100 characters long.')
    }
  )

  test(
    'APP-DESKTOP-RENAME-APP-005: should close the form and show the new name in Settings and at the top of the panel once it is written',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: Settings open on the rename form, and a new name sent
      await openRenameFromSettings(page, desktopShell.open)
      const id = await sendRename(page, desktopShell.ipcCalls, NEW_NAME)

      // WHEN: Sovrium has written it and announces the new name
      await emitBuilderFrame(page, { v: 1, type: 'renamed', id, ok: true })
      await emitBuilderFrame(page, {
        ...ATELIER_READY,
        app: { name: NEW_NAME, logo: ATELIER_LOGO },
      })

      // THEN: the form closes, and the new name shows on the Name row and the part's title
      await expect(page.getByTestId(SCREEN.renameInput)).toHaveCount(0)
      await expect(page.getByTestId(SCREEN.renameError)).toHaveCount(0)
      await expect(page.getByTestId(SCREEN.name)).toContainText(NEW_NAME)
      await expect(page.getByTestId(SCREEN.settingsAppPart)).toContainText(NEW_NAME)

      // WHEN: the person leaves Settings by its back button, the first of the screen
      await page.getByTestId(SCREEN.settings).getByRole('button').first().click()

      // THEN: the top of the panel shows the new name, and nothing restarted
      await expect(page.getByTestId(ID.appName)).toHaveText(NEW_NAME)
      const sent = (await desktopShell.ipcCalls()).map((call) => call.cmd)
      expect(sent.filter((cmd) => cmd === 'builder_rename')).toHaveLength(1)
      expect(sent).not.toContain('apps_open')
    }
  )

  test(
    'APP-DESKTOP-RENAME-APP-006: should write a new name sent with no AI chosen as the display name, keep the identifier, answer renamed and send ready with the new name',
    { tag: ['@spec', '@domain:desktop'] },
    async () => {
      // GIVEN: the studio's builder, ready, with no AI chosen
      const studio = await makeStudio()
      const builder = startBuilder(studio)
      try {
        const ready = await helloAndReady(builder, studio)
        expect((ready.app as Frame).name).toBe(STUDIO_DISPLAY_NAME)

        // WHEN: the window sends the name the person typed
        const before = builder.frames().length
        builder.send({ type: 'rename', id: RENAME, name: NEW_NAME })

        // THEN: the builder answers that it is written
        const answer = await builder.waitFor('the rename answer', answersRename(RENAME), {
          from: before,
        })
        expect(answer.ok).toBe(true)
        // AND: it announces the new name to the window
        await builder.waitFor('ready with the new name', readyNamed(NEW_NAME), { from: before })
        // AND: the configuration holds the new display name, and the identifier is unchanged
        expect(await namesOf(studioConfigText(studio))).toEqual({
          name: STUDIO_NAME,
          displayName: NEW_NAME,
        })
        expect(await studioConfigText(studio)).toContain('labelPlural: Clients')
      } finally {
        await builder.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-DESKTOP-RENAME-APP-007: should refuse a name sent blank, on two lines or over 100 characters with one sentence, and leave the configuration unchanged',
    { tag: ['@spec', '@domain:desktop'] },
    async () => {
      // GIVEN: the studio's builder, ready
      const studio = await makeStudio()
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        const config = await studioConfigText(studio)
        const refused: ReadonlyArray<readonly [string, string]> = [
          ['a1b2c3d4-0000-4000-8000-000000000001', '   '],
          ['a1b2c3d4-0000-4000-8000-000000000002', 'Atelier Lune\nDesign graphique'],
          ['a1b2c3d4-0000-4000-8000-000000000003', LONG_NAME],
        ]
        for (const [id, name] of refused) {
          // WHEN: the window sends a name the app cannot take
          const before = builder.frames().length
          builder.send({ type: 'rename', id, name })

          // THEN: the answer is a refusal, with a code and one plain sentence
          const answer = await builder.waitFor(
            `the refusal of ${JSON.stringify(name)}`,
            answersRename(id),
            {
              from: before,
            }
          )
          expect(answer.ok).toBe(false)
          expect(answer.code).toBe('invalid-name')
          expect(String(answer.text)).toMatch(/^[^<>\n]{10,500}$/)
          // AND: no new name is announced
          expect(builder.frames().slice(before).filter(isType('ready'))).toEqual([])
        }

        // AND: the configuration is byte for byte what it was
        expect(await studioConfigText(studio)).toBe(config)
      } finally {
        await builder.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-DESKTOP-RENAME-APP-008: should list the rename in History with a checkpoint before it, and restore the old name when the person goes back',
    { tag: ['@spec', '@domain:desktop'] },
    async () => {
      // GIVEN: the studio renamed by hand
      const studio = await makeStudio()
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        builder.send({ type: 'rename', id: RENAME, name: NEW_NAME })
        const answer = await builder.waitFor('the rename answer', answersRename(RENAME))
        expect(answer.ok).toBe(true)

        // WHEN: the person opens History
        builder.send({ type: 'read', id: READ, what: 'history' })
        const history = await builder.waitFor('the history', isType('history'))

        // THEN: the rename is an entry naming the new name, with a checkpoint to go back to
        const entries = history.entries as ReadonlyArray<Frame>
        expect(
          entries.some((entry) => entry.kind === 'change' && String(entry.text).includes(NEW_NAME))
        ).toBe(true)
        const checkpoint = entries.find((entry) => entry.canGoBack === true)
        expect(checkpoint, 'no checkpoint before the rename').toBeDefined()

        // WHEN: the person goes back to before it, and says yes
        const before = builder.frames().length
        builder.send({ type: 'restore', checkpointId: checkpoint?.id })
        const card = await builder.waitFor('a card for going back', isType('confirm'), {
          from: before,
        })
        builder.send({
          type: 'consent',
          planId: card.planId,
          planHash: card.planHash,
          token: randomBytes(32).toString('hex'),
        })

        // THEN: the old name is back in the configuration, and announced to the window
        await expect
          .poll(async () => (await namesOf(studioConfigText(studio))).displayName, {
            timeout: 15_000,
          })
          .toBe(STUDIO_DISPLAY_NAME)
        // (the `ready` of the rename itself may still arrive after `before`, with the new name)
        await builder.waitFor('ready with the old name', readyNamed(STUDIO_DISPLAY_NAME), {
          from: before,
        })
      } finally {
        await builder.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-DESKTOP-RENAME-APP-010: should open Settings on its rows, with no rename form, after the person left it by its back button without saving',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: Settings open on the rename form, a new name typed but not saved
      await openRenameFromSettings(page, desktopShell.open)
      await page.getByTestId(SCREEN.renameInput).fill('Boulangerie Lune')

      // WHEN: the person leaves Settings by its back button, the first of the screen
      await page.getByTestId(SCREEN.settings).getByRole('button').first().click()
      await expect(page.getByTestId(SCREEN.settings)).toHaveCount(0)

      // AND: opens Settings again
      await page.getByTestId(SCREEN.openSettings).click()

      // THEN: Settings shows its rows, the Name row with the old name, and no rename form
      await expect(page.getByTestId(SCREEN.settings)).toBeVisible()
      await expect(page.getByTestId(SCREEN.name)).toBeVisible()
      await expect(page.getByTestId(SCREEN.name)).toContainText('Atelier Lune')
      await expect(page.getByTestId(SCREEN.renameInput)).toHaveCount(0)
      // AND: nothing was sent
      expect(await renamesSent(desktopShell.ipcCalls)).toEqual([])
    }
  )

  test(
    'APP-DESKTOP-RENAME-APP-REGRESSION: the app is renamed by hand from the panel to the configuration, and gone back on',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step('APP-DESKTOP-RENAME-APP-001: the menu opens the form on the current name', async () => {
        await desktopShell.open('shell', STUDIO_WINDOW)
        await emitBuilderFrame(page, ATELIER_READY)
        await page.getByTestId(ID.appName).click()
        await page.getByTestId(SCREEN.appsMenuRename).click()
        await expect(page.getByTestId(SCREEN.renameInput)).toHaveValue('Atelier Lune')
      })

      await test.step('APP-DESKTOP-RENAME-APP-003: an unchanged name cannot be saved, Escape sends nothing', async () => {
        await expect(page.getByTestId(SCREEN.renameSave)).toBeDisabled()
        await page.getByTestId(SCREEN.renameInput).press('Escape')
        await expect(page.getByTestId(SCREEN.renameInput)).toHaveCount(0)
        expect(await renamesSent(desktopShell.ipcCalls)).toEqual([])
      })

      await test.step('APP-DESKTOP-RENAME-APP-010: Back with the form open, then Settings again, shows its rows', async () => {
        await page.getByTestId(SCREEN.name).getByRole('button').click()
        await expect(page.getByTestId(SCREEN.renameInput)).toBeVisible()
        await page.getByTestId(SCREEN.settings).getByRole('button').first().click()
        await page.getByTestId(SCREEN.openSettings).click()
        await expect(page.getByTestId(SCREEN.name)).toBeVisible()
        await expect(page.getByTestId(SCREEN.renameInput)).toHaveCount(0)
        expect(await renamesSent(desktopShell.ipcCalls)).toEqual([])
      })

      await test.step('APP-DESKTOP-RENAME-APP-002: the Name row opens the same form, Enter sends', async () => {
        await page.getByTestId(SCREEN.name).getByRole('button').click()
        await page.getByTestId(SCREEN.renameInput).fill(`${LONG_NAME} `)
        await page.getByTestId(SCREEN.renameInput).press('Enter')
        await expect.poll(async () => (await renamesSent(desktopShell.ipcCalls)).length).toBe(1)
        expect((await renamesSent(desktopShell.ipcCalls))[0]?.name).toBe(LONG_NAME)
      })

      await test.step('APP-DESKTOP-RENAME-APP-004: a refusal shows its sentence', async () => {
        const id = String((await renamesSent(desktopShell.ipcCalls))[0]?.id)
        await emitBuilderFrame(page, {
          v: 1,
          type: 'renamed',
          id,
          ok: false,
          code: 'invalid-name',
          text: 'A name can be at most 100 characters long.',
        })
        await expect(page.getByTestId(SCREEN.renameError)).toBeVisible()
        await expectRefusalTiedToBox(page, 'A name can be at most 100 characters long.')
      })

      await test.step('APP-DESKTOP-RENAME-APP-005: a written name closes the form and shows', async () => {
        await page.getByTestId(SCREEN.renameInput).fill(NEW_NAME)
        await page.getByTestId(SCREEN.renameSave).click()
        await expect.poll(async () => (await renamesSent(desktopShell.ipcCalls)).length).toBe(2)
        const id = String((await renamesSent(desktopShell.ipcCalls))[1]?.id)
        await emitBuilderFrame(page, { v: 1, type: 'renamed', id, ok: true })
        await emitBuilderFrame(page, {
          ...ATELIER_READY,
          app: { name: NEW_NAME, logo: ATELIER_LOGO },
        })
        await expect(page.getByTestId(SCREEN.renameInput)).toHaveCount(0)
        await expect(page.getByTestId(SCREEN.name)).toContainText(NEW_NAME)
      })

      const studio = await makeStudio()
      const builder = startBuilder(studio)
      try {
        await test.step('APP-DESKTOP-RENAME-APP-006: the builder writes the display name and announces it', async () => {
          await helloAndReady(builder, studio)
          const before = builder.frames().length
          builder.send({ type: 'rename', id: RENAME, name: NEW_NAME })
          expect((await builder.waitFor('renamed', answersRename(RENAME))).ok).toBe(true)
          await builder.waitFor('ready with the new name', readyNamed(NEW_NAME), { from: before })
          expect((await namesOf(studioConfigText(studio))).name).toBe(STUDIO_NAME)
        })

        await test.step('APP-DESKTOP-RENAME-APP-007: a name on two lines is refused', async () => {
          const config = await studioConfigText(studio)
          const id = 'a1b2c3d4-0000-4000-8000-000000000002'
          builder.send({ type: 'rename', id, name: 'Atelier Lune\nDesign graphique' })
          const answer = await builder.waitFor('the refusal', answersRename(id))
          expect(answer.code).toBe('invalid-name')
          expect(await studioConfigText(studio)).toBe(config)
        })

        await test.step('APP-DESKTOP-RENAME-APP-008: going back restores the old name', async () => {
          builder.send({ type: 'read', id: READ, what: 'history' })
          const history = await builder.waitFor('the history', isType('history'))
          const checkpoint = (history.entries as ReadonlyArray<Frame>).find(
            (entry) => entry.canGoBack === true
          )
          const before = builder.frames().length
          builder.send({ type: 'restore', checkpointId: checkpoint?.id })
          const card = await builder.waitFor('a card for going back', isType('confirm'), {
            from: before,
          })
          builder.send({
            type: 'consent',
            planId: card.planId,
            planHash: card.planHash,
            token: randomBytes(32).toString('hex'),
          })
          await expect
            .poll(async () => (await namesOf(studioConfigText(studio))).displayName, {
              timeout: 15_000,
            })
            .toBe(STUDIO_DISPLAY_NAME)
          await builder.waitFor('ready with the old name', readyNamed(STUDIO_DISPLAY_NAME), {
            from: before,
          })
        })
      } finally {
        await builder.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )
})
