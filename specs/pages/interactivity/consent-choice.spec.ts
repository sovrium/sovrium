/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the consent-choice component
 *
 * Source story: docs/user-stories/as-developer/pages/interactivity/consent-choice.md
 * Schema: src/domain/models/app/pages/components/component-types/interactive/consent-choice.ts
 *
 * What the configuration produces: a translated toggle, its no-script fallback,
 * and two controls that agree. The visitor's behaviour against the tracker is
 * specified in specs/pages/interactivity/analytics-opt-out.spec.ts.
 */

const EN = {
  label: 'Measure my visits',
  measured: 'Your visits to this site are measured.',
  notMeasured: 'Your visits to this site are not measured.',
  noScript: 'JavaScript is off in this browser, so none of your visits are measured.',
}

const FR = {
  label: 'Mesurer mes visites',
  measured: 'Vos visites sur ce site sont mesurées.',
  notMeasured: 'Vos visites sur ce site ne sont pas mesurées.',
  noScript:
    "JavaScript est désactivé dans ce navigateur, aucune de vos visites n'est donc mesurée.",
}

/** A choice whose every label comes from the translation catalogue. */
const translatedChoice = {
  type: 'consent-choice',
  purpose: 'analytics',
  label: '$t:privacy.measureVisits',
  grantedText: '$t:privacy.measured',
  deniedText: '$t:privacy.notMeasured',
  noScriptText: '$t:privacy.noScript',
} as const

/** A bilingual cooperative whose privacy page carries the translated choice. */
const cooperativeApp = {
  name: 'atelier-cooperative',
  analytics: true,
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
    translations: {
      en: {
        'privacy.measureVisits': EN.label,
        'privacy.measured': EN.measured,
        'privacy.notMeasured': EN.notMeasured,
        'privacy.noScript': EN.noScript,
      },
      fr: {
        'privacy.measureVisits': FR.label,
        'privacy.measured': FR.measured,
        'privacy.notMeasured': FR.notMeasured,
        'privacy.noScript': FR.noScript,
      },
    },
  },
  pages: [
    {
      id: '1',
      name: 'privacy',
      path: '/privacy',
      components: [{ type: 'text', element: 'h1', content: 'Privacy' }, translatedChoice],
    },
  ],
} as const

/** A long privacy page with the choice near the top and again at the very end. */
const twoControlsApp = {
  name: 'atelier-cooperative',
  analytics: true,
  pages: [
    {
      id: '1',
      name: 'privacy',
      path: '/privacy',
      components: [
        {
          type: 'consent-choice',
          purpose: 'analytics',
          label: 'Measure my visits (summary)',
          grantedText: EN.measured,
          deniedText: EN.notMeasured,
        },
        { type: 'text', element: 'h1', content: 'What we measure' },
        {
          type: 'consent-choice',
          purpose: 'analytics',
          label: 'Measure my visits (details)',
          grantedText: EN.measured,
          deniedText: EN.notMeasured,
        },
      ],
    },
  ],
} as const

const CHAT_SRC = 'https://chat.example.com/widget.js'
const CHAT_LABEL = 'Load the support chat'

/** A declared support-chat purpose, its script, and the control that grants and withdraws it. */
const chatChoiceApp = {
  name: 'atelier-cooperative',
  consent: {
    purposes: [
      {
        id: 'support-chat',
        label: 'Support chat',
        description: 'Loads the chat window from our support provider.',
      },
    ],
    policyHref: '/privacy',
  },
  pages: [
    {
      id: '1',
      name: 'privacy',
      path: '/privacy',
      scripts: { externalScripts: [{ src: CHAT_SRC, consent: 'support-chat' }] },
      components: [
        { type: 'text', element: 'h1', content: 'Privacy' },
        {
          type: 'consent-choice',
          purpose: 'support-chat',
          label: CHAT_LABEL,
          grantedText: 'The support chat loads on this site.',
          deniedText: 'The support chat does not load on this site.',
        },
      ],
    },
  ],
} as const

/** The audience-measurement choice drawn as two buttons, with the engine's button words. */
const buttonsChoiceApp = {
  name: 'atelier-cooperative',
  analytics: true,
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
    translations: {
      en: {
        'privacy.audience': 'Audience measurement',
        'privacy.measured': EN.measured,
        'privacy.notMeasured': EN.notMeasured,
        'privacy.signal': 'Your browser asks sites not to measure you, so nothing is measured.',
      },
      fr: {
        'privacy.audience': "Mesure d'audience",
        'privacy.measured': FR.measured,
        'privacy.notMeasured': FR.notMeasured,
        'privacy.signal':
          'Votre navigateur demande aux sites de ne pas vous mesurer, rien n’est donc mesuré.',
      },
    },
  },
  pages: [
    {
      id: '1',
      name: 'privacy',
      path: '/privacy',
      components: [
        { type: 'text', element: 'h1', content: 'Privacy' },
        {
          type: 'consent-choice',
          purpose: 'analytics',
          display: 'buttons',
          label: '$t:privacy.audience',
          grantedText: '$t:privacy.measured',
          deniedText: '$t:privacy.notMeasured',
          signalText: '$t:privacy.signal',
        },
      ],
    },
  ],
} as const

const CHAT_GRANT = 'Load the support chat'
const CHAT_REFUSE = 'Never load the support chat'

/** The declared support-chat purpose drawn as two buttons with the author's own words. */
const chatButtonsApp = {
  name: 'atelier-cooperative',
  consent: chatChoiceApp.consent,
  pages: [
    {
      id: '1',
      name: 'privacy',
      path: '/privacy',
      scripts: { externalScripts: [{ src: CHAT_SRC, consent: 'support-chat' }] },
      components: [
        { type: 'text', element: 'h1', content: 'Privacy' },
        {
          type: 'consent-choice',
          purpose: 'support-chat',
          display: 'buttons',
          label: 'Support chat',
          grantLabel: CHAT_GRANT,
          refuseLabel: CHAT_REFUSE,
          grantedText: 'The support chat loads on this site.',
          deniedText: 'The support chat does not load on this site.',
        },
      ],
    },
  ],
} as const

/** Answers the chat script locally (the later page route wins over the harness abort) and counts fetches. */
const stubChat = async (page: Page): Promise<{ readonly fetches: () => number }> => {
  let fetches = 0
  await page.route(CHAT_SRC, (route) => {
    fetches += 1
    return route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      body: 'window.chatWidgetLoaded = true',
    })
  })
  return { fetches: () => fetches }
}

const storedPurposes = async (page: Page): Promise<Record<string, string> | undefined> =>
  (
    JSON.parse(
      (await page.evaluate(() => window.localStorage.getItem('sovrium.consent'))) ?? 'null'
    ) as { purposes?: Record<string, string> } | null
  )?.purposes

test.describe('US-PAGES-INTERACTIVITY-CONSENT-CHOICE: Place a visitor analytics choice on a page', () => {
  test(
    'APP-PAGES-CONSENT-CHOICE-001: should render one translated toggle, pressed for a first-time visitor, with the measured status, in each language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a bilingual site with a translated choice on its privacy page
      await startServerWithSchema(cooperativeApp)

      for (const [path, copy] of [
        ['/en/privacy', EN],
        ['/fr/privacy', FR],
      ] as const) {
        // WHEN: a first-time visitor opens the page in that language
        await page.goto(path)

        // THEN: exactly one toggle button carries the translated name
        const choice = page.getByRole('button', { name: copy.label, exact: true })
        await expect(choice, path).toHaveCount(1)

        // AND: it is pressed, because nothing is stored and the site measures by default
        await expect(choice, path).toHaveAttribute('aria-pressed', 'true')

        // AND: the status line reads the translated measured text, not a raw key
        await expect(
          page.getByRole('status').filter({ hasText: copy.measured }),
          path
        ).toBeVisible()
        await expect(page.locator('body'), path).not.toContainText('privacy.measured')
      }
    }
  )

  test(
    'APP-PAGES-CONSENT-CHOICE-002: should show the no-script message instead of the toggle when the browser runs no JavaScript',
    { tag: ['@spec', '@domain:pages'] },
    async ({ browser, page, startServerWithSchema }) => {
      // GIVEN: the same site (positive control: with JavaScript, the toggle is there)
      await startServerWithSchema(cooperativeApp)
      await page.goto('/en/privacy')
      await expect(page.getByRole('button', { name: EN.label })).toBeVisible()
      await expect(page.getByText(EN.noScript)).toBeHidden()

      // WHEN: a browser with JavaScript off opens the page
      const noScript = await browser.newContext({ javaScriptEnabled: false })
      const tab = await noScript.newPage()
      await tab.goto(new URL('/en/privacy', page.url()).toString())

      // THEN: the no-script message is shown and no toggle is offered
      await expect(tab.getByText(EN.noScript)).toBeVisible()
      await expect(tab.getByRole('button', { name: EN.label })).toHaveCount(0)
      await noScript.close()
    }
  )

  test(
    'APP-PAGES-CONSENT-CHOICE-003: should keep two controls for the same purpose in step, because they read one stored choice',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a privacy page with the choice at the top and again at the end
      await startServerWithSchema(twoControlsApp)
      await page.goto('/privacy')
      const summary = page.getByRole('button', { name: 'Measure my visits (summary)' })
      const details = page.getByRole('button', { name: 'Measure my visits (details)' })
      await expect(summary).toHaveAttribute('aria-pressed', 'true')
      await expect(details).toHaveAttribute('aria-pressed', 'true')

      // WHEN: the visitor presses the one at the end
      await details.click()

      // THEN: both show the off state at once
      await expect(details).toHaveAttribute('aria-pressed', 'false')
      await expect(summary).toHaveAttribute('aria-pressed', 'false')
      await expect(page.getByRole('status').filter({ hasText: EN.notMeasured })).toHaveCount(2)

      // AND: after a reload they still agree
      await page.reload()
      await expect(summary).toHaveAttribute('aria-pressed', 'false')
      await expect(details).toHaveAttribute('aria-pressed', 'false')
    }
  )

  test(
    'APP-PAGES-CONSENT-CHOICE-004: should start off for a declared purpose, load its script when pressed, and stop loading it once withdrawn',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a declared support-chat purpose gating a chat script, and its control
      await startServerWithSchema(chatChoiceApp)
      const chat = await stubChat(page)

      // WHEN: a first-time visitor opens the page
      await page.goto('/privacy')
      const choice = page.getByRole('button', { name: CHAT_LABEL })
      await page.waitForTimeout(750)

      // THEN: the control is not pressed, because a declared purpose is off until granted
      await expect(choice).toHaveAttribute('aria-pressed', 'false')
      expect(chat.fetches()).toBe(0)

      // WHEN: they press it
      await choice.click()

      // THEN: the chat script runs, and the stored choice grants the purpose
      await expect(choice).toHaveAttribute('aria-pressed', 'true')
      await expect.poll(() => chat.fetches()).toBe(1)
      expect((await storedPurposes(page))?.['support-chat']).toBe('granted')

      // WHEN: they press it again and reload
      await choice.click()
      await expect(choice).toHaveAttribute('aria-pressed', 'false')
      await page.reload()
      await page.waitForTimeout(750)

      // THEN: the script is no longer fetched
      expect(chat.fetches()).toBe(1)
      expect((await storedPurposes(page))?.['support-chat']).toBe('denied')
    }
  )

  test(
    'APP-PAGES-CONSENT-CHOICE-005: should draw two unpressed buttons with the engine words in a group named by the label, in each language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a bilingual site whose audience-measurement choice is drawn as two buttons
      await startServerWithSchema(buttonsChoiceApp)

      for (const [path, group, grant, refuse, measured] of [
        [
          '/en/privacy',
          'Audience measurement',
          'Measure my visits',
          'Do not measure my visits',
          EN.measured,
        ],
        [
          '/fr/privacy',
          "Mesure d'audience",
          'Mesurer mes visites',
          'Ne pas mesurer mes visites',
          FR.measured,
        ],
      ] as const) {
        // WHEN: a first-time visitor opens the page in that language
        await page.goto(path)

        // THEN: a group named by the translated label holds the grant and the refuse buttons
        const choice = page.getByRole('group', { name: group })
        await expect(choice, path).toBeVisible()
        const grantButton = choice.getByRole('button', { name: grant, exact: true })
        const refuseButton = choice.getByRole('button', { name: refuse, exact: true })
        await expect(choice.getByRole('button'), path).toHaveCount(2)

        // AND: neither is pressed, since the visitor has not chosen yet
        await expect(grantButton, path).toHaveAttribute('aria-pressed', 'false')
        await expect(refuseButton, path).toHaveAttribute('aria-pressed', 'false')

        // AND: the status says what happens now: the visits are measured
        await expect(page.getByRole('status').filter({ hasText: measured }), path).toBeVisible()
      }
    }
  )

  test(
    'APP-PAGES-CONSENT-CHOICE-006: should refuse with one press and grant with one press, each button pressed alone, storing the choice and loading the script only once granted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a declared support-chat purpose drawn as two buttons with the author's words
      await startServerWithSchema(chatButtonsApp)
      const chat = await stubChat(page)
      await page.goto('/privacy')
      const grant = page.getByRole('button', { name: CHAT_GRANT, exact: true })
      const refuse = page.getByRole('button', { name: CHAT_REFUSE, exact: true })
      await expect(grant).toHaveAttribute('aria-pressed', 'false')
      await expect(refuse).toHaveAttribute('aria-pressed', 'false')

      // WHEN: the visitor presses refuse
      await refuse.click()

      // THEN: refuse is pressed, grant is not, and the status reads the denied text
      await expect(refuse).toHaveAttribute('aria-pressed', 'true')
      await expect(grant).toHaveAttribute('aria-pressed', 'false')
      await expect(
        page.getByRole('status').filter({ hasText: 'The support chat does not load on this site.' })
      ).toBeVisible()

      // AND: the choice is stored as denied, and the chat script is not fetched
      expect((await storedPurposes(page))?.['support-chat']).toBe('denied')
      await page.waitForTimeout(750)
      expect(chat.fetches()).toBe(0)

      // WHEN: she presses grant
      await grant.click()

      // THEN: grant is pressed, refuse is not, the script runs and the choice is stored as granted
      await expect(grant).toHaveAttribute('aria-pressed', 'true')
      await expect(refuse).toHaveAttribute('aria-pressed', 'false')
      await expect(
        page.getByRole('status').filter({ hasText: 'The support chat loads on this site.' })
      ).toBeVisible()
      await expect.poll(() => chat.fetches()).toBe(1)
      expect((await storedPurposes(page))?.['support-chat']).toBe('granted')

      // WHEN: she presses grant again
      await grant.click()

      // THEN: nothing changes: grant stays pressed and the choice stays granted
      await expect(grant).toHaveAttribute('aria-pressed', 'true')
      await expect(refuse).toHaveAttribute('aria-pressed', 'false')
      expect((await storedPurposes(page))?.['support-chat']).toBe('granted')
    }
  )

  test(
    'APP-PAGES-CONSENT-CHOICE-007: should disable both buttons and show the signal text when the browser sends Global Privacy Control',
    { tag: ['@spec', '@domain:pages'] },
    async ({ browser, page, startServerWithSchema }) => {
      // GIVEN: the audience-measurement choice drawn as two buttons
      await startServerWithSchema(buttonsChoiceApp)

      // CONTROL: without the signal, both buttons are enabled
      await page.goto('/en/privacy')
      const grant = page.getByRole('button', { name: 'Measure my visits', exact: true })
      await expect(grant).toBeEnabled()

      // WHEN: a browser sending Global Privacy Control opens the page
      const signalled = await browser.newContext()
      const tab = await signalled.newPage()
      await tab.addInitScript(() =>
        Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true })
      )
      await tab.goto(new URL('/en/privacy', page.url()).toString())

      // THEN: both buttons are disabled and neither is pressed
      const signalGrant = tab.getByRole('button', { name: 'Measure my visits', exact: true })
      const signalRefuse = tab.getByRole('button', {
        name: 'Do not measure my visits',
        exact: true,
      })
      await expect(signalGrant).toBeDisabled()
      await expect(signalRefuse).toBeDisabled()
      await expect(signalGrant).toHaveAttribute('aria-pressed', 'false')
      await expect(signalRefuse).toHaveAttribute('aria-pressed', 'false')

      // AND: the status reads the signal text
      await expect(
        tab.getByRole('status').filter({
          hasText: 'Your browser asks sites not to measure you, so nothing is measured.',
        })
      ).toBeVisible()
      await signalled.close()
    }
  )

  test(
    'APP-PAGES-CONSENT-CHOICE-008: should store nothing before a press, nor on a press while a privacy signal disables the buttons',
    { tag: ['@spec', '@domain:pages'] },
    async ({ browser, page, startServerWithSchema }) => {
      // GIVEN: the audience-measurement choice drawn as two buttons
      await startServerWithSchema(buttonsChoiceApp)

      // WHEN: a first-time visitor opens the page and presses nothing
      await page.goto('/en/privacy')
      const refuse = page.getByRole('button', { name: 'Do not measure my visits', exact: true })
      await expect(refuse).toHaveAttribute('aria-pressed', 'false')

      // THEN: no choice is stored
      expect(await storedPurposes(page)).toBeUndefined()

      // CONTROL: a press does store, so the store is reachable from this page
      await refuse.click()
      await expect.poll(async () => (await storedPurposes(page))?.['analytics']).toBe('denied')
      expect((await storedPurposes(page))?.['analytics']).toBe('denied')

      // WHEN: a browser sending Global Privacy Control opens the page and the visitor
      // presses each disabled button
      const signalled = await browser.newContext({ baseURL: new URL(page.url()).origin })
      const tab = await signalled.newPage()
      await tab.addInitScript(() =>
        Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true })
      )
      await tab.goto('/en/privacy')
      for (const name of ['Measure my visits', 'Do not measure my visits']) {
        const button = tab.getByRole('button', { name, exact: true })
        await expect(button).toBeDisabled()
        await button.dispatchEvent('click')
      }

      // THEN: nothing is stored in that browser
      expect(await storedPurposes(tab)).toBeUndefined()
      await signalled.close()
    }
  )

  test(
    'APP-PAGES-CONSENT-CHOICE-REGRESSION: a developer places a translated choice, and it renders, falls back without JavaScript, stays in step across controls, and grants and withdraws a declared purpose',
    { tag: '@regression' },
    async ({ browser, page, startServerWithSchema }) => {
      await startServerWithSchema(cooperativeApp)

      await test.step('APP-PAGES-CONSENT-CHOICE-001: the toggle renders translated and pressed', async () => {
        for (const [path, copy] of [
          ['/en/privacy', EN],
          ['/fr/privacy', FR],
        ] as const) {
          await page.goto(path)
          const choice = page.getByRole('button', { name: copy.label, exact: true })
          await expect(choice, path).toHaveAttribute('aria-pressed', 'true')
          await expect(
            page.getByRole('status').filter({ hasText: copy.measured }),
            path
          ).toBeVisible()
        }
      })

      await test.step('APP-PAGES-CONSENT-CHOICE-002: without JavaScript the message replaces the toggle', async () => {
        const noScript = await browser.newContext({ javaScriptEnabled: false })
        const tab = await noScript.newPage()
        await tab.goto(new URL('/en/privacy', page.url()).toString())
        await expect(tab.getByText(EN.noScript)).toBeVisible()
        await expect(tab.getByRole('button', { name: EN.label })).toHaveCount(0)
        await noScript.close()
      })

      await test.step('APP-PAGES-CONSENT-CHOICE-003: two controls share one stored choice', async () => {
        await startServerWithSchema(twoControlsApp, { freshDatabase: true })
        await page.goto('/privacy')
        const summary = page.getByRole('button', { name: 'Measure my visits (summary)' })
        const details = page.getByRole('button', { name: 'Measure my visits (details)' })
        await details.click()
        await expect(summary).toHaveAttribute('aria-pressed', 'false')
        await page.reload()
        await expect(details).toHaveAttribute('aria-pressed', 'false')
      })

      await test.step('APP-PAGES-CONSENT-CHOICE-004: a declared purpose is granted and withdrawn', async () => {
        await startServerWithSchema(chatChoiceApp, { freshDatabase: true })
        const chat = await stubChat(page)
        await page.goto('/privacy')
        const choice = page.getByRole('button', { name: CHAT_LABEL })
        await expect(choice).toHaveAttribute('aria-pressed', 'false')
        await page.waitForTimeout(750)
        expect(chat.fetches()).toBe(0)
        await choice.click()
        await expect.poll(() => chat.fetches()).toBe(1)
        await choice.click()
        await page.reload()
        await page.waitForTimeout(750)
        expect(chat.fetches()).toBe(1)
      })

      await test.step('APP-PAGES-CONSENT-CHOICE-005: two unpressed buttons with the engine words, in each language', async () => {
        await startServerWithSchema(buttonsChoiceApp, { freshDatabase: true })
        // A browser that never chose: the steps above stored choices in this one.
        const fresh = await browser.newContext({ baseURL: new URL(page.url()).origin })
        const tab = await fresh.newPage()
        for (const [path, group, grant, refuse, measured] of [
          [
            '/en/privacy',
            'Audience measurement',
            'Measure my visits',
            'Do not measure my visits',
            EN.measured,
          ],
          [
            '/fr/privacy',
            "Mesure d'audience",
            'Mesurer mes visites',
            'Ne pas mesurer mes visites',
            FR.measured,
          ],
        ] as const) {
          await tab.goto(path)
          const choice = tab.getByRole('group', { name: group })
          await expect(choice, path).toBeVisible()
          await expect(choice.getByRole('button'), path).toHaveCount(2)
          await expect(
            choice.getByRole('button', { name: grant, exact: true }),
            path
          ).toHaveAttribute('aria-pressed', 'false')
          await expect(
            choice.getByRole('button', { name: refuse, exact: true }),
            path
          ).toHaveAttribute('aria-pressed', 'false')
          await expect(tab.getByRole('status').filter({ hasText: measured }), path).toBeVisible()
        }
        await fresh.close()
      })

      await test.step('APP-PAGES-CONSENT-CHOICE-007: a privacy signal disables both buttons', async () => {
        await startServerWithSchema(buttonsChoiceApp, { reuseIfSame: true })
        const signalled = await browser.newContext({ baseURL: new URL(page.url()).origin })
        const tab = await signalled.newPage()
        await tab.addInitScript(() =>
          Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true })
        )
        await tab.goto('/en/privacy')
        const signalGrant = tab.getByRole('button', { name: 'Measure my visits', exact: true })
        const signalRefuse = tab.getByRole('button', {
          name: 'Do not measure my visits',
          exact: true,
        })
        await expect(signalGrant).toBeDisabled()
        await expect(signalRefuse).toBeDisabled()
        await expect(signalGrant).toHaveAttribute('aria-pressed', 'false')
        await expect(signalRefuse).toHaveAttribute('aria-pressed', 'false')
        await expect(
          tab.getByRole('status').filter({
            hasText: 'Your browser asks sites not to measure you, so nothing is measured.',
          })
        ).toBeVisible()
        await signalled.close()
      })

      await test.step('APP-PAGES-CONSENT-CHOICE-008: nothing is stored before a press, nor under a signal', async () => {
        await startServerWithSchema(buttonsChoiceApp, { reuseIfSame: true })
        const fresh = await browser.newContext({ baseURL: new URL(page.url()).origin })
        const first = await fresh.newPage()
        await first.goto('/en/privacy')
        await expect(
          first.getByRole('button', { name: 'Do not measure my visits', exact: true })
        ).toHaveAttribute('aria-pressed', 'false')
        expect(await storedPurposes(first)).toBeUndefined()
        await fresh.close()
        const signalled = await browser.newContext({ baseURL: new URL(page.url()).origin })
        const tab = await signalled.newPage()
        await tab.addInitScript(() =>
          Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true })
        )
        await tab.goto('/en/privacy')
        const grant = tab.getByRole('button', { name: 'Measure my visits', exact: true })
        await expect(grant).toBeDisabled()
        await grant.dispatchEvent('click')
        expect(await storedPurposes(tab)).toBeUndefined()
        await signalled.close()
      })

      await test.step('APP-PAGES-CONSENT-CHOICE-006: one press refuses, one press grants, each pressed alone', async () => {
        await startServerWithSchema(chatButtonsApp, { freshDatabase: true })
        const fresh = await browser.newContext({ baseURL: new URL(page.url()).origin })
        const tab = await fresh.newPage()
        const chat = await stubChat(tab)
        await tab.goto('/privacy')
        const grant = tab.getByRole('button', { name: CHAT_GRANT, exact: true })
        const refuse = tab.getByRole('button', { name: CHAT_REFUSE, exact: true })
        await expect(grant).toHaveAttribute('aria-pressed', 'false')
        await expect(refuse).toHaveAttribute('aria-pressed', 'false')
        await refuse.click()
        await expect(refuse).toHaveAttribute('aria-pressed', 'true')
        await expect(grant).toHaveAttribute('aria-pressed', 'false')
        await expect(
          tab
            .getByRole('status')
            .filter({ hasText: 'The support chat does not load on this site.' })
        ).toBeVisible()
        expect((await storedPurposes(tab))?.['support-chat']).toBe('denied')
        await tab.waitForTimeout(750)
        expect(chat.fetches()).toBe(0)
        await grant.click()
        await expect(grant).toHaveAttribute('aria-pressed', 'true')
        await expect(refuse).toHaveAttribute('aria-pressed', 'false')
        await expect(
          tab.getByRole('status').filter({ hasText: 'The support chat loads on this site.' })
        ).toBeVisible()
        await expect.poll(() => chat.fetches()).toBe(1)
        expect((await storedPurposes(tab))?.['support-chat']).toBe('granted')
        await grant.click()
        await expect(grant).toHaveAttribute('aria-pressed', 'true')
        await expect(refuse).toHaveAttribute('aria-pressed', 'false')
        expect((await storedPurposes(tab))?.['support-chat']).toBe('granted')
        await fresh.close()
      })
    }
  )
})
