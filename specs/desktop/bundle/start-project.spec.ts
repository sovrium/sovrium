/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DOM, WINDOW, byTestId, expect, reachChat, test } from '@/specs/fixtures/desktop-bundle'
import { startFakeLlmServer } from '@/specs/fixtures/fake-llm-server'
import {
  FILL_AND_SEND,
  FIRST_ACCOUNT_PATH,
  OWNER,
  paneOnFirstAccountPage,
  paneSignedInAs,
} from '@/specs/helpers/desktop-owner-account'
import { startApp } from '@/specs/helpers/desktop-start-apps'
import type { DesktopApp } from '@/specs/fixtures/desktop-bundle'

/**
 * Starting an app, in the real app
 *
 * Source: docs/user-stories/as-business-owner/desktop/start-project.md
 * US: US-DESKTOP-START-PROJECT-001, -002, -004, -005
 *
 * `@desktop-bundle` tier: the BUILT app, its real windows, engine and builder;
 * the AI is the fake local model. A test still `test.fixme` names what it
 * waits on. Launch options of the harness: `pickFile` (the scripted file picker
 * answers with a placed export file), `openLink` (a `sovrium://` link delivered
 * at launch), `answerLink` (the native confirmation answered yes or no) and
 * `openBundle` (a package made by `sovrium bundle` from a placed app that holds
 * samples, served where the test build fetches it, and delivered as a
 * `sovrium://new?bundle=` link). An app made from that link opens with none of
 * them (DEC-2182).
 *
 * Links name catalogue slugs (DEC-1957 point 6): the ready-made Hiring app is
 * `hiring`.
 */

/**
 * The placed export file the scripted file picker answers with: Cabinet Roux's client sheet,
 * downloaded from Google Sheets as CSV (DEC-1957 point 5: the import reads a Google Sheets
 * download as the spreadsheet file it is; Airtable is read only by connecting):
 * `specs/fixtures/desktop-exports/google-sheets-cabinet-roux.csv`.
 */
const SHEETS_EXPORT = 'google-sheets-cabinet-roux.csv'

/** A client the sheet holds, and so the app made from it. */
const A_CLIENT = 'Boulangerie Morel'

/** A client among the samples Atelier Lune's package holds, in its `seed/` folder. */
const A_SAMPLE_CLIENT = 'Maison Perrin'

/** The link to the ready-made Hiring app. */
const HIRING_LINK = 'sovrium://new?template=hiring'

/** Click the first element with this test id whose text holds `text`. */
const clickWithText = (testId: string, text: string): string =>
  `const el = [...document.querySelectorAll('[data-testid="${testId}"]')]` +
  `.find((item) => item.innerText.includes(${JSON.stringify(text)}));` +
  ` if (!el) return false; el.click(); return true`

/** The local model chosen, its proposal accepted. */
async function keepTheLocalModel(app: DesktopApp): Promise<void> {
  await app.waitFor(WINDOW.main, DOM.click(byTestId('ai-choice-local')), 120_000)
  await app.waitFor(WINDOW.main, DOM.click(`${byTestId('model-proposal')} button`))
}

/** The pane's page text, once it serves the app. */
const paneText = (app: DesktopApp): Promise<string> =>
  app.waitFor<string>(
    WINDOW.paneOf(WINDOW.main),
    `return location.protocol === 'http:' && document.readyState === 'complete' ? document.body.innerText : null`,
    5 * 60_000
  )

/**
 * The owner makes their account on the engine's first-account page, as the person does. Answers
 * the page text the pane then shows, read with the account in one check, so a page still loading
 * reads as "not yet". A ready-made app may land elsewhere than `/`, so only leaving the
 * first-account page is waited for.
 */
async function makeOwnerAccountThenRead(app: DesktopApp): Promise<string> {
  const pane = WINDOW.paneOf(WINDOW.main)
  await paneOnFirstAccountPage(app)
  await app.waitFor(pane, FILL_AND_SEND)
  return app.waitFor<string>(
    pane,
    `if (location.protocol !== 'http:' || document.readyState !== 'complete') return null;` +
      ` if (location.pathname === ${JSON.stringify(FIRST_ACCOUNT_PATH)}) return null;` +
      ` const r = await fetch('/api/auth/get-session', { credentials: 'same-origin' });` +
      ` const body = r.ok ? await r.json() : null;` +
      ` return body && body.user && body.user.email === ${JSON.stringify(OWNER.email)}` +
      ` ? document.body.innerText : null`,
    120_000
  )
}

/**
 * The app's own page on the right says it runs in the zone of this computer. The engine's
 * first-account page names no zone, so this is read once the owner has made their account. On a
 * computer set to UTC it proves nothing: an app given no zone runs in UTC too.
 */
async function expectComputerZone(app: DesktopApp): Promise<void> {
  const [appZone, computerZone] = await app.eval<readonly [string | null, string]>(
    WINDOW.paneOf(WINDOW.main),
    `return [document.documentElement.dataset.timezone ?? null,` +
      ` Intl.DateTimeFormat().resolvedOptions().timeZone]`
  )
  expect(computerZone).not.toBe('')
  expect(appZone).toBe(computerZone)
}

/** How many records each of `tables` holds, as the owner signed in on the right reads them. */
const recordsHeld = (app: DesktopApp, tables: readonly string[]): Promise<readonly number[]> =>
  app.eval<readonly number[]>(
    WINDOW.paneOf(WINDOW.main),
    `const totals = [];` +
      ` for (const table of ${JSON.stringify(tables)}) {` +
      ` const r = await fetch('/api/tables/' + table + '/records?limit=1', { credentials: 'same-origin' });` +
      ` totals.push(r.ok ? (await r.json()).pagination.total : -r.status); }` +
      ` return totals`
  )

/**
 * Every file in the folder of the one app made, by its path in that folder, outside the engine's
 * own `.sovrium` data.
 */
function filesOfTheApp(app: DesktopApp): ReadonlyMap<string, string> {
  const made = join(app.home, 'Documents', 'Sovrium')
  const [folder] = readdirSync(made)
  expect(folder).toBeDefined()
  const root = join(made, folder ?? '')
  return new Map(
    readdirSync(root, { recursive: true })
      .map(String)
      .filter((file) => !file.includes('.sovrium') && statSync(join(root, file)).isFile())
      .map((file) => [file, readFileSync(join(root, file), 'utf-8')] as const)
  )
}

/** Everything the window keeps between two launches, as text. */
const keptByTheWindow = (app: DesktopApp): Promise<string> =>
  app.eval<string>(
    WINDOW.main,
    `return JSON.stringify([{ ...localStorage }, { ...sessionStorage }])`
  )

/** The apps listed in "Your apps", by name. */
async function yourApps(app: DesktopApp): Promise<readonly string[]> {
  await app.waitFor(WINDOW.main, DOM.click(byTestId('panel-app-name')))
  return app.waitFor<readonly string[]>(
    WINDOW.main,
    `const items = [...document.querySelectorAll('[data-testid="apps-menu-app"]')];` +
      ` return items.length ? items.map((el) => el.innerText.trim()) : null`
  )
}

test.describe('US-DESKTOP-START-PROJECT-001: start from a tool I use, in the real app', () => {
  // The spreadsheet lands in the expenses app, whose own pages show none of its records: the line in
  // the chat is what leads to them (DEC-2164 A3).
  test(
    "APP-DESKTOP-START-PROJECT-011: should lead to the real records of an export file in one press once the owner's account is made, none marked as samples",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopBundle }) => {
      const llm = await startFakeLlmServer({ script: [], ollama: { installed: [] } })
      try {
        // GIVEN: the real app, whose file picker answers with Cabinet Roux's Google Sheets download
        const launch = { ollamaUrl: llm.ollamaUrl, pickFile: SHEETS_EXPORT }
        const app = await desktopBundle.launch(launch)
        await app.waitFor(WINDOW.main, DOM.has(byTestId('welcome')), 120_000)
        const titleBefore = await app.eval<string>(WINDOW.main, 'return document.title')

        // WHEN: the person starts from Google Sheets with the file they downloaded
        await app.waitFor(WINDOW.main, DOM.click('[data-testid="welcome-door"][data-door="tool"]'))
        await app.waitFor(WINDOW.main, clickWithText('start-tool', 'Google Sheets'))
        await app.waitFor(WINDOW.main, DOM.click(byTestId('start-tool-export-file')))
        await app.waitFor(WINDOW.main, DOM.click(byTestId('start-tool-start')))
        await keepTheLocalModel(app)

        // THEN: the report says what came across, in numbers
        const report = await app.waitFor<string>(
          WINDOW.main,
          DOM.text(byTestId('start-report')),
          5 * 60_000
        )
        expect(report).toMatch(/\d/)

        // AND: once the app is ready (the window takes its name), the report is still there, the
        // conversation has not taken its place and the app on the right covers none of it
        await app.waitFor(
          WINDOW.main,
          `return document.title !== ${JSON.stringify(titleBefore)}`,
          5 * 60_000
        )
        expect(await app.eval<string>(WINDOW.main, DOM.text(byTestId('start-report')))).toBe(report)
        expect(await app.eval<boolean>(WINDOW.main, DOM.has(byTestId('panel')))).toBe(false)
        const { window: inner, pane } = await app.geometry(WINDOW.main)
        const shownOfTheApp =
          pane === null ? 0 : Math.max(0, Math.min(pane.width, inner.width - pane.x))
        expect(shownOfTheApp).toBe(0)

        // WHEN: the person has read it and opens their app
        await app.waitFor(WINDOW.main, DOM.click(byTestId('start-open-app')))
        await app.waitFor(WINDOW.main, DOM.has(byTestId('panel')), 120_000)

        // WHEN: the owner makes their account in the app on the right, as every new app asks first
        const home = await makeOwnerAccountThenRead(app)
        // CONTROL: the app opens on its own home, so the records shown next come from the press
        expect(home).not.toContain(A_CLIENT)

        // THEN: the chat offers to show the records brought in
        await app.waitFor(WINDOW.main, DOM.has(byTestId('start-next-records')), 120_000)

        // WHEN: the person asks to see them
        await app.waitFor(WINDOW.main, DOM.click(byTestId('start-next-records')))

        // THEN: the app shows the person's records, none marked as a sample
        const shown = await app.waitFor<string>(
          WINDOW.paneOf(WINDOW.main),
          `const text = document.body.innerText;` +
            ` return document.readyState === 'complete' && text.includes(${JSON.stringify(A_CLIENT)})` +
            ` ? text : null`,
          120_000
        )
        expect(shown).not.toMatch(/sample/i)
      } finally {
        await llm.close()
      }
    }
  )
})

test.describe('US-DESKTOP-START-PROJECT-002: start from a ready-made app, in the real app', () => {
  // An app of the catalogue opens with no record, and the chat says so (DEC-2164).
  test(
    "APP-DESKTOP-START-PROJECT-012: should run the contacts and deals app in the same window, end on making the owner's account, then show it empty and open its import page in one press",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopBundle }) => {
      const llm = await startFakeLlmServer({ script: [], ollama: { installed: [] } })
      try {
        // GIVEN: the real app on a first launch
        const app = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl })
        await app.waitFor(WINDOW.main, DOM.has(byTestId('welcome')), 120_000)

        // WHEN: the person makes the app for their contacts and deals
        await app.waitFor(
          WINDOW.main,
          DOM.click('[data-testid="welcome-door"][data-door="template"]')
        )
        await app.waitFor(WINDOW.main, clickWithText('start-ready-app', startApp('crm').name))
        await keepTheLocalModel(app)

        // THEN: it runs on the right, in the one window
        await paneOnFirstAccountPage(app)
        const windows = await app.windows()
        expect(windows.filter((w) => w.visible).map((w) => w.label)).toEqual([WINDOW.main])
        // AND: the window ends on making the owner's account, the chat saying why, nobody signed in
        await app.waitFor(WINDOW.main, DOM.has(byTestId('start-account-why')), 120_000)
        expect(await paneSignedInAs(app)).toBeNull()
        expect(await app.eval<boolean>(WINDOW.main, DOM.has(byTestId('start-next')))).toBe(false)

        // WHEN: the owner makes their account
        await makeOwnerAccountThenRead(app)

        // THEN: the app's own pages run in the computer's time zone (APP-DESKTOP-USE-MODE-017)
        await expectComputerZone(app)
        // AND: the app holds no record the person did not put there
        expect(await recordsHeld(app, ['companies', 'contacts', 'deals'])).toEqual([0, 0, 0])
        // AND: the chat says so
        await app.waitFor(WINDOW.main, DOM.has(byTestId('start-next')), 120_000)

        // WHEN: the owner chooses to bring their data in
        await app.waitFor(WINDOW.main, DOM.click(byTestId('start-next-bring')))

        // THEN: the app shows its own import page, and the line is gone
        const importPage = await app.waitFor<string>(
          WINDOW.paneOf(WINDOW.main),
          `return location.pathname === '/bring-in' && document.readyState === 'complete'` +
            ` ? document.body.innerText : null`,
          120_000
        )
        expect(importPage).toContain('Bring in a file')
        expect(await app.eval<boolean>(WINDOW.main, DOM.has(byTestId('start-next')))).toBe(false)
      } finally {
        await llm.close()
      }
    }
  )
})

test.describe("US-DESKTOP-START-PROJECT-004: a new app in the window's language, in the real app", () => {
  test(
    'APP-DESKTOP-START-PROJECT-017: should show a new app in French on the right when French was chosen on the Welcome screen',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopBundle }) => {
      const llm = await startFakeLlmServer({ script: [], ollama: { installed: [] } })
      try {
        // GIVEN: the real app on a first launch, French chosen on the Welcome screen
        const app = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl })
        await app.waitFor(WINDOW.main, DOM.has(byTestId('welcome')), 120_000)
        await app.waitFor(
          WINDOW.main,
          `const el = document.querySelector('[data-testid="welcome-language"]'); if (!el) return false;` +
            ` const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;` +
            ` set.call(el, 'fr'); el.dispatchEvent(new Event('change', { bubbles: true })); return true`
        )
        expect(await app.eval<string>(WINDOW.main, 'return document.documentElement.lang')).toMatch(
          /^fr/
        )

        // WHEN: a new app is made from a description
        await reachChat(app)

        // THEN: the app on the right reads in French
        const lang = await app.waitFor<string>(
          WINDOW.paneOf(WINDOW.main),
          `return document.readyState === 'complete' ? document.documentElement.lang : null`
        )
        expect(lang).toMatch(/^fr/)
        expect(await paneText(app)).not.toContain('A Sovrium application')
      } finally {
        await llm.close()
      }
    }
  )
})

test.describe('US-DESKTOP-START-PROJECT-005: start from a link, in the real app', () => {
  test(
    'APP-DESKTOP-START-PROJECT-015: should make the ready-made app of a link, after the person says yes, in Documents, open it and list it in Your apps',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopBundle }) => {
      const llm = await startFakeLlmServer({ script: [], ollama: { installed: [] } })
      try {
        // GIVEN: the real app opened by a link to the ready-made "Hiring" app
        const launch = {
          ollamaUrl: llm.ollamaUrl,
          openLink: HIRING_LINK,
          answerLink: 'yes',
        }
        const app = await desktopBundle.launch(launch)

        // WHEN: the person says yes to the link, then keeps the local model
        await keepTheLocalModel(app)

        // THEN: the app is made in Documents and opens in the window
        await paneText(app)
        expect(readdirSync(join(app.home, 'Documents', 'Sovrium'))).toHaveLength(1)
        // AND: it is one entry of "Your apps"
        expect(await yourApps(app)).toHaveLength(1)
      } finally {
        await llm.close()
      }
    }
  )

  test(
    'APP-DESKTOP-START-PROJECT-016: should make nothing when the person answers no to a link',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopBundle }) => {
      const llm = await startFakeLlmServer({ script: [], ollama: { installed: [] } })
      try {
        // GIVEN: the real app opened by a link to the ready-made "Hiring" app
        const launch = {
          ollamaUrl: llm.ollamaUrl,
          openLink: HIRING_LINK,
          answerLink: 'no',
        }
        const app = await desktopBundle.launch(launch)

        // WHEN: the person answers no
        // THEN: Welcome shows (the positive control), with no new folder and no app open
        await app.waitFor(WINDOW.main, DOM.has(byTestId('welcome')), 120_000)
        const made = join(app.home, 'Documents', 'Sovrium')
        expect(existsSync(made) ? readdirSync(made) : []).toEqual([])
        expect(await app.eval<boolean>(WINDOW.main, DOM.has(byTestId('panel-app-name')))).toBe(
          false
        )
      } finally {
        await llm.close()
      }
    }
  )
})

test.describe('US-DESKTOP-START-PROJECT-005: a link to a package that holds samples, in the real app', () => {
  // The sender's samples stay a file of the app's folder: nothing loads them (DEC-2182).
  test(
    'APP-DESKTOP-START-PROJECT-019: should open an app made from a package link with none of its samples, once its owner has made their account, and keep no password',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopBundle }) => {
      const llm = await startFakeLlmServer({ script: [], ollama: { installed: [] } })
      try {
        // GIVEN: the real app opened by a link to Atelier Lune's package, whose sender put samples in it
        const launch = { ollamaUrl: llm.ollamaUrl, openBundle: 'atelier-lune-with-samples' }
        const app = await desktopBundle.launch(launch)

        // WHEN: the person says yes on Welcome's one confirmation, then keeps the local model
        await app.waitFor(WINDOW.main, DOM.click(byTestId('start-link-yes')), 120_000)
        await keepTheLocalModel(app)

        // THEN: the window ends on making the owner's account, the chat saying why, nobody signed in
        await paneOnFirstAccountPage(app)
        await app.waitFor(WINDOW.main, DOM.has(byTestId('start-account-why')), 120_000)
        expect(await paneSignedInAs(app)).toBeNull()
        expect(await app.eval<boolean>(WINDOW.main, DOM.has(byTestId('start-next')))).toBe(false)
        // AND: the chat names no password, neither one to use nor one to keep
        expect(await app.eval<string>(WINDOW.main, DOM.text(byTestId('panel')))).not.toMatch(
          /password|mot de passe/i
        )

        // WHEN: the owner makes their account
        await makeOwnerAccountThenRead(app)

        // THEN: the app holds no record
        expect(await recordsHeld(app, ['clients', 'orders'])).toEqual([0, 0])
        // CONTROL: the package did hold samples, which are still a file of the app's folder
        const files = filesOfTheApp(app)
        expect(files.get(join('seed', 'clients.yaml'))).toContain(A_SAMPLE_CLIENT)
        // AND: the chat says so, with no import page to offer
        await app.waitFor(WINDOW.main, DOM.has(byTestId('start-next')), 120_000)
        expect(await app.eval<boolean>(WINDOW.main, DOM.has(byTestId('start-next-bring')))).toBe(
          false
        )

        // AND: no password reached the chat, the app's folder or anything the window keeps
        const chat = await app.eval<string>(WINDOW.main, DOM.text(byTestId('panel')))
        expect(chat).not.toMatch(/password|mot de passe/i)
        const written = [...files.values()].join('\n')
        expect(written).not.toContain('"password"')
        expect(written).not.toContain(OWNER.password)
        const kept = await keptByTheWindow(app)
        expect(kept).not.toContain('"password"')
        expect(kept).not.toContain(OWNER.password)
      } finally {
        await llm.close()
      }
    }
  )
})

test.describe('US-DESKTOP-START-PROJECT: the start doors, in the real app', () => {
  // One step per door, each launching the app once.
  test(
    'APP-DESKTOP-START-PROJECT-BUNDLE-REGRESSION: a spreadsheet, a ready-made app and a link, in the real app',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopBundle }) => {
      const llm = await startFakeLlmServer({ script: [], ollama: { installed: [] } })
      try {
        await test.step('APP-DESKTOP-START-PROJECT-017: a new app in French reads in French', async () => {
          const app = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl })
          await app.waitFor(WINDOW.main, DOM.has(byTestId('welcome')), 120_000)
          await app.waitFor(
            WINDOW.main,
            `const el = document.querySelector('[data-testid="welcome-language"]'); if (!el) return false;` +
              ` const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;` +
              ` set.call(el, 'fr'); el.dispatchEvent(new Event('change', { bubbles: true })); return true`
          )
          await reachChat(app)
          const lang = await app.waitFor<string>(
            WINDOW.paneOf(WINDOW.main),
            `return document.readyState === 'complete' ? document.documentElement.lang : null`
          )
          expect(lang).toMatch(/^fr/)
          expect(await paneText(app)).not.toContain('A Sovrium application')
          await app.quit()
        })

        await test.step('APP-DESKTOP-START-PROJECT-012: the contacts and deals app opens empty, its import one press away', async () => {
          const app = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl })
          await app.waitFor(WINDOW.main, DOM.has(byTestId('welcome')), 120_000)
          await app.waitFor(
            WINDOW.main,
            DOM.click('[data-testid="welcome-door"][data-door="template"]')
          )
          await app.waitFor(WINDOW.main, clickWithText('start-ready-app', startApp('crm').name))
          await keepTheLocalModel(app)
          await paneOnFirstAccountPage(app)
          await app.waitFor(WINDOW.main, DOM.has(byTestId('start-account-why')), 120_000)
          expect(await paneSignedInAs(app)).toBeNull()
          expect(await app.eval<boolean>(WINDOW.main, DOM.has(byTestId('start-next')))).toBe(false)
          await makeOwnerAccountThenRead(app)
          await expectComputerZone(app)
          expect(await recordsHeld(app, ['companies', 'contacts', 'deals'])).toEqual([0, 0, 0])
          await app.waitFor(WINDOW.main, DOM.has(byTestId('start-next')), 120_000)
          await app.waitFor(WINDOW.main, DOM.click(byTestId('start-next-bring')))
          const importPage = await app.waitFor<string>(
            WINDOW.paneOf(WINDOW.main),
            `return location.pathname === '/bring-in' && document.readyState === 'complete'` +
              ` ? document.body.innerText : null`,
            120_000
          )
          expect(importPage).toContain('Bring in a file')
          await app.quit()
        })

        await test.step('APP-DESKTOP-START-PROJECT-011: a spreadsheet comes across, its records one press away', async () => {
          const launch = { ollamaUrl: llm.ollamaUrl, pickFile: SHEETS_EXPORT }
          const app = await desktopBundle.launch(launch)
          await app.waitFor(WINDOW.main, DOM.has(byTestId('welcome')), 120_000)
          const titleBefore = await app.eval<string>(WINDOW.main, 'return document.title')
          await app.waitFor(
            WINDOW.main,
            DOM.click('[data-testid="welcome-door"][data-door="tool"]')
          )
          await app.waitFor(WINDOW.main, clickWithText('start-tool', 'Google Sheets'))
          await app.waitFor(WINDOW.main, DOM.click(byTestId('start-tool-export-file')))
          await app.waitFor(WINDOW.main, DOM.click(byTestId('start-tool-start')))
          await keepTheLocalModel(app)
          const report = await app.waitFor<string>(
            WINDOW.main,
            DOM.text(byTestId('start-report')),
            5 * 60_000
          )
          expect(report).toMatch(/\d/)
          await app.waitFor(
            WINDOW.main,
            `return document.title !== ${JSON.stringify(titleBefore)}`,
            5 * 60_000
          )
          expect(await app.eval<string>(WINDOW.main, DOM.text(byTestId('start-report')))).toBe(
            report
          )
          expect(await app.eval<boolean>(WINDOW.main, DOM.has(byTestId('panel')))).toBe(false)
          const { window: inner, pane } = await app.geometry(WINDOW.main)
          expect(pane === null ? 0 : Math.max(0, Math.min(pane.width, inner.width - pane.x))).toBe(
            0
          )
          await app.waitFor(WINDOW.main, DOM.click(byTestId('start-open-app')))
          await app.waitFor(WINDOW.main, DOM.has(byTestId('panel')), 120_000)
          expect(await makeOwnerAccountThenRead(app)).not.toContain(A_CLIENT)
          await app.waitFor(WINDOW.main, DOM.click(byTestId('start-next-records')), 120_000)
          const shown = await app.waitFor<string>(
            WINDOW.paneOf(WINDOW.main),
            `const text = document.body.innerText;` +
              ` return document.readyState === 'complete' && text.includes(${JSON.stringify(A_CLIENT)})` +
              ` ? text : null`,
            120_000
          )
          expect(shown).not.toMatch(/sample/i)
          await app.quit()
        })

        await test.step('APP-DESKTOP-START-PROJECT-019: a package link opens with none of its samples, on its owner making their account', async () => {
          const launch = { ollamaUrl: llm.ollamaUrl, openBundle: 'atelier-lune-with-samples' }
          const app = await desktopBundle.launch(launch)
          await app.waitFor(WINDOW.main, DOM.click(byTestId('start-link-yes')), 120_000)
          await keepTheLocalModel(app)
          await paneOnFirstAccountPage(app)
          await app.waitFor(WINDOW.main, DOM.has(byTestId('start-account-why')), 120_000)
          expect(await paneSignedInAs(app)).toBeNull()
          await makeOwnerAccountThenRead(app)
          expect(await recordsHeld(app, ['clients', 'orders'])).toEqual([0, 0])
          const files = filesOfTheApp(app)
          expect(files.get(join('seed', 'clients.yaml'))).toContain(A_SAMPLE_CLIENT)
          await app.waitFor(WINDOW.main, DOM.has(byTestId('start-next')), 120_000)
          expect(await app.eval<boolean>(WINDOW.main, DOM.has(byTestId('start-next-bring')))).toBe(
            false
          )
          const chat = await app.eval<string>(WINDOW.main, DOM.text(byTestId('panel')))
          expect(chat).not.toMatch(/password|mot de passe/i)
          expect([...files.values()].join('\n')).not.toContain(OWNER.password)
          expect(await keptByTheWindow(app)).not.toContain(OWNER.password)
          await app.quit()
        })

        await test.step('APP-DESKTOP-START-PROJECT-015: a link answered yes makes the ready-made app', async () => {
          const launch = { ollamaUrl: llm.ollamaUrl, openLink: HIRING_LINK, answerLink: 'yes' }
          const app = await desktopBundle.launch(launch)
          await keepTheLocalModel(app)
          await paneText(app)
          expect(readdirSync(join(app.home, 'Documents', 'Sovrium'))).toHaveLength(1)
          expect(await yourApps(app)).toHaveLength(1)
          await app.quit()
        })

        await test.step('APP-DESKTOP-START-PROJECT-016: a link answered no makes nothing', async () => {
          const launch = { ollamaUrl: llm.ollamaUrl, openLink: HIRING_LINK, answerLink: 'no' }
          const app = await desktopBundle.launch(launch)
          await app.waitFor(WINDOW.main, DOM.has(byTestId('welcome')), 120_000)
          const made = join(app.home, 'Documents', 'Sovrium')
          expect(existsSync(made) ? readdirSync(made) : []).toEqual([])
          expect(await app.eval<boolean>(WINDOW.main, DOM.has(byTestId('panel-app-name')))).toBe(
            false
          )
        })
      } finally {
        await llm.close()
      }
    }
  )
})
