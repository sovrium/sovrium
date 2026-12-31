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
  HANDED_MEASURED_SCORE,
  PANEL_TEST_IDS as ID,
  SCREEN_TEST_IDS as SCREEN,
  STUDIO_WINDOW,
  TURN,
  commandsOf,
  emitBuilderFrame,
  emitShellEvent,
  expectReadInOrder,
  machineFacts,
} from '@/specs/helpers/builder-panel'
import type { DesktopIpcFixture } from '@/specs/fixtures/desktop-shell'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the AI choice
 *
 * Source: docs/user-stories/as-business-owner/desktop/choose-provider.md
 * US: US-DESKTOP-CHOOSE-PROVIDER
 *
 * Two choices today, on this computer or with the person's own account;
 * Sovrium Cloud AI is shown as available soon, with its waiting list. The
 * window's front end runs in the desktop shell harness with its IPC mocked.
 */

/** From Welcome, the door "from a description", to the AI choice. */
async function reachAiChoice(page: Page): Promise<void> {
  await page.getByTestId(SCREEN.welcome).locator('[data-door="describe"]').click()
  await expect(page.getByTestId(SCREEN.aiChoice)).toBeVisible()
}

/** The studio's own key with a provider, as the person would type it: a test value, never a real key. */
const STUDIO_KEY = 'atelier-lune-test-key'

/** From the AI choice, "With my own account", the service picked and the key typed. */
async function enterOwnKey(page: Page, service: string): Promise<void> {
  await page.getByTestId(SCREEN.aiChoice).getByTestId(SCREEN.aiOwnKey).click()
  const form = page.getByTestId(SCREEN.ownKeyForm)
  await expect(form).toBeVisible()
  await form.getByTestId(SCREEN.ownKeyService).selectOption(service)
  await form.getByTestId(SCREEN.ownKeyInput).fill(STUDIO_KEY)
}

/** The payload of the first call to `cmd`, once the page made it. */
async function payloadOf(
  calls: () => Promise<ReadonlyArray<{ readonly cmd: string; readonly payload: unknown }>>,
  cmd: string
): Promise<unknown> {
  await expect.poll(async () => commandsOf(await calls())).toContain(cmd)
  return (await calls()).find((call) => call.cmd === cmd)?.payload
}

/**
 * Windows, as the native side answers it (DEC-1971): an AI on this computer is
 * not offered here, and Sovrium's own model is not offered either.
 */
const WINDOWS_FACTS = { ...machineFacts(16), localAi: false } as const
const OWN_RUNTIME_UNCHECKED_SYSTEM = {
  offered: false,
  reason: 'unchecked-system',
  runtimeVersion: 'b13548',
  runtimeLicence: 'MIT',
  runtimeSizeBytes: 27_700_000,
  runtimeInstalled: false,
  models: [],
} as const

/** The AI choice's line in place of the door "On this computer", on Windows. */
const NO_LOCAL_AI = 'An AI on this computer is not available on Windows yet.'
const NO_LOCAL_AI_FR = 'Une IA sur cet ordinateur n’est pas encore disponible sur Windows.'

/** What the window says of a local AI kept on Windows: the line, a refusal, and Settings. */
const LOCAL_AI_REFUSED =
  'An AI on this computer is not available on Windows yet. Choose another AI in Settings.'
const LOCAL_AI_REFUSED_FR =
  'Une IA sur cet ordinateur n’est pas encore disponible sur Windows. Choisis une autre IA dans les Réglages.'

/** The builder's own sentences: no AI held, and a local AI whose owner it cannot name. */
const BUILDER_NO_PROVIDER = 'Choose an AI first, in Settings, then send your message again.'
const BUILDER_UNCHECKED =
  'An AI on this computer cannot be used on this system yet, so nothing was sent. Choose another AI in Settings.'

/** A first launch on Windows. */
const WINDOWS_FIRST_LAUNCH: DesktopIpcFixture = {
  responses: {
    ...FIRST_LAUNCH.responses,
    machine_facts: WINDOWS_FACTS,
    own_runtime_status: OWN_RUNTIME_UNCHECKED_SYSTEM,
  },
}

/** A running window on Windows whose kept AI is on this computer, through Ollama or Sovrium's own model. */
const windowsWindowKeeping = (choice: Readonly<Record<string, unknown>>): DesktopIpcFixture => ({
  responses: {
    ...STUDIO_WINDOW.responses,
    machine_facts: WINDOWS_FACTS,
    own_runtime_status: OWN_RUNTIME_UNCHECKED_SYSTEM,
    ai_choice_read: { choice, hasKey: false },
  },
})
/** A running window on Windows with no AI kept: the editor proposes above its box. */
const WINDOWS_WINDOW_WITH_NO_AI: DesktopIpcFixture = {
  responses: {
    ...STUDIO_WINDOW.responses,
    machine_facts: WINDOWS_FACTS,
    own_runtime_status: OWN_RUNTIME_UNCHECKED_SYSTEM,
    ai_choice_read: { choice: null, hasKey: false },
  },
}

/** The too-small card's words on Windows, in a window with no AI kept. */
const NO_LOCAL_AI_TITLE = 'An AI on this computer is not available on Windows yet'
const NO_LOCAL_AI_TITLE_FR = 'Une IA sur cet ordinateur n’est pas encore disponible sur Windows'
const USE_AN_ACCOUNT = 'Use an AI account you already have instead.'
const USE_AN_ACCOUNT_FR = 'Utilise plutôt un compte d’IA que tu as déjà.'

/**
 * The person's own server on this computer, kept with their own account ("Another service")
 * before Windows refused it: the shell says it is on this computer, the window never reads the address.
 */
const OWN_SERVER_HERE = {
  kind: 'openai-compatible',
  model: 'qwen3-coder-30b',
  baseUrl: 'http://localhost:1234/v1',
} as const
const OWN_SERVER_ELSEWHERE = {
  kind: 'openai-compatible',
  model: 'atelier-assistant',
  baseUrl: 'https://ai.atelier-lune.example/v1',
} as const

/** A running window on Windows whose kept own-key choice the shell says is, or is not, on this computer. */
const windowsWindowKeepingOwnKey = (
  choice: Readonly<Record<string, unknown>>,
  onThisComputer: boolean
): DesktopIpcFixture => ({
  responses: {
    ...STUDIO_WINDOW.responses,
    machine_facts: WINDOWS_FACTS,
    own_runtime_status: OWN_RUNTIME_UNCHECKED_SYSTEM,
    ai_choice_read: { choice, hasKey: true, onThisComputer },
  },
})

/** The line offering Ollama under the own runtime's proposals. */
const USE_OLLAMA = 'model-use-ollama'

const KEPT_LOCALLY = [
  {
    door: 'Ollama',
    choice: { kind: 'ollama', model: 'ministral-3:8b', baseUrl: 'http://127.0.0.1:11434' },
  },
  { door: 'Sovrium’s own model', choice: { kind: 'sovrium-local', model: 'ministral-3:8b' } },
] as const

/**
 * Record, from the page's first instant, whether the door "On this computer"
 * is ever drawn: a door drawn then removed would pass a check made after it.
 */
async function watchLocalDoor(page: Page): Promise<void> {
  await page.addInitScript((doorId) => {
    const seen = { door: false }
    ;(window as unknown as { __localDoor: { door: boolean } }).__localDoor = seen
    new MutationObserver(() => {
      if (document.querySelector(`[data-testid="${doorId}"]`) !== null) seen.door = true
    }).observe(document, { subtree: true, childList: true })
  }, SCREEN.aiLocal)
}

const localDoorWasDrawn = async (page: Page): Promise<boolean> =>
  page.evaluate(() => (window as unknown as { __localDoor: { door: boolean } }).__localDoor.door)

/** The commands that keep a choice of AI, each time the page sent one. */
const keptChoices = async (
  calls: () => Promise<ReadonlyArray<{ readonly cmd: string }>>
): Promise<number> => commandsOf(await calls()).filter((cmd) => cmd === 'ai_choice_write').length

/**
 * How the choices are presented (DEC-1983): the local label (L1) and the
 * recommendation (L2), in English and French, in the exact words the screen shows.
 */
const LOCAL_LABEL = 'Private and safe, best for small changes'
const LOCAL_LABEL_FR = 'Privé et sûr, idéal pour les petits changements'
const RECOMMENDATION = 'To build a whole app, your own key works best, then Sovrium Cloud AI.'
const RECOMMENDATION_FR =
  'Pour construire toute une app, ta propre clé marche le mieux, puis l’IA Sovrium Cloud.'
/** The beginning of a local model's measured score (L3), whatever its figures. */
const MEASURED_SCORE = /Measured score|Score mesuré/

/** The AI choice's own words, in the order DEC-1983 sets: heading, L2, own key, on this computer, Cloud AI. */
const CHOICE_WORDS = {
  en: {
    title: 'Choose the AI that builds with you',
    ownKey: 'With my own account',
    local: 'On this computer',
    ollamaBody: 'Your business words stay on this computer. Uses Ollama, set up with you.',
    ownBody: 'Your business words stay on this computer. Sovrium sets it up for you.',
    cloud: 'Sovrium Cloud AI',
  },
  fr: {
    title: 'Choisis l’IA qui construit avec toi',
    ownKey: 'Avec mon propre compte',
    local: 'Sur cet ordinateur',
    ollamaBody:
      'Les mots de ton activité restent sur cet ordinateur. Utilise Ollama, installé avec toi.',
    ownBody: 'Les mots de ton activité restent sur cet ordinateur. Sovrium l’installe pour toi.',
    cloud: 'IA Sovrium Cloud',
  },
} as const

/** What Sovrium Cloud AI says of itself while it cannot be chosen, in English and French. */
const CLOUD_AI_SOON = 'Available soon'
const CLOUD_AI_SOON_FR = 'Bientôt disponible'

/** Sovrium's own model runtime offered on this computer, with Ministral 3 8B to download. */
const OWN_RUNTIME_OFFERED = {
  offered: true,
  runtimeVersion: 'b13548',
  runtimeLicence: 'MIT',
  runtimeSizeBytes: 17_900_000,
  runtimeInstalled: false,
  models: [
    {
      id: 'ministral-3:8b',
      name: 'Ministral 3 8B',
      publisher: 'Mistral AI',
      licence: 'Apache-2.0',
      sizeBytes: 5_200_000_000,
      installed: false,
    },
  ],
} as const

/** Nothing on the AI choice is chosen before the person chooses: no pressed, checked or focused door. */
async function expectNothingPreselected(page: Page): Promise<void> {
  const step = page.getByTestId(SCREEN.aiChoice)
  await expect(
    step.locator(
      '[aria-checked="true"], [aria-pressed="true"], [aria-selected="true"], [data-state="checked"]'
    )
  ).toHaveCount(0)
  expect(
    await step
      .getByTestId(SCREEN.aiCloud)
      .evaluate((cloud) => cloud.parentElement?.contains(document.activeElement) === true)
  ).toBe(false)
}

test.describe('US-DESKTOP-CHOOSE-PROVIDER: the AI choice', () => {
  test(
    'APP-DESKTOP-CHOOSE-PROVIDER-001: should offer two choices, show Cloud AI as available soon, and show no price',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a first launch at the AI step
      await desktopShell.open('shell', FIRST_LAUNCH)

      // WHEN: the AI choice opens
      await reachAiChoice(page)

      // THEN: the two choices can be picked and Cloud AI cannot
      const step = page.getByTestId(SCREEN.aiChoice)
      await expect(step.getByTestId(SCREEN.aiLocal)).toBeEnabled()
      await expect(step.getByTestId(SCREEN.aiOwnKey)).toBeEnabled()
      await expect(step.getByTestId(SCREEN.aiCloud)).toHaveAttribute('aria-disabled', 'true')
      await expect(step.getByTestId(SCREEN.aiCloudWaitlist)).toBeVisible()
      // AND: Cloud AI says it is available soon
      await expect(
        step.getByTestId(SCREEN.aiCloud).getByText(CLOUD_AI_SOON, { exact: true })
      ).toBeVisible()
      // AND: no price, plan or amount appears
      expect(await step.innerText()).not.toMatch(
        /[€$£]|\d+\s?(EUR|USD)|\/\s?mo(nth)?\b|par mois|per month/i
      )

      // GIVEN: the same first launch, in French
      await page.addInitScript(() =>
        Object.defineProperty(navigator, 'languages', { get: () => ['fr-FR', 'fr'] })
      )
      await desktopShell.open('shell', FIRST_LAUNCH)

      // WHEN: the AI choice opens
      await reachAiChoice(page)

      // THEN: Cloud AI says it in French, and still cannot be picked
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
      const cloud = page.getByTestId(SCREEN.aiCloud)
      await expect(cloud.getByText(CLOUD_AI_SOON_FR, { exact: true })).toBeVisible()
      await expect(cloud).toHaveAttribute('aria-disabled', 'true')
    }
  )

  test(
    'APP-DESKTOP-CHOOSE-PROVIDER-002: should keep the own key through the native side, entered once, with the provider named and no address',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a first launch at the AI step
      await desktopShell.open('shell', FIRST_LAUNCH)
      await reachAiChoice(page)

      // WHEN: the person chooses their own account with Anthropic, types the key and saves
      await enterOwnKey(page, 'anthropic')
      await page.getByTestId(SCREEN.ownKeySave).click()

      // THEN: the native side is handed the choice and the key, once, with the provider's own model
      const payload = (await payloadOf(desktopShell.ipcCalls, 'ai_choice_write')) as {
        readonly choice: {
          readonly kind: string
          readonly model: string
          readonly baseUrl?: string
        }
        readonly apiKey: string
      }
      expect(payload).toMatchObject({ choice: { kind: 'anthropic' }, apiKey: STUDIO_KEY })
      expect(payload.choice.model).toBe('claude-sonnet-5-6')
      // AND: a first-party key carries no address
      expect(payload.choice).not.toHaveProperty('baseUrl')
      // AND: the key went through that one command only, and the page keeps no copy of it
      const elsewhere = (await desktopShell.ipcCalls()).filter(
        (call) =>
          call.cmd !== 'ai_choice_write' && JSON.stringify(call.payload).includes(STUDIO_KEY)
      )
      expect(elsewhere).toEqual([])
      const stored = await page.evaluate(() =>
        JSON.stringify({ ...localStorage, ...sessionStorage })
      )
      expect(stored).not.toContain(STUDIO_KEY)
    }
  )

  test.fixme(
    'APP-DESKTOP-CHOOSE-PROVIDER-003: should say in one sentence that a refused key was not accepted, and stay on the step',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a first launch at the AI step, whose native side refuses the key it is handed
      // (the real check is the builder's `assist --check`: DEC-1933 point 8)
      const refusal = 'Anthropic did not accept this key. Check it, or choose another AI.'
      await desktopShell.open('shell', {
        ...FIRST_LAUNCH,
        failures: { ai_choice_write: refusal },
      })
      await reachAiChoice(page)

      // WHEN: the person saves a key the provider refuses
      await enterOwnKey(page, 'anthropic')
      await page.getByTestId(SCREEN.ownKeySave).click()

      // THEN: the native side's sentence shows as is, and the person is still on the key entry
      await expect(page.getByTestId(SCREEN.ownKeyError)).toHaveText(refusal)
      await expect(page.getByTestId(SCREEN.ownKeyForm)).toBeVisible()
      // AND: no app is made on a refused key
      expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('app_create')
    }
  )

  test(
    'APP-DESKTOP-CHOOSE-PROVIDER-004: should open the waiting list in the browser and keep Cloud AI unselectable',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the AI choice
      await desktopShell.open('shell', FIRST_LAUNCH)
      await reachAiChoice(page)

      // WHEN: the person chooses "Join the waiting list"
      await page.getByTestId(SCREEN.aiCloudWaitlist).click()

      // THEN: the browser is asked to open the waiting list, the Cloud app's home page (DEC-1927 point 3)
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'open_external')?.payload
        )
        .toEqual({ url: 'https://cloud.sovrium.com/' })
      // AND: the AI step is still there, nothing chosen, no sign-in asked
      await expect(page.getByTestId(SCREEN.aiChoice)).toBeVisible()
      await expect(page.getByRole('textbox', { name: /password|mot de passe/i })).toHaveCount(0)
    }
  )

  test(
    'APP-DESKTOP-CHOOSE-PROVIDER-010: should ask for an address and a model name only for another service',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a first launch, at the own account's entry with Anthropic picked
      await desktopShell.open('shell', FIRST_LAUNCH)
      await reachAiChoice(page)
      await enterOwnKey(page, 'anthropic')
      const form = page.getByTestId(SCREEN.ownKeyForm)

      // THEN: neither an address nor a model is asked for a provider Sovrium knows
      await expect(form.getByTestId(SCREEN.ownKeyBaseUrl)).toHaveCount(0)
      await expect(form.getByTestId(SCREEN.ownKeyModel)).toHaveCount(0)

      // WHEN: the person picks another service, and gives its address, its model and the key
      await form.getByTestId(SCREEN.ownKeyService).selectOption('openai-compatible')
      await form.getByTestId(SCREEN.ownKeyBaseUrl).fill('https://ai.atelier-lune.example/v1')
      await form.getByTestId(SCREEN.ownKeyModel).fill('atelier-assistant')
      await form.getByTestId(SCREEN.ownKeyInput).fill(STUDIO_KEY)
      await page.getByTestId(SCREEN.ownKeySave).click()

      // THEN: the address travels with that key and its model
      expect(await payloadOf(desktopShell.ipcCalls, 'ai_choice_write')).toMatchObject({
        choice: {
          kind: 'openai-compatible',
          model: 'atelier-assistant',
          baseUrl: 'https://ai.atelier-lune.example/v1',
        },
        apiKey: STUDIO_KEY,
      })
    }
  )

  test(
    'APP-DESKTOP-CHOOSE-PROVIDER-011: should open the same AI choice from Settings and keep a saved choice for every app',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window on a local model, with Settings open
      await desktopShell.open('shell', STUDIO_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      await page.getByTestId(SCREEN.openSettings).click()
      await expect(page.getByTestId(SCREEN.settings)).toBeVisible()

      // WHEN: the person chooses the AI in use, to change it
      await page.getByTestId(SCREEN.ai).click()

      // THEN: the AI choice of the first run opens, Cloud AI still impossible to pick
      await expect(page.getByTestId(SCREEN.aiChoice)).toBeVisible()
      await expect(page.getByTestId(SCREEN.aiCloud)).toHaveAttribute('aria-disabled', 'true')

      // WHEN: the person saves their own account with Mistral
      await enterOwnKey(page, 'mistral')
      await page.getByTestId(SCREEN.ownKeySave).click()

      // THEN: the native side keeps it, for every app, and no new app is made
      expect(await payloadOf(desktopShell.ipcCalls, 'ai_choice_write')).toMatchObject({
        choice: { kind: 'mistral' },
        apiKey: STUDIO_KEY,
      })
      expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('app_create')
    }
  )

  test(
    'APP-DESKTOP-CHOOSE-PROVIDER-012: should never draw the choice on this computer on Windows, say in one line that it is not available there yet, and keep the own account and Cloud AI as they are',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a first launch on Windows, every drawing of the AI choice watched from the first instant
      await watchLocalDoor(page)
      await desktopShell.open('shell', WINDOWS_FIRST_LAUNCH)

      // WHEN: the AI choice opens
      await reachAiChoice(page)

      // THEN: the window asked the native side what this computer allows
      await expect
        .poll(async () => commandsOf(await desktopShell.ipcCalls()))
        .toContain('machine_facts')
      // AND: one plain line says an AI on this computer is not available on Windows yet
      const step = page.getByTestId(SCREEN.aiChoice)
      await expect(step).toContainText(NO_LOCAL_AI)
      // AND: that line is neither a button nor a door
      await expect(step.getByRole('button', { name: NO_LOCAL_AI })).toHaveCount(0)
      await expect(step.getByTestId(SCREEN.aiLocal)).toHaveCount(0)
      // AND: the own account and Cloud AI are as everywhere else
      await expect(step.getByTestId(SCREEN.aiOwnKey)).toBeEnabled()
      await expect(step.getByTestId(SCREEN.aiCloud)).toHaveAttribute('aria-disabled', 'true')
      await expect(step.getByTestId(SCREEN.aiCloudWaitlist)).toBeVisible()
      // AND: the door "On this computer" was never drawn, not even for a moment
      expect(await localDoorWasDrawn(page)).toBe(false)

      // GIVEN: the same Windows computer, in French
      await page.addInitScript(() =>
        Object.defineProperty(navigator, 'languages', { get: () => ['fr-FR', 'fr'] })
      )
      await desktopShell.open('shell', WINDOWS_FIRST_LAUNCH)

      // WHEN: the AI choice opens
      await reachAiChoice(page)

      // THEN: the line is in French, and the door was never drawn
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
      await expect(page.getByTestId(SCREEN.aiChoice)).toContainText(NO_LOCAL_AI_FR)
      await expect(page.getByTestId(SCREEN.aiLocal)).toHaveCount(0)
      await expect(page.getByTestId(SCREEN.aiOwnKey)).toBeEnabled()
      expect(await localDoorWasDrawn(page)).toBe(false)
    }
  )

  test(
    'APP-DESKTOP-CHOOSE-PROVIDER-013: should say above the open box, and on a refused message, that an AI on this computer is not available on Windows yet, for Ollama and Sovrium’s own model alike',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      for (const kept of KEPT_LOCALLY) {
        // GIVEN: a window on Windows whose kept AI is on this computer, through Ollama, then Sovrium's own model
        await desktopShell.open('shell', windowsWindowKeeping(kept.choice))
        // AND: the native side hands the builder no AI, so the builder names none
        await emitBuilderFrame(page, { ...ATELIER_READY, provider: null, endpoint: null })
        await expect(page.getByTestId(ID.panel)).toBeVisible()

        // THEN: the line above the box says an AI on this computer is not available on Windows yet
        const line = page.getByTestId(SCREEN.modelProgress)
        await expect(line).toHaveAttribute('data-phase', 'failed')
        await expect(line, kept.door).toContainText(LOCAL_AI_REFUSED)
        // AND: never that the AI is starting, nor that it did not start
        await expect(page.getByText('Your AI is starting on this computer')).toHaveCount(0)
        await expect(line).not.toContainText('did not start')
        // AND: the box is open
        await page.getByTestId(ID.input).fill('Add a due date to the invoices')
        await expect(page.getByTestId(ID.send)).toBeEnabled()

        // WHEN: the person sends it, and the builder, holding no AI, refuses it
        await page.getByTestId(ID.send).click()
        await expect
          .poll(async () => commandsOf(await desktopShell.ipcCalls()))
          .toContain('builder_send')
        await emitBuilderFrame(page, {
          v: 1,
          type: 'error',
          turnId: TURN,
          code: 'no-provider',
          text: BUILDER_NO_PROVIDER,
        })

        // THEN: the refusal reads the same sentence, never the builder's own
        const refusal = page.getByTestId(ID.error).last()
        await expect(refusal).toContainText(LOCAL_AI_REFUSED)
        await expect(refusal).not.toContainText(BUILDER_NO_PROVIDER)

        // WHEN: a message is refused by the builder itself, which cannot name who answers locally
        await page.getByTestId(ID.input).fill('Show the invoices by client')
        await page.getByTestId(ID.send).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'error',
          turnId: TURN,
          code: 'endpoint-untrusted',
          text: BUILDER_UNCHECKED,
        })

        // THEN: it reads the same sentence too
        const second = page.getByTestId(ID.error).last()
        await expect(second).toContainText(LOCAL_AI_REFUSED)
        await expect(second).not.toContainText(BUILDER_UNCHECKED)
        // AND: the window kept no other choice on its own
        expect(await keptChoices(desktopShell.ipcCalls)).toBe(0)
      }

      // GIVEN: the same window, in French
      await page.addInitScript(() =>
        Object.defineProperty(navigator, 'languages', { get: () => ['fr-FR', 'fr'] })
      )
      await desktopShell.open('shell', windowsWindowKeeping(KEPT_LOCALLY[0].choice))
      await emitBuilderFrame(page, {
        ...ATELIER_READY,
        locale: 'fr',
        provider: null,
        endpoint: null,
      })

      // THEN: the line says it in French
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
      await expect(page.getByTestId(SCREEN.modelProgress)).toContainText(LOCAL_AI_REFUSED_FR)
    }
  )

  test(
    'APP-DESKTOP-CHOOSE-PROVIDER-014: should say in Settings that an AI on this computer is not available on Windows yet, never that it runs here, and leave the kept choice as it is',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      for (const kept of KEPT_LOCALLY) {
        // GIVEN: a window on Windows whose kept AI is on this computer, the builder handed no AI
        await desktopShell.open('shell', windowsWindowKeeping(kept.choice))
        await emitBuilderFrame(page, { ...ATELIER_READY, provider: null, endpoint: null })
        await expect(page.getByTestId(ID.panel)).toBeVisible()

        // WHEN: the person opens Settings
        await page.getByTestId(SCREEN.openSettings).click()

        // THEN: the AI row says an AI on this computer is not available on Windows yet
        const ai = page.getByTestId(SCREEN.ai)
        await expect(ai).toContainText(LOCAL_AI_REFUSED)
        // AND: never that the model runs on this computer
        await expect(ai).not.toContainText('Ministral 3 8B, on this computer')
        // AND: the kept choice is left as it is: the window keeps nothing on its own
        expect(await keptChoices(desktopShell.ipcCalls)).toBe(0)
        expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('ai_key_forget')
      }
    }
  )

  test(
    'APP-DESKTOP-CHOOSE-PROVIDER-015: should show the too-small card above the box of a window with no AI kept on Windows, saying an AI on this computer is not available there yet, with the own account and no model',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a window on Windows with no AI kept
      // WHEN: it opens, the builder handed no AI
      await desktopShell.open('shell', WINDOWS_WINDOW_WITH_NO_AI)
      await emitBuilderFrame(page, { ...ATELIER_READY, provider: null, endpoint: null })
      await expect(page.getByTestId(ID.panel)).toBeVisible()

      // THEN: above the box, the too-small card says an AI on this computer is not available on Windows yet
      const card = page.getByTestId(SCREEN.modelTooSmall)
      await expect(card).toContainText(NO_LOCAL_AI_TITLE)
      // AND: it says to use an AI account the person already has
      await expect(card).toContainText(USE_AN_ACCOUNT)
      // AND: it offers the person's own account, under its existing words
      await expect(card.getByTestId(SCREEN.aiOwnKey)).toContainText('Use my own account')
      // AND: no model is proposed, and no line offers Ollama
      await expect(page.getByTestId(SCREEN.modelProposal)).toHaveCount(0)
      await expect(page.getByTestId(USE_OLLAMA)).toHaveCount(0)
      // AND: nothing was downloaded or installed
      const commands = commandsOf(await desktopShell.ipcCalls())
      expect(commands).not.toContain('local_model_pull')
      expect(commands).not.toContain('own_model_install')

      // GIVEN: the same window, in French
      await page.addInitScript(() =>
        Object.defineProperty(navigator, 'languages', { get: () => ['fr-FR', 'fr'] })
      )
      await desktopShell.open('shell', WINDOWS_WINDOW_WITH_NO_AI)
      await emitBuilderFrame(page, {
        ...ATELIER_READY,
        locale: 'fr',
        provider: null,
        endpoint: null,
      })

      // THEN: the card says it in French, in "tu"
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
      const carte = page.getByTestId(SCREEN.modelTooSmall)
      await expect(carte).toContainText(NO_LOCAL_AI_TITLE_FR)
      await expect(carte).toContainText(USE_AN_ACCOUNT_FR)
      await expect(page.getByTestId(SCREEN.modelProposal)).toHaveCount(0)
    }
  )

  test(
    'APP-DESKTOP-CHOOSE-PROVIDER-016: should say above the open box, on a refused message and in Settings that an AI on this computer is not available on Windows yet, for the person’s own server on this computer as the shell says it',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a window on Windows whose kept AI is the person's own server at localhost,
      // which the shell says is on this computer
      await desktopShell.open('shell', windowsWindowKeepingOwnKey(OWN_SERVER_HERE, true))
      // AND: the native side hands the builder no AI, so the builder names none
      await emitBuilderFrame(page, { ...ATELIER_READY, provider: null, endpoint: null })
      await expect(page.getByTestId(ID.panel)).toBeVisible()

      // THEN: the line above the box says an AI on this computer is not available on Windows yet
      const line = page.getByTestId(SCREEN.modelProgress)
      await expect(line).toHaveAttribute('data-phase', 'failed')
      await expect(line).toContainText(LOCAL_AI_REFUSED)
      // AND: the box is open
      await page.getByTestId(ID.input).fill('Add a due date to the invoices')
      await expect(page.getByTestId(ID.send)).toBeEnabled()

      // WHEN: the person sends it, and the builder, holding no AI, refuses it
      await page.getByTestId(ID.send).click()
      await expect
        .poll(async () => commandsOf(await desktopShell.ipcCalls()))
        .toContain('builder_send')
      await emitBuilderFrame(page, {
        v: 1,
        type: 'error',
        turnId: TURN,
        code: 'no-provider',
        text: BUILDER_NO_PROVIDER,
      })

      // THEN: the refusal reads the same sentence, never the builder's own
      const refusal = page.getByTestId(ID.error).last()
      await expect(refusal).toContainText(LOCAL_AI_REFUSED)
      await expect(refusal).not.toContainText(BUILDER_NO_PROVIDER)

      // WHEN: a message is refused by the builder itself, which cannot name who answers locally
      await page.getByTestId(ID.input).fill('Show the invoices by client')
      await page.getByTestId(ID.send).click()
      await emitBuilderFrame(page, {
        v: 1,
        type: 'error',
        turnId: TURN,
        code: 'endpoint-untrusted',
        text: BUILDER_UNCHECKED,
      })

      // THEN: it reads the same sentence too: the message reached no AI
      const second = page.getByTestId(ID.error).last()
      await expect(second).toContainText(LOCAL_AI_REFUSED)
      await expect(second).not.toContainText(BUILDER_UNCHECKED)

      // WHEN: the person opens Settings
      await page.getByTestId(SCREEN.openSettings).click()

      // THEN: the AI row says it too, never that it is the person's own account
      const ai = page.getByTestId(SCREEN.ai)
      await expect(ai).toContainText(LOCAL_AI_REFUSED)
      await expect(ai).not.toContainText('Your OpenAI-compatible account')
      // AND: the window kept no other choice on its own
      expect(await keptChoices(desktopShell.ipcCalls)).toBe(0)

      // GIVEN: a window on Windows keeping the person's own account at an address elsewhere
      await desktopShell.open('shell', windowsWindowKeepingOwnKey(OWN_SERVER_ELSEWHERE, false))
      await emitBuilderFrame(page, { ...ATELIER_READY, provider: null, endpoint: null })
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      // AND: the shell says the kept choice is the person's own account, not on this computer
      await emitShellEvent(page, 'ai-choice:changed', {
        choice: { kind: OWN_SERVER_ELSEWHERE.kind, model: OWN_SERVER_ELSEWHERE.model },
        onThisComputer: false,
      })
      // THEN: Settings names the person's own account, as before (the positive control)
      await page.getByTestId(SCREEN.openSettings).click()
      await expect(page.getByTestId(SCREEN.ai)).toContainText('Your OpenAI-compatible account')
      await expect(page.getByTestId(SCREEN.ai)).not.toContainText(LOCAL_AI_REFUSED)

      // WHEN: the shell says the kept choice changed to the person's own server on this computer
      await emitShellEvent(page, 'ai-choice:changed', {
        choice: { kind: OWN_SERVER_HERE.kind, model: OWN_SERVER_HERE.model },
        onThisComputer: true,
      })

      // THEN: Settings says an AI on this computer is not available on Windows yet
      await expect(page.getByTestId(SCREEN.ai)).toContainText(LOCAL_AI_REFUSED)

      // GIVEN: the first window, in French
      await page.addInitScript(() =>
        Object.defineProperty(navigator, 'languages', { get: () => ['fr-FR', 'fr'] })
      )
      await desktopShell.open('shell', windowsWindowKeepingOwnKey(OWN_SERVER_HERE, true))
      await emitBuilderFrame(page, {
        ...ATELIER_READY,
        locale: 'fr',
        provider: null,
        endpoint: null,
      })

      // THEN: the line says it in French
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
      await expect(page.getByTestId(SCREEN.modelProgress)).toContainText(LOCAL_AI_REFUSED_FR)
    }
  )

  test(
    'APP-DESKTOP-CHOOSE-PROVIDER-017: should recommend the own key, then Sovrium Cloud AI, under the heading, offer the own key first, and label the local choice private and safe, best for small changes',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      const doors = [
        { door: 'Ollama', fixture: FIRST_LAUNCH, body: CHOICE_WORDS.en.ollamaBody },
        {
          door: 'Sovrium’s own model',
          fixture: {
            responses: { ...FIRST_LAUNCH.responses, own_runtime_status: OWN_RUNTIME_OFFERED },
          },
          body: CHOICE_WORDS.en.ownBody,
        },
      ] as const
      for (const { door, fixture, body } of doors) {
        // GIVEN: a first launch, the local choice through Ollama, then through Sovrium's own model
        await desktopShell.open('shell', fixture)

        // WHEN: the AI choice opens
        await reachAiChoice(page)

        // THEN: the heading, then one line recommending the own key, then Sovrium Cloud AI,
        // then the own key, on this computer and Sovrium Cloud AI, in that order
        const step = page.getByTestId(SCREEN.aiChoice)
        const words = CHOICE_WORDS.en
        expectReadInOrder(await step.innerText(), [
          words.title,
          RECOMMENDATION,
          words.ownKey,
          words.local,
          LOCAL_LABEL,
          body,
          words.cloud,
        ])
        // AND: the local choice's second line is its label, above its body
        expectReadInOrder(await step.getByTestId(SCREEN.aiLocal).innerText(), [
          words.local,
          LOCAL_LABEL,
          body,
        ])
        // AND: the recommendation is said once, never as a badge on the own key
        await expect(step.getByText(RECOMMENDATION, { exact: true }), door).toHaveCount(1)
        await expect(step.getByTestId(SCREEN.aiOwnKey)).not.toContainText(RECOMMENDATION)
        // AND: nothing is chosen for the person, Sovrium Cloud AI least of all
        await expect(step.getByTestId(SCREEN.aiCloud)).toHaveAttribute('aria-disabled', 'true')
        await expectNothingPreselected(page)
      }

      // GIVEN: the studio's window, its Settings open
      await desktopShell.open('shell', STUDIO_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      await page.getByTestId(SCREEN.openSettings).click()

      // WHEN: the person chooses Change on the AI in use
      await page.getByTestId(SCREEN.ai).click()

      // THEN: the same choice reads in the same order, with the same two lines
      const words = CHOICE_WORDS.en
      expectReadInOrder(await page.getByTestId(SCREEN.aiChoice).innerText(), [
        words.title,
        RECOMMENDATION,
        words.ownKey,
        words.local,
        LOCAL_LABEL,
        words.ollamaBody,
        words.cloud,
      ])
      await expectNothingPreselected(page)

      // GIVEN: a first launch in French
      await page.addInitScript(() =>
        Object.defineProperty(navigator, 'languages', { get: () => ['fr-FR', 'fr'] })
      )
      await desktopShell.open('shell', FIRST_LAUNCH)

      // WHEN: the AI choice opens
      await reachAiChoice(page)

      // THEN: the same order and the same two lines, in French
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
      const fr = CHOICE_WORDS.fr
      expectReadInOrder(await page.getByTestId(SCREEN.aiChoice).innerText(), [
        fr.title,
        RECOMMENDATION_FR,
        fr.ownKey,
        fr.local,
        LOCAL_LABEL_FR,
        fr.ollamaBody,
        fr.cloud,
      ])
    }
  )

  test(
    'APP-DESKTOP-CHOOSE-PROVIDER-018: should put the Windows line second, where the local choice stands elsewhere, without the local label, and keep the recommendation',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a first launch on Windows
      await desktopShell.open('shell', WINDOWS_FIRST_LAUNCH)

      // WHEN: the AI choice opens
      await reachAiChoice(page)

      // THEN: the heading, the recommendation, the own key, the Windows line, then Sovrium Cloud AI
      const step = page.getByTestId(SCREEN.aiChoice)
      const words = CHOICE_WORDS.en
      expectReadInOrder(await step.innerText(), [
        words.title,
        RECOMMENDATION,
        words.ownKey,
        NO_LOCAL_AI,
        words.cloud,
      ])
      // AND: no local choice, so no local label
      await expect(step).not.toContainText(LOCAL_LABEL)
      await expect(step.getByTestId(SCREEN.aiLocal)).toHaveCount(0)

      // GIVEN: the same Windows computer, in French
      await page.addInitScript(() =>
        Object.defineProperty(navigator, 'languages', { get: () => ['fr-FR', 'fr'] })
      )
      await desktopShell.open('shell', WINDOWS_FIRST_LAUNCH)

      // WHEN: the AI choice opens
      await reachAiChoice(page)

      // THEN: the same order in French, and no local label
      const fr = CHOICE_WORDS.fr
      const frStep = page.getByTestId(SCREEN.aiChoice)
      expectReadInOrder(await frStep.innerText(), [
        fr.title,
        RECOMMENDATION_FR,
        fr.ownKey,
        NO_LOCAL_AI_FR,
        fr.cloud,
      ])
      await expect(frStep).not.toContainText(LOCAL_LABEL_FR)
    }
  )

  test(
    'APP-DESKTOP-CHOOSE-PROVIDER-019: should never recommend another AI, label the local model or show its score in the chat, the line above the box or a refusal',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window on the local model, whose score is published
      await desktopShell.open('shell', {
        responses: {
          ...STUDIO_WINDOW.responses,
          machine_facts: {
            ...machineFacts(16),
            measuredScores: [HANDED_MEASURED_SCORE],
          },
        },
      })
      await emitBuilderFrame(page, ATELIER_READY)
      await expect(page.getByTestId(ID.panel)).toBeVisible()

      // WHEN: a message is answered
      await page.getByTestId(ID.input).fill('Add a due date to the invoices')
      await page.getByTestId(ID.send).click()
      await expect
        .poll(async () => commandsOf(await desktopShell.ipcCalls()))
        .toContain('builder_send')
      await emitBuilderFrame(page, {
        v: 1,
        type: 'content',
        turnId: TURN,
        text: 'The invoices now have a due date, 30 days after they are sent.',
      })
      await emitBuilderFrame(page, { v: 1, type: 'done', turnId: TURN })
      // AND: another is refused
      await page.getByTestId(ID.input).fill('Send the overdue invoices a reminder every Monday')
      await page.getByTestId(ID.send).click()
      await emitBuilderFrame(page, {
        v: 1,
        type: 'error',
        turnId: TURN,
        code: 'no-provider',
        text: BUILDER_NO_PROVIDER,
      })
      await expect(page.getByTestId(ID.error).last()).toBeVisible()

      // THEN: nothing in the window recommends another AI, labels the local model or shows its score
      const conversation = await page.locator('body').innerText()
      expect(conversation).not.toContain(RECOMMENDATION)
      expect(conversation).not.toContain(LOCAL_LABEL)
      expect(conversation).not.toMatch(MEASURED_SCORE)
      expect(conversation).not.toMatch(/stronger|more capable|plus puissante/i)

      // WHEN: the person opens Settings in that same window
      await page.getByTestId(SCREEN.openSettings).click()

      // THEN: the recommendation is there, where the AI is chosen: its absence above is not that of
      // words this window lacks
      await expect(page.getByTestId(SCREEN.settingsSovriumPart)).toContainText(RECOMMENDATION)
    }
  )

  test(
    'APP-DESKTOP-CHOOSE-PROVIDER-REGRESSION: the AI choice offers two doors and the waiting list',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step('APP-DESKTOP-CHOOSE-PROVIDER-001: two choices, Cloud AI available soon', async () => {
        await desktopShell.open('shell', FIRST_LAUNCH)
        await reachAiChoice(page)
        const cloud = page.getByTestId(SCREEN.aiCloud)
        await expect(cloud).toHaveAttribute('aria-disabled', 'true')
        await expect(cloud.getByText(CLOUD_AI_SOON, { exact: true })).toBeVisible()
      })

      await test.step('APP-DESKTOP-CHOOSE-PROVIDER-004: the waiting list opens in the browser', async () => {
        await page.getByTestId(SCREEN.aiCloudWaitlist).click()
        await expect
          .poll(async () => (await desktopShell.ipcCalls()).map((call) => call.cmd))
          .toContain('open_external')
      })

      await test.step('APP-DESKTOP-CHOOSE-PROVIDER-002: the own key goes to the native side once, with no address', async () => {
        await desktopShell.open('shell', FIRST_LAUNCH)
        await reachAiChoice(page)
        await enterOwnKey(page, 'anthropic')
        await page.getByTestId(SCREEN.ownKeySave).click()
        const payload = (await payloadOf(desktopShell.ipcCalls, 'ai_choice_write')) as {
          readonly choice: Readonly<Record<string, unknown>>
        }
        expect(payload).toMatchObject({
          choice: { kind: 'anthropic', model: 'claude-sonnet-5-6' },
          apiKey: STUDIO_KEY,
        })
        expect(payload.choice).not.toHaveProperty('baseUrl')
      })

      await test.step('APP-DESKTOP-CHOOSE-PROVIDER-010: another service asks its address and model', async () => {
        await desktopShell.open('shell', FIRST_LAUNCH)
        await reachAiChoice(page)
        await enterOwnKey(page, 'anthropic')
        const form = page.getByTestId(SCREEN.ownKeyForm)
        await expect(form.getByTestId(SCREEN.ownKeyBaseUrl)).toHaveCount(0)
        await form.getByTestId(SCREEN.ownKeyService).selectOption('openai-compatible')
        await form.getByTestId(SCREEN.ownKeyBaseUrl).fill('https://ai.atelier-lune.example/v1')
        await form.getByTestId(SCREEN.ownKeyModel).fill('atelier-assistant')
        await form.getByTestId(SCREEN.ownKeyInput).fill(STUDIO_KEY)
        await page.getByTestId(SCREEN.ownKeySave).click()
        expect(await payloadOf(desktopShell.ipcCalls, 'ai_choice_write')).toMatchObject({
          choice: {
            kind: 'openai-compatible',
            model: 'atelier-assistant',
            baseUrl: 'https://ai.atelier-lune.example/v1',
          },
        })
      })

      await test.step('APP-DESKTOP-CHOOSE-PROVIDER-011: Settings opens the same AI choice and makes no app', async () => {
        await desktopShell.open('shell', STUDIO_WINDOW)
        await emitBuilderFrame(page, ATELIER_READY)
        await page.getByTestId(SCREEN.openSettings).click()
        await page.getByTestId(SCREEN.ai).click()
        await expect(page.getByTestId(SCREEN.aiCloud)).toHaveAttribute('aria-disabled', 'true')
        await enterOwnKey(page, 'mistral')
        await page.getByTestId(SCREEN.ownKeySave).click()
        expect(await payloadOf(desktopShell.ipcCalls, 'ai_choice_write')).toMatchObject({
          choice: { kind: 'mistral' },
        })
        expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('app_create')
      })

      await test.step('APP-DESKTOP-CHOOSE-PROVIDER-014: Settings says a local AI kept on Windows is not available there, and keeps it', async () => {
        for (const kept of KEPT_LOCALLY) {
          await desktopShell.open('shell', windowsWindowKeeping(kept.choice))
          await emitBuilderFrame(page, { ...ATELIER_READY, provider: null, endpoint: null })
          await expect(page.getByTestId(ID.panel)).toBeVisible()
          await page.getByTestId(SCREEN.openSettings).click()
          const ai = page.getByTestId(SCREEN.ai)
          await expect(ai, kept.door).toContainText(LOCAL_AI_REFUSED)
          await expect(ai).not.toContainText('Ministral 3 8B, on this computer')
          expect(await keptChoices(desktopShell.ipcCalls)).toBe(0)
          expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('ai_key_forget')
        }
      })

      await test.step('APP-DESKTOP-CHOOSE-PROVIDER-013: on Windows the line and every refusal say a local AI is not available there', async () => {
        for (const kept of KEPT_LOCALLY) {
          await desktopShell.open('shell', windowsWindowKeeping(kept.choice))
          await emitBuilderFrame(page, { ...ATELIER_READY, provider: null, endpoint: null })
          await expect(page.getByTestId(ID.panel)).toBeVisible()
          const line = page.getByTestId(SCREEN.modelProgress)
          await expect(line).toHaveAttribute('data-phase', 'failed')
          await expect(line, kept.door).toContainText(LOCAL_AI_REFUSED)
          await page.getByTestId(ID.input).fill('Add a due date to the invoices')
          await expect(page.getByTestId(ID.send)).toBeEnabled()
          await page.getByTestId(ID.send).click()
          await expect
            .poll(async () => commandsOf(await desktopShell.ipcCalls()))
            .toContain('builder_send')
          await emitBuilderFrame(page, {
            v: 1,
            type: 'error',
            turnId: TURN,
            code: 'no-provider',
            text: BUILDER_NO_PROVIDER,
          })
          await expect(page.getByTestId(ID.error).last()).toContainText(LOCAL_AI_REFUSED)
          await page.getByTestId(ID.input).fill('Show the invoices by client')
          await page.getByTestId(ID.send).click()
          await emitBuilderFrame(page, {
            v: 1,
            type: 'error',
            turnId: TURN,
            code: 'endpoint-untrusted',
            text: BUILDER_UNCHECKED,
          })
          const second = page.getByTestId(ID.error).last()
          await expect(second).toContainText(LOCAL_AI_REFUSED)
          await expect(second).not.toContainText(BUILDER_UNCHECKED)
          expect(await keptChoices(desktopShell.ipcCalls)).toBe(0)
        }
        await desktopShell.open('shell', windowsWindowKeeping(KEPT_LOCALLY[0].choice))
        await emitBuilderFrame(page, {
          ...ATELIER_READY,
          locale: 'fr',
          provider: null,
          endpoint: null,
        })
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        await expect(page.getByTestId(SCREEN.modelProgress)).toContainText(LOCAL_AI_REFUSED_FR)
      })

      await test.step('APP-DESKTOP-CHOOSE-PROVIDER-015: a window with no AI kept on Windows shows the card’s Windows words, and no model', async () => {
        await desktopShell.open('shell', WINDOWS_WINDOW_WITH_NO_AI)
        await emitBuilderFrame(page, { ...ATELIER_READY, provider: null, endpoint: null })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        const card = page.getByTestId(SCREEN.modelTooSmall)
        await expect(card).toContainText(NO_LOCAL_AI_TITLE)
        await expect(card).toContainText(USE_AN_ACCOUNT)
        await expect(card.getByTestId(SCREEN.aiOwnKey)).toContainText('Use my own account')
        await expect(page.getByTestId(SCREEN.modelProposal)).toHaveCount(0)
        await expect(page.getByTestId(USE_OLLAMA)).toHaveCount(0)
        const commands = commandsOf(await desktopShell.ipcCalls())
        expect(commands).not.toContain('local_model_pull')
        expect(commands).not.toContain('own_model_install')
        await desktopShell.open('shell', WINDOWS_WINDOW_WITH_NO_AI)
        await emitBuilderFrame(page, {
          ...ATELIER_READY,
          locale: 'fr',
          provider: null,
          endpoint: null,
        })
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        const carte = page.getByTestId(SCREEN.modelTooSmall)
        await expect(carte).toContainText(NO_LOCAL_AI_TITLE_FR)
        await expect(carte).toContainText(USE_AN_ACCOUNT_FR)
      })

      await test.step('APP-DESKTOP-CHOOSE-PROVIDER-016: on Windows the person’s own server on this computer reads as a local AI not available there', async () => {
        await desktopShell.open('shell', windowsWindowKeepingOwnKey(OWN_SERVER_HERE, true))
        await emitBuilderFrame(page, { ...ATELIER_READY, provider: null, endpoint: null })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        const line = page.getByTestId(SCREEN.modelProgress)
        await expect(line).toHaveAttribute('data-phase', 'failed')
        await expect(line).toContainText(LOCAL_AI_REFUSED)
        await page.getByTestId(ID.input).fill('Add a due date to the invoices')
        await expect(page.getByTestId(ID.send)).toBeEnabled()
        await page.getByTestId(ID.send).click()
        await expect
          .poll(async () => commandsOf(await desktopShell.ipcCalls()))
          .toContain('builder_send')
        await emitBuilderFrame(page, {
          v: 1,
          type: 'error',
          turnId: TURN,
          code: 'no-provider',
          text: BUILDER_NO_PROVIDER,
        })
        const refusal = page.getByTestId(ID.error).last()
        await expect(refusal).toContainText(LOCAL_AI_REFUSED)
        await expect(refusal).not.toContainText(BUILDER_NO_PROVIDER)
        await page.getByTestId(ID.input).fill('Show the invoices by client')
        await page.getByTestId(ID.send).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'error',
          turnId: TURN,
          code: 'endpoint-untrusted',
          text: BUILDER_UNCHECKED,
        })
        const second = page.getByTestId(ID.error).last()
        await expect(second).toContainText(LOCAL_AI_REFUSED)
        await expect(second).not.toContainText(BUILDER_UNCHECKED)
        await page.getByTestId(SCREEN.openSettings).click()
        const ai = page.getByTestId(SCREEN.ai)
        await expect(ai).toContainText(LOCAL_AI_REFUSED)
        await expect(ai).not.toContainText('Your OpenAI-compatible account')
        expect(await keptChoices(desktopShell.ipcCalls)).toBe(0)
        await desktopShell.open('shell', windowsWindowKeepingOwnKey(OWN_SERVER_ELSEWHERE, false))
        await emitBuilderFrame(page, { ...ATELIER_READY, provider: null, endpoint: null })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await emitShellEvent(page, 'ai-choice:changed', {
          choice: { kind: OWN_SERVER_ELSEWHERE.kind, model: OWN_SERVER_ELSEWHERE.model },
          onThisComputer: false,
        })
        await page.getByTestId(SCREEN.openSettings).click()
        await expect(page.getByTestId(SCREEN.ai)).toContainText('Your OpenAI-compatible account')
        await expect(page.getByTestId(SCREEN.ai)).not.toContainText(LOCAL_AI_REFUSED)
        await emitShellEvent(page, 'ai-choice:changed', {
          choice: { kind: OWN_SERVER_HERE.kind, model: OWN_SERVER_HERE.model },
          onThisComputer: true,
        })
        await expect(page.getByTestId(SCREEN.ai)).toContainText(LOCAL_AI_REFUSED)
        // French is read from the builder's locale here: step 012 alone sets a French computer.
        await desktopShell.open('shell', windowsWindowKeepingOwnKey(OWN_SERVER_HERE, true))
        await emitBuilderFrame(page, {
          ...ATELIER_READY,
          locale: 'fr',
          provider: null,
          endpoint: null,
        })
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        await expect(page.getByTestId(SCREEN.modelProgress)).toContainText(LOCAL_AI_REFUSED_FR)
      })

      await test.step('APP-DESKTOP-CHOOSE-PROVIDER-019: the chat, the line above the box and a refusal never recommend another AI, label the local model or show its score', async () => {
        await desktopShell.open('shell', {
          responses: {
            ...STUDIO_WINDOW.responses,
            machine_facts: {
              ...machineFacts(16),
              measuredScores: [HANDED_MEASURED_SCORE],
            },
          },
        })
        await emitBuilderFrame(page, ATELIER_READY)
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await page.getByTestId(ID.input).fill('Add a due date to the invoices')
        await page.getByTestId(ID.send).click()
        await expect
          .poll(async () => commandsOf(await desktopShell.ipcCalls()))
          .toContain('builder_send')
        await emitBuilderFrame(page, {
          v: 1,
          type: 'content',
          turnId: TURN,
          text: 'The invoices now have a due date, 30 days after they are sent.',
        })
        await emitBuilderFrame(page, { v: 1, type: 'done', turnId: TURN })
        await page.getByTestId(ID.input).fill('Send the overdue invoices a reminder every Monday')
        await page.getByTestId(ID.send).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'error',
          turnId: TURN,
          code: 'no-provider',
          text: BUILDER_NO_PROVIDER,
        })
        await expect(page.getByTestId(ID.error).last()).toBeVisible()
        const conversation = await page.locator('body').innerText()
        expect(conversation).not.toContain(RECOMMENDATION)
        expect(conversation).not.toContain(LOCAL_LABEL)
        expect(conversation).not.toMatch(MEASURED_SCORE)
        expect(conversation).not.toMatch(/stronger|more capable|plus puissante/i)
        await page.getByTestId(SCREEN.openSettings).click()
        await expect(page.getByTestId(SCREEN.settingsSovriumPart)).toContainText(RECOMMENDATION)
      })

      await test.step('APP-DESKTOP-CHOOSE-PROVIDER-017: the recommendation under the heading, the own key first, the local choice labelled, nothing preselected', async () => {
        const words = CHOICE_WORDS.en
        for (const { fixture, body } of [
          { fixture: FIRST_LAUNCH, body: words.ollamaBody },
          {
            fixture: {
              responses: { ...FIRST_LAUNCH.responses, own_runtime_status: OWN_RUNTIME_OFFERED },
            },
            body: words.ownBody,
          },
        ]) {
          await desktopShell.open('shell', fixture)
          await reachAiChoice(page)
          const step = page.getByTestId(SCREEN.aiChoice)
          expectReadInOrder(await step.innerText(), [
            words.title,
            RECOMMENDATION,
            words.ownKey,
            words.local,
            LOCAL_LABEL,
            body,
            words.cloud,
          ])
          await expect(step.getByText(RECOMMENDATION, { exact: true })).toHaveCount(1)
          await expect(step.getByTestId(SCREEN.aiOwnKey)).not.toContainText(RECOMMENDATION)
          await expect(step.getByTestId(SCREEN.aiCloud)).toHaveAttribute('aria-disabled', 'true')
          await expectNothingPreselected(page)
        }
        await desktopShell.open('shell', STUDIO_WINDOW)
        await emitBuilderFrame(page, ATELIER_READY)
        await page.getByTestId(SCREEN.openSettings).click()
        await page.getByTestId(SCREEN.ai).click()
        expectReadInOrder(await page.getByTestId(SCREEN.aiChoice).innerText(), [
          words.title,
          RECOMMENDATION,
          words.ownKey,
          words.local,
          LOCAL_LABEL,
          words.ollamaBody,
          words.cloud,
        ])
        await expectNothingPreselected(page)
      })

      await test.step('APP-DESKTOP-CHOOSE-PROVIDER-018: on Windows the line stands second, without the local label, under the recommendation', async () => {
        await desktopShell.open('shell', WINDOWS_FIRST_LAUNCH)
        await reachAiChoice(page)
        const step = page.getByTestId(SCREEN.aiChoice)
        const words = CHOICE_WORDS.en
        expectReadInOrder(await step.innerText(), [
          words.title,
          RECOMMENDATION,
          words.ownKey,
          NO_LOCAL_AI,
          words.cloud,
        ])
        await expect(step).not.toContainText(LOCAL_LABEL)
        await expect(step.getByTestId(SCREEN.aiLocal)).toHaveCount(0)
      })

      await test.step('APP-DESKTOP-CHOOSE-PROVIDER-012: on Windows the door on this computer is never drawn, one line says why', async () => {
        // The page is watched, then reads a French computer, from here on: the steps after it are French.
        await watchLocalDoor(page)
        await desktopShell.open('shell', WINDOWS_FIRST_LAUNCH)
        await reachAiChoice(page)
        await expect
          .poll(async () => commandsOf(await desktopShell.ipcCalls()))
          .toContain('machine_facts')
        const step = page.getByTestId(SCREEN.aiChoice)
        await expect(step).toContainText(NO_LOCAL_AI)
        await expect(step.getByRole('button', { name: NO_LOCAL_AI })).toHaveCount(0)
        await expect(step.getByTestId(SCREEN.aiLocal)).toHaveCount(0)
        await expect(step.getByTestId(SCREEN.aiOwnKey)).toBeEnabled()
        await expect(step.getByTestId(SCREEN.aiCloud)).toHaveAttribute('aria-disabled', 'true')
        expect(await localDoorWasDrawn(page)).toBe(false)
        await page.addInitScript(() =>
          Object.defineProperty(navigator, 'languages', { get: () => ['fr-FR', 'fr'] })
        )
        await desktopShell.open('shell', WINDOWS_FIRST_LAUNCH)
        await reachAiChoice(page)
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        await expect(page.getByTestId(SCREEN.aiChoice)).toContainText(NO_LOCAL_AI_FR)
        await expect(page.getByTestId(SCREEN.aiLocal)).toHaveCount(0)
        expect(await localDoorWasDrawn(page)).toBe(false)
      })

      await test.step('APP-DESKTOP-CHOOSE-PROVIDER-017: on a French computer, the same order and the same two lines', async () => {
        await desktopShell.open('shell', FIRST_LAUNCH)
        await reachAiChoice(page)
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        const fr = CHOICE_WORDS.fr
        expectReadInOrder(await page.getByTestId(SCREEN.aiChoice).innerText(), [
          fr.title,
          RECOMMENDATION_FR,
          fr.ownKey,
          fr.local,
          LOCAL_LABEL_FR,
          fr.ollamaBody,
          fr.cloud,
        ])
      })

      await test.step('APP-DESKTOP-CHOOSE-PROVIDER-001: on that French computer, Cloud AI available soon', async () => {
        // The AI choice the step before opened: no other boot.
        const cloud = page.getByTestId(SCREEN.aiCloud)
        await expect(cloud).toHaveAttribute('aria-disabled', 'true')
        await expect(cloud.getByText(CLOUD_AI_SOON_FR, { exact: true })).toBeVisible()
      })

      await test.step('APP-DESKTOP-CHOOSE-PROVIDER-018: on a French Windows computer, the same order, no local label', async () => {
        await desktopShell.open('shell', WINDOWS_FIRST_LAUNCH)
        await reachAiChoice(page)
        const fr = CHOICE_WORDS.fr
        const frStep = page.getByTestId(SCREEN.aiChoice)
        expectReadInOrder(await frStep.innerText(), [
          fr.title,
          RECOMMENDATION_FR,
          fr.ownKey,
          NO_LOCAL_AI_FR,
          fr.cloud,
        ])
        await expect(frStep).not.toContainText(LOCAL_LABEL_FR)
      })
    }
  )
})
