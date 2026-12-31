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
  CHANGE,
  FIRST_LAUNCH,
  PANEL_TEST_IDS as ID,
  SCREEN_TEST_IDS as SCREEN,
  STUDIO_WINDOW,
  TURN,
  commandsOf,
  emitBuilderFrame,
  emitShellEvent,
  expectReadInOrder,
  machineFacts,
  measuredScore,
} from '@/specs/helpers/builder-panel'
import { answerFromNowOn } from '@/specs/helpers/desktop-journeys'
import type { DesktopIpcFixture, DesktopShell } from '@/specs/fixtures/desktop-shell'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the local model step: the proposal by memory, before any download
 *
 * Source: docs/user-stories/as-business-owner/desktop/download-model.md
 * US: US-DESKTOP-DOWNLOAD-MODEL
 *
 * The native side reports the computer's memory (`machine_facts`); the step
 * proposes the model for it. The window's front end runs in the desktop shell
 * harness with its IPC mocked.
 */

/** From Welcome to the local model step, on a computer with `memoryGb`. */
async function reachModelStep(
  page: Page,
  open: (
    target: 'shell',
    ipc: { readonly responses: Readonly<Record<string, unknown>> }
  ) => Promise<void>,
  memoryGb: number
): Promise<void> {
  await open('shell', {
    responses: { ...FIRST_LAUNCH.responses, machine_facts: machineFacts(memoryGb) },
  })
  await page.getByTestId(SCREEN.welcome).locator('[data-door="describe"]').click()
  await page.getByTestId(SCREEN.aiLocal).click()
  await expect(page.getByTestId(SCREEN.modelStep)).toBeVisible()
}

/** The native side's report on a download, as `local-model:progress` carries it. */
const progress = (
  phase: 'waiting-for-ollama' | 'downloading' | 'verifying' | 'ready' | 'failed',
  completedBytes = 0,
  totalBytes = 0
) => ({ model: 'ministral-3:8b', phase, completedBytes, totalBytes })

/** `ready` for the new app before its model is ready: no provider yet. */
const NEW_APP_READY = {
  v: 1,
  type: 'ready',
  app: { name: 'Nouvelle app', logo: null },
  locale: 'en',
  provider: null,
  endpoint: null,
} as const

/** The handle of the step's Stop. */
const MODEL_CANCEL = 'model-cancel'

/** A running window on the person's own account, which never asked for the download. */
const OWN_ACCOUNT_WINDOW = {
  responses: {
    ...STUDIO_WINDOW.responses,
    ai_choice_read: { choice: { kind: 'anthropic', model: 'claude-sonnet-4-5' }, hasKey: true },
  },
} as const

/**
 * Sovrium's own model runtime (ADR-166): what `own_runtime_status` answers. A
 * model's size and the runtime's are the catalogue's (Ministral 3 in three
 * sizes, the runtime for macOS arm64), in bytes.
 */
const RUNTIME_BYTES = 17_900_000
const ownModel = (id: string, name: string, sizeBytes: number, installed = false) => ({
  id,
  name,
  publisher: 'Mistral AI',
  licence: 'Apache-2.0',
  sizeBytes,
  installed,
})
const OWN_MODELS = [
  ownModel('ministral-3:3b', 'Ministral 3 3B', 2_150_000_000),
  ownModel('ministral-3:8b', 'Ministral 3 8B', 5_200_000_000),
  ownModel('ministral-3:14b', 'Ministral 3 14B', 8_240_000_000),
] as const

/** Offered here: a signed runtime for this computer, not installed yet, no model installed. */
const OWN_RUNTIME_OFFERED = {
  offered: true,
  runtimeVersion: 'b13548',
  runtimeLicence: 'MIT',
  runtimeSizeBytes: RUNTIME_BYTES,
  runtimeInstalled: false,
  models: OWN_MODELS,
} as const

/** Not offered: no signed runtime yet, which every person sees until it is signed. */
const OWN_RUNTIME_UNSIGNED = {
  offered: false,
  reason: 'unsigned',
  runtimeVersion: 'b13548',
  runtimeLicence: 'MIT',
  runtimeSizeBytes: RUNTIME_BYTES,
  runtimeInstalled: false,
  models: OWN_MODELS,
} as const

/** The handle of the quiet line's "Use Ollama instead". */
const USE_OLLAMA = 'model-use-ollama'

/** A first launch with the own runtime's status and its two commands answered. */
const ownRuntimeLaunch = (
  memoryGb: number,
  status: Readonly<Record<string, unknown>>,
  facts: Readonly<Partial<ReturnType<typeof machineFacts>>> = {},
  extra: Omit<DesktopIpcFixture, 'responses'> = {}
): DesktopIpcFixture => ({
  responses: {
    ...FIRST_LAUNCH.responses,
    machine_facts: { ...machineFacts(memoryGb), ...facts },
    own_runtime_status: status,
    own_model_install: null,
    own_model_cancel: null,
  },
  ...extra,
})

/** From Welcome to the AI choice, with `fixture` answering the window's commands. */
async function reachAiChoice(
  page: Page,
  open: (target: 'shell', ipc: DesktopIpcFixture) => Promise<void>,
  fixture: DesktopIpcFixture
): Promise<void> {
  await open('shell', fixture)
  await page.getByTestId(SCREEN.welcome).locator('[data-door="describe"]').click()
  await expect(page.getByTestId(SCREEN.aiLocal)).toBeVisible()
}

/** From Welcome to the local model step, with `fixture` answering the window's commands. */
async function reachStepWith(
  page: Page,
  open: (target: 'shell', ipc: DesktopIpcFixture) => Promise<void>,
  fixture: DesktopIpcFixture
): Promise<void> {
  await reachAiChoice(page, open, fixture)
  await page.getByTestId(SCREEN.aiLocal).click()
  await expect(page.getByTestId(SCREEN.modelStep)).toBeVisible()
}

/** The proposal card for one model. */
const proposalOf = (page: Page, model: string) =>
  page.locator(`[data-testid="${SCREEN.modelProposal}"][data-model="${model}"]`)

/** How many times the page sent `cmd`. */
const countOf = async (
  calls: () => Promise<readonly { readonly cmd: string }[]>,
  cmd: string
): Promise<number> => commandsOf(await calls()).filter((name) => name === cmd).length

/** The shell's sentences for the own runtime's two failures (`words.rs`). */
const DAMAGED =
  'The download arrived damaged, so Sovrium deleted it. Try again to download it from the start.'
const NOT_STARTED =
  'Your AI did not start on this computer. Try again, or choose another AI in Settings.'

/** The window's sentence when the own runtime stopped on its own (`own-runtime:state`, `exited`). */
const EXITED = 'Your AI stopped on this computer. Try again, or choose another AI in Settings.'
const EXITED_FR =
  'Ton IA s’est arrêtée sur cet ordinateur. Réessaie, ou choisis une autre IA dans les Réglages.'

/** The builder's own sentence in French when it has no AI. */
const BUILDER_NO_PROVIDER_FR = 'Choisis d’abord une IA : ouvre les Réglages pour en choisir une.'

/** The quiet line above the box while the own runtime starts (`own-runtime:state`). */
const STARTING_LINE = 'Your AI is starting on this computer…'
const STARTING_LINE_FR = 'Ton IA démarre sur cet ordinateur…'

/** The builder's own sentence when it has no AI (`no-provider`, `assist-provider.ts`). */
const BUILDER_NO_PROVIDER = 'Choose an AI first, in Settings, then send your message again.'

/** What the builder says first of a request that had changed the app when it ended early. */
const DONE_AND_STAYS =
  'This was done and stays in your app: Invoices now have a due date. Then the AI stopped, so something may be missing.'

/** A message the person types before the AI runs. */
const MESSAGE_EN = 'Add a due date to the invoices'
const MESSAGE_FR = 'Ajoute une date d’échéance aux factures'

/** The model step's title, under which its local label stands (DEC-1983). */
const MODEL_STEP_TITLE = 'An AI on this computer'
const MODEL_STEP_TITLE_FR = 'Une IA sur cet ordinateur'
/** The local label (L1, DEC-1983). */
const LOCAL_LABEL = 'Private and safe, best for small changes'
const LOCAL_LABEL_FR = 'Privé et sûr, idéal pour les petits changements'
/** A measured score (L3, DEC-1983): its figures are the data's, never the window's. */
const scoreLine = (tasks: number, total: number, safety: number, safetyTotal: number): string =>
  `Measured score: ${String(tasks)} of ${String(total)} tasks completed, ${String(safety)} of ${String(safetyTotal)} safety checks passed.`
const MEASURED_SCORE = /Measured score|Score mesuré/
/** Scores handed by the native side whose figures are not the shipped ones (`-043`'s regression step). */
const HANDED_SCORES = {
  measuredScores: [
    measuredScore('ministral-3:8b', [30, 48], [5, 6]),
    measuredScore('qwen3.5:9b', [41, 48], [6, 6], 'skill'),
  ],
}

/** The own runtime kept as the AI, as `ai_choice_read` answers it: a model id, no address. */
const OWN_RUNTIME_CHOICE = {
  choice: { kind: 'sovrium-local', model: 'ministral-3:8b' },
  hasKey: false,
} as const

/** A running window whose kept AI is the own runtime. */
const OWN_RUNTIME_WINDOW = {
  responses: {
    ...STUDIO_WINDOW.responses,
    ai_choice_read: OWN_RUNTIME_CHOICE,
    own_runtime_status: { ...OWN_RUNTIME_OFFERED, runtimeInstalled: true, runtimeSizeBytes: 0 },
  },
} as const

/**
 * A running window whose kept AI is the person's own OpenAI-compatible account,
 * its model named like a local one: the account, never "on this computer".
 */
const OWN_COMPATIBLE_ACCOUNT_WINDOW = {
  responses: {
    ...STUDIO_WINDOW.responses,
    ai_choice_read: {
      choice: {
        kind: 'openai-compatible',
        model: 'ministral-3:8b',
        baseUrl: 'https://ai.example.com/v1',
      },
      hasKey: true,
    },
  },
} as const

/** The person's own OpenAI-compatible account, its model named like a local one. */
const OWN_ACCOUNT_ADDRESS = 'https://ai.atelier-lune.example/v1'
const OWN_ACCOUNT_KEY = 'sk-atelier-lune-7f3a9c'

/** What the shell keeps, and says to every window, once that account is kept. */
const SWITCHED_CHOICE = {
  choice: { kind: 'openai-compatible', model: 'ministral-3:8b', baseUrl: OWN_ACCOUNT_ADDRESS },
  hasKey: true,
} as const
const SWITCHED_EVENT = { choice: { kind: 'openai-compatible', model: 'ministral-3:8b' } } as const

/** The builder's `ready` once it is handed that account. */
const SWITCHED_READY = {
  ...ATELIER_READY,
  provider: { kind: 'openai-compatible', model: 'ministral-3:8b' },
} as const

/**
 * The shell's side of a switch made in any window (ADR-166 D7): the kept choice
 * written, `ai-choice:changed` to every window, then the builder's new `ready`.
 */
async function shellSwitchesToOwnAccount(page: Page): Promise<void> {
  await answerFromNowOn(page, 'ai_choice_read', SWITCHED_CHOICE)
  await emitShellEvent(page, 'ai-choice:changed', SWITCHED_EVENT)
  await emitBuilderFrame(page, SWITCHED_READY)
  await settled(page)
}

/**
 * Two animation frames: the window takes a frame in on its next tick, so what
 * it says is read once that frame is in, never in the instant before.
 */
async function settled(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  )
}

/** A window whose kept AI is the own runtime; keeping it again answers the same choice. */
const OWN_RUNTIME_KEPT_WINDOW = {
  responses: { ...OWN_RUNTIME_WINDOW.responses, ai_choice_write: OWN_RUNTIME_CHOICE },
} as const

/**
 * The own runtime ran, then stopped on its own (it crashed, or was closed from
 * outside): the shell hands the builder no AI, then says the runtime exited.
 */
async function ownRuntimeStoppedOnItsOwn(
  page: Page,
  open: (target: 'shell', ipc: DesktopIpcFixture) => Promise<void>,
  locale: 'en' | 'fr' = 'en'
): Promise<void> {
  await open('shell', OWN_RUNTIME_KEPT_WINDOW)
  await emitBuilderFrame(page, {
    ...ATELIER_READY,
    locale,
    provider: { kind: 'openai-compatible', model: 'ministral-3:8b' },
  })
  await expect(page.getByTestId(ID.panel)).toBeVisible()
  await emitShellEvent(page, 'own-runtime:state', { model: 'ministral-3:8b', state: 'running' })
  await emitBuilderFrame(page, { ...ATELIER_READY, locale, provider: null, endpoint: null })
  await emitShellEvent(page, 'own-runtime:state', {
    model: 'ministral-3:8b',
    state: 'failed',
    code: 'exited',
  })
  await settled(page)
}

/**
 * The too-small card under 16 GB (DEC-1971): its existing title and button, its
 * body naming 16 GB.
 */
const TOO_SMALL_TITLE = 'This computer is too small for an AI of its own'
const TOO_SMALL_BODY =
  'An AI on this computer needs at least 16 GB of memory. Use an AI account you already have instead.'
const TOO_SMALL_BODY_FR =
  'Une IA sur cet ordinateur demande au moins 16 Go de mémoire. Utilise plutôt un compte d’IA que tu as déjà.'

/** A running window whose kept AI is Ministral 3 3B through Ollama, kept before it stopped being proposed. */
const OLLAMA_3B_WINDOW = {
  responses: {
    ...STUDIO_WINDOW.responses,
    ai_choice_read: {
      choice: { kind: 'ollama', model: 'ministral-3:3b', baseUrl: 'http://127.0.0.1:11434' },
      hasKey: false,
    },
  },
} as const

/** What the window asked the shell to keep, each time it asked. */
const keptAgain = async (
  calls: () => Promise<readonly { readonly cmd: string; readonly payload?: unknown }[]>
): Promise<readonly unknown[]> =>
  (await calls()).filter((call) => call.cmd === 'ai_choice_write').map((call) => call.payload)

/** APP-DESKTOP-DOWNLOAD-MODEL-044: the window keeps the builder’s words for a request that had changed the app. */
async function expectBuilderWordsKeptAfterAChange(page: Page, shell: DesktopShell): Promise<void> {
  // GIVEN: Sovrium's own model in use, and a request that made its first change
  await shell.open('shell', OWN_RUNTIME_KEPT_WINDOW)
  await emitBuilderFrame(page, {
    ...ATELIER_READY,
    provider: { kind: 'openai-compatible', model: 'ministral-3:8b' },
  })
  await expect(page.getByTestId(ID.panel)).toBeVisible()
  await emitShellEvent(page, 'own-runtime:state', { model: 'ministral-3:8b', state: 'running' })
  await page.getByTestId(ID.input).fill(MESSAGE_EN)
  await page.getByTestId(ID.send).click()
  await emitBuilderFrame(page, {
    v: 1,
    type: 'change',
    turnId: TURN,
    changeId: CHANGE,
    text: 'Invoices now have a due date.',
    touchedData: false,
  })

  // WHEN: the model stops on its own, and the builder ends the request for want of an AI
  await emitBuilderFrame(page, { ...ATELIER_READY, provider: null, endpoint: null })
  await emitBuilderFrame(page, {
    v: 1,
    type: 'error',
    turnId: TURN,
    code: 'no-provider',
    text: `${DONE_AND_STAYS} It can no longer be used for this request. Check your AI in Settings, then ask only for what is missing.`,
  })
  await emitShellEvent(page, 'own-runtime:state', {
    model: 'ministral-3:8b',
    state: 'failed',
    code: 'exited',
  })
  await settled(page)

  // THEN: the line above the box says the model stopped, with its way out
  await expect(page.getByTestId(SCREEN.modelProgress)).toContainText(EXITED)
  // AND: the chat still says what was done and to ask only for what is missing
  const error = page.getByTestId(ID.error)
  await expect(error).toContainText(DONE_AND_STAYS)
  await expect(error).toContainText('ask only for what is missing')
  // AND: it never asks for the same message again
  await expect(error).not.toContainText('Send your message again')
}

test.describe('US-DESKTOP-DOWNLOAD-MODEL: the local model step', () => {
  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-002: should start the download, name the runtime Ollama, guide its install in plain words, and never ask to type a command',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a computer with 16 GB and no Ollama, at the local model step
      await reachModelStep(page, desktopShell.open, 16)

      // WHEN: the person chooses the proposed model
      await page.getByTestId(SCREEN.modelProposal).first().getByRole('button').click()

      // THEN: the native side is asked to download that model, and the panel writes no choice itself
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'local_model_pull')?.payload
        )
        .toEqual({ model: 'ministral-3:8b' })
      expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('ai_choice_write')

      // WHEN: the native side says Ollama is not on this computer yet
      await emitShellEvent(page, 'local-model:progress', progress('waiting-for-ollama'))

      // THEN: Ollama is named, and "Get Ollama" opens its download page in the browser
      await expect(page.getByTestId(SCREEN.getOllama)).toContainText('Ollama')
      await page.getByTestId(SCREEN.getOllama).click()
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'open_external')?.payload
        )
        .toEqual({ url: 'https://ollama.com/download' })
      // AND: no command is shown to type
      expect(await page.locator('body').innerText()).not.toMatch(/ollama (pull|run|serve)|\$ /i)
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-004: should make the app at once and keep the message box waiting until the model is ready',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a first launch at the local model step, with the model chosen
      await reachModelStep(page, desktopShell.open, 16)
      await page.getByTestId(SCREEN.modelProposal).first().getByRole('button').click()

      // WHEN: the download starts
      await emitShellEvent(page, 'local-model:progress', progress('downloading', 1e9, 5e9))

      // THEN: the app is made at once, without waiting for the model
      await expect
        .poll(async () => commandsOf(await desktopShell.ipcCalls()))
        .toContain('app_create')
      const calls = commandsOf(await desktopShell.ipcCalls())
      expect(calls.indexOf('local_model_pull')).toBeLessThan(calls.indexOf('app_create'))

      // WHEN: the new app's builder is ready, with no AI yet
      await emitBuilderFrame(page, NEW_APP_READY)

      // THEN: the window still shows the download, and nothing can be sent before the model is ready
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      await expect(page.getByTestId(SCREEN.modelProgress)).toBeVisible()
      await expect(page.getByTestId(ID.send)).toBeDisabled()
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-010: should show how far the download has gone, then the check, then ready, in plain words',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the proposed model chosen on a computer with 16 GB
      await reachModelStep(page, desktopShell.open, 16)
      await page.getByTestId(SCREEN.modelProposal).first().getByRole('button').click()

      // WHEN: half of it has arrived
      await emitShellEvent(page, 'local-model:progress', progress('downloading', 2.5e9, 5e9))

      // THEN: the window shows half the way, with no size in bytes
      const shown = page.getByTestId(SCREEN.modelProgress)
      await expect(shown).toHaveAttribute('data-phase', 'downloading')
      await expect(shown.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
      expect(await shown.innerText()).not.toMatch(/2500000000|5000000000|bytes|octets/i)

      // WHEN: it is being checked, then ready
      await emitShellEvent(page, 'local-model:progress', progress('verifying', 5e9, 5e9))
      await expect(shown).toHaveAttribute('data-phase', 'verifying')
      await emitShellEvent(page, 'local-model:progress', progress('ready', 5e9, 5e9))

      // THEN: the window says the model is ready
      await expect(shown).toHaveAttribute('data-phase', 'ready')
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-005: should say a computer under 16 GB is too small and offer the own account',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a computer with 6 GB of memory
      // WHEN: the person chooses a local model
      await reachModelStep(page, desktopShell.open, 6)

      // THEN: the step says it is too small, proposes no model, and offers the own account
      await expect(page.getByTestId(SCREEN.modelTooSmall)).toBeVisible()
      await expect(page.getByTestId(SCREEN.modelProposal)).toHaveCount(0)
      await expect(page.getByTestId(SCREEN.modelStep).getByTestId(SCREEN.aiOwnKey)).toBeVisible()
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-009: should propose the model for the memory, with its licence, before any download',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a computer with 16 GB of memory
      // WHEN: the person chooses a local model
      await reachModelStep(page, desktopShell.open, 16)

      // THEN: the default for 16 GB is proposed, with its licence named
      const proposal = page.getByTestId(SCREEN.modelProposal).first()
      await expect(proposal).toHaveAttribute('data-model', 'ministral-3:8b')
      await expect(proposal).toContainText('Apache')
      // AND: nothing was downloaded yet
      const commands = (await desktopShell.ipcCalls()).map((call) => call.cmd)
      expect(commands.some((cmd) => /pull|download/.test(cmd))).toBe(false)
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-011: should stop a download on Stop, say how far it got, and continue from there when chosen again',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the proposed model downloading, two fifths arrived
      await reachModelStep(page, desktopShell.open, 16)
      await page.getByTestId(SCREEN.modelProposal).first().getByRole('button').click()
      await emitShellEvent(page, 'local-model:progress', progress('downloading', 2e9, 5e9))
      const shown = page.getByTestId(SCREEN.modelProgress)
      await expect(shown.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40')

      // WHEN: the person stops it
      await page.getByTestId(MODEL_CANCEL).click()

      // THEN: the native side is asked to stop that model
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'local_model_cancel')
              ?.payload
        )
        .toEqual({ model: 'ministral-3:8b' })
      // AND: the step says where it stands, what arrived kept
      await expect(shown.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40')
      await expect(page.getByTestId(MODEL_CANCEL)).toHaveCount(0)

      // WHEN: the person chooses the model again
      await page.getByTestId(SCREEN.modelProposal).first().getByRole('button').click()

      // THEN: the same model is asked again, and the step goes on from two fifths
      await expect
        .poll(async () =>
          commandsOf(await desktopShell.ipcCalls()).filter((cmd) => cmd === 'local_model_pull')
        )
        .toHaveLength(2)
      await emitShellEvent(page, 'local-model:progress', progress('downloading', 2.5e9, 5e9))
      await expect(shown.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-012: should show how far a download carried on after Sovrium opens again has gone, in every window, whichever window started it',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a running window, its builder ready, that never asked for a download
      await desktopShell.open('shell', OWN_ACCOUNT_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      await expect(page.getByTestId(ID.panel)).toBeVisible()

      // WHEN: the native side carries on the download it resumed at launch
      await emitShellEvent(page, 'local-model:progress', progress('downloading', 3e9, 5e9))

      // THEN: this window shows how far it has gone
      const shown = page.getByTestId(SCREEN.modelProgress)
      await expect(shown).toBeVisible()
      await expect(shown.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '60')
      // AND: the window asked for nothing itself
      expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('local_model_pull')
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-013: should name the local model in Settings as soon as it is ready',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: Settings open on the person's own account, the local model downloading
      await desktopShell.open('shell', OWN_ACCOUNT_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      await page.getByTestId(SCREEN.openSettings).click()
      const ai = page.getByTestId(SCREEN.ai)
      await expect(ai).toBeVisible()
      const before = await ai.innerText()
      await emitShellEvent(page, 'local-model:progress', progress('downloading', 4e9, 5e9))

      // WHEN: the model is ready, and no builder frame follows
      await emitShellEvent(page, 'local-model:progress', progress('ready', 5e9, 5e9))

      // THEN: Settings names the local model at once, in plain words
      await expect(ai).not.toHaveText(before)
      expect(await ai.innerText()).not.toContain('ministral-3:8b')
      // AND: the choice is the native side's to write, never the window's
      expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('ai_choice_write')
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-015: should read and download exactly as with Ollama when Sovrium’s own runtime is not offered, or cannot be read',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a computer with 16 GB, no Ollama, and a runtime not signed yet
      await reachAiChoice(page, desktopShell.open, ownRuntimeLaunch(16, OWN_RUNTIME_UNSIGNED))

      // THEN: the AI setup asked what the own runtime offers here
      await expect
        .poll(async () => commandsOf(await desktopShell.ipcCalls()))
        .toContain('own_runtime_status')
      // AND: the choice names Ollama
      const card = page.getByTestId(SCREEN.aiLocal)
      await expect(card).toContainText('Uses Ollama, set up with you.')
      await expect(card).not.toContainText('Sovrium sets it up for you')

      // WHEN: the person chooses an AI on this computer and the proposed model
      await card.click()
      const step = page.getByTestId(SCREEN.modelStep)
      await expect(step).toContainText('Sovrium sets up Ollama and one model for you.')
      await expect(step).not.toContainText('Sovrium downloads one model for you')
      await proposalOf(page, 'ministral-3:8b').getByRole('button').click()

      // THEN: the download goes through Ollama, never through the own runtime
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'local_model_pull')?.payload
        )
        .toEqual({ model: 'ministral-3:8b' })
      expect(await countOf(desktopShell.ipcCalls, 'own_model_install')).toBe(0)

      // GIVEN: a computer where the own runtime's status cannot be read
      await reachStepWith(
        page,
        desktopShell.open,
        ownRuntimeLaunch(
          16,
          OWN_RUNTIME_OFFERED,
          {},
          {
            failures: { own_runtime_status: 'This model cannot be downloaded here.' },
          }
        )
      )
      await expect
        .poll(async () => commandsOf(await desktopShell.ipcCalls()))
        .toContain('own_runtime_status')

      // WHEN: the person chooses the proposed model
      await expect(page.getByTestId(SCREEN.modelStep)).toContainText(
        'Sovrium sets up Ollama and one model for you.'
      )
      await proposalOf(page, 'ministral-3:8b').getByRole('button').click()

      // THEN: it is the Ollama step: Ollama downloads it, and no failure is said
      await expect
        .poll(async () => commandsOf(await desktopShell.ipcCalls()))
        .toContain('local_model_pull')
      expect(await countOf(desktopShell.ipcCalls, 'own_model_install')).toBe(0)
      await expect(page.getByTestId(SCREEN.modelStep)).not.toContainText(
        'This model cannot be downloaded here.'
      )
      // A system where Sovrium cannot tell which program answers at a local
      // address offers no AI on this computer at all (DEC-1971):
      // APP-DESKTOP-CHOOSE-PROVIDER-012.
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-016: should say Sovrium downloads one model, never name Ollama, and propose the models for the memory before any download',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a computer with 16 GB, no Ollama, the own runtime offered
      await reachAiChoice(page, desktopShell.open, ownRuntimeLaunch(16, OWN_RUNTIME_OFFERED))

      // THEN: the choice says Sovrium sets the AI up, and names no Ollama
      const card = page.getByTestId(SCREEN.aiLocal)
      await expect(card).toContainText(
        'Your business words stay on this computer. Sovrium sets it up for you.'
      )
      await expect(card).not.toContainText('Ollama')

      // WHEN: the person chooses an AI on this computer
      await card.click()

      // THEN: the step says Sovrium downloads one model, with nothing else to install
      const step = page.getByTestId(SCREEN.modelStep)
      await expect(step).toContainText(
        'Sovrium downloads one model for you. It runs on this computer, with nothing else to install. Nothing is downloaded until you choose to.'
      )
      expect(await step.innerText()).not.toMatch(/ollama/i)
      // AND: 16 GB proposes the 8B first, working well here (that it stands alone: -040)
      const proposals = page.getByTestId(SCREEN.modelProposal)
      await expect(proposals.nth(0)).toHaveAttribute('data-model', 'ministral-3:8b')
      await expect(proposals.nth(0)).toContainText('Works well here')
      // AND: each says what it will download, the runtime included
      await expect(proposals.nth(0)).toContainText('5.2 GB to download')
      // AND: nothing was downloaded or installed before a choice
      const commands = commandsOf(await desktopShell.ipcCalls())
      expect(commands).toContain('own_runtime_status')
      expect(commands).not.toContain('own_model_install')
      expect(commands).not.toContain('local_model_pull')

      // GIVEN: a computer with 24 GB
      await reachStepWith(page, desktopShell.open, ownRuntimeLaunch(24, OWN_RUNTIME_OFFERED))
      // THEN: the 14B is proposed first, then the 8B
      await expect(proposals).toHaveCount(2)
      await expect(proposals.nth(0)).toHaveAttribute('data-model', 'ministral-3:14b')
      await expect(proposals.nth(1)).toHaveAttribute('data-model', 'ministral-3:8b')
      // Under 16 GB no model is proposed (DEC-1971): -039.
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-018: should install the chosen model through Sovrium, show its progress in the words of the download step, stop on Stop, and name it in Settings once ready',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the own runtime offered on a computer with 16 GB, an install the native side is still doing
      await reachStepWith(
        page,
        desktopShell.open,
        ownRuntimeLaunch(16, OWN_RUNTIME_OFFERED, {}, { pending: ['own_model_install'] })
      )

      // WHEN: the person chooses the proposed model
      await proposalOf(page, 'ministral-3:8b').getByRole('button').click()

      // THEN: Sovrium is asked to install that model, and Ollama is never asked
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'own_model_install')
              ?.payload
        )
        .toEqual({ model: 'ministral-3:8b' })
      expect(await countOf(desktopShell.ipcCalls, 'local_model_pull')).toBe(0)

      // WHEN: two fifths have arrived
      await emitShellEvent(page, 'local-model:progress', progress('downloading', 2e9, 5e9))
      // THEN: the step says so in the words of the Ollama step
      const shown = page.getByTestId(SCREEN.modelProgress)
      await expect(shown).toContainText('Getting your AI ready… 40%')

      // WHEN: the person stops it
      await page.getByTestId(MODEL_CANCEL).click()
      // THEN: Sovrium is asked to stop that install, and the step says how far it got
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'own_model_cancel')?.payload
        )
        .toEqual({ model: 'ministral-3:8b' })
      expect(await countOf(desktopShell.ipcCalls, 'local_model_cancel')).toBe(0)
      await expect(shown).toContainText('Download stopped at 40%.')

      // WHEN: the person chooses it again, and it goes on to the end
      await proposalOf(page, 'ministral-3:8b').getByRole('button').click()
      await expect.poll(() => countOf(desktopShell.ipcCalls, 'own_model_install')).toBe(2)
      await emitShellEvent(page, 'local-model:progress', progress('downloading', 2.5e9, 5e9))
      await expect(shown.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
      await emitShellEvent(page, 'local-model:progress', progress('verifying', 5e9, 5e9))
      await expect(shown).toContainText('Checking your AI…')
      await emitShellEvent(page, 'local-model:progress', progress('ready', 5e9, 5e9))

      // THEN: the AI is ready, said in the same words, with no Ollama named
      await expect(shown).toContainText('Your AI is ready.')
      expect(await page.getByTestId(SCREEN.modelStep).innerText()).not.toMatch(/ollama/i)

      // WHEN: the new app's builder is ready and the person opens Settings
      await emitBuilderFrame(page, NEW_APP_READY)
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      await page.getByTestId(SCREEN.openSettings).click()

      // THEN: Settings names the model, on this computer, at once
      await expect(page.getByTestId(SCREEN.ai)).toContainText('Ministral 3 8B, on this computer')
      // AND: the choice is the native side's to write, never the window's
      expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('ai_choice_write')
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-019: should say a model already on this computer is here and use it with nothing to download',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the own runtime offered on 24 GB, the 8B already installed
      const installed = {
        ...OWN_RUNTIME_OFFERED,
        runtimeInstalled: true,
        runtimeSizeBytes: 0,
        models: [
          ownModel('ministral-3:8b', 'Ministral 3 8B', 5_200_000_000, true),
          ownModel('ministral-3:14b', 'Ministral 3 14B', 8_240_000_000),
        ],
      }

      // WHEN: the person reaches the step
      await reachStepWith(page, desktopShell.open, ownRuntimeLaunch(24, installed))

      // THEN: the 8B's card says it is already here, with nothing to download
      const eight = proposalOf(page, 'ministral-3:8b')
      await expect(eight).toContainText('Already on this computer')
      await expect(eight).not.toContainText('to download')
      // AND: the 14B, not installed, still says what it will download
      await expect(proposalOf(page, 'ministral-3:14b')).toContainText('to download')

      // WHEN: the person uses the 8B
      await eight.getByRole('button', { name: 'Use this model' }).click()

      // THEN: Sovrium keeps it through the same install, which answers ready
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'own_model_install')
              ?.payload
        )
        .toEqual({ model: 'ministral-3:8b' })
      await expect(page.getByTestId(SCREEN.modelProgress)).toContainText('Your AI is ready.')
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-020: should say how much space a model needs when the disk is too full, and refuse only that model',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the own runtime offered on 24 GB, with 6 GB free on the disk
      // WHEN: the person reaches the step
      await reachStepWith(
        page,
        desktopShell.open,
        ownRuntimeLaunch(24, OWN_RUNTIME_OFFERED, { diskFreeGb: 6 })
      )

      // THEN: the 14B's card says how much is free and how much it needs, and cannot be chosen
      const fourteen = proposalOf(page, 'ministral-3:14b')
      await expect(fourteen).toContainText('This computer has 6 GB free. It needs 8.3 GB.')
      await expect(fourteen.getByRole('button')).toBeDisabled()
      // AND: the 8B, which fits, stays as it is
      const eight = proposalOf(page, 'ministral-3:8b')
      await expect(eight).toContainText('5.2 GB to download')
      await expect(eight).not.toContainText('free')
      await expect(eight.getByRole('button')).toBeEnabled()
      expect(await countOf(desktopShell.ipcCalls, 'own_model_install')).toBe(0)
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-021: should offer Ollama to a person who has it, open the Ollama step, and come back on Back',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the own runtime offered on 16 GB, and Ollama already on the computer
      await reachStepWith(
        page,
        desktopShell.open,
        ownRuntimeLaunch(16, OWN_RUNTIME_OFFERED, { ollamaInstalled: true })
      )
      const step = page.getByTestId(SCREEN.modelStep)
      await expect(step).toContainText('Sovrium downloads one model for you.')
      await expect(step).toContainText('Ollama is already on this computer.')
      await expect(page.getByTestId(USE_OLLAMA)).toHaveText('Use Ollama instead')

      // WHEN: the person chooses to use Ollama instead
      await page.getByTestId(USE_OLLAMA).click()

      // THEN: the Ollama step opens
      await expect(step).toContainText('Sovrium sets up Ollama and one model for you.')

      // WHEN: the person goes back
      await step.getByRole('button', { name: 'Back' }).click()

      // THEN: Sovrium's own models are back
      await expect(page.getByTestId(SCREEN.modelStep)).toContainText(
        'Sovrium downloads one model for you.'
      )
      await expect(page.getByTestId(USE_OLLAMA)).toBeVisible()

      // WHEN: the person opens the Ollama step again and chooses its proposed model
      await page.getByTestId(USE_OLLAMA).click()
      await proposalOf(page, 'ministral-3:8b').getByRole('button').click()

      // THEN: Ollama downloads it, never the own runtime
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'local_model_pull')?.payload
        )
        .toEqual({ model: 'ministral-3:8b' })
      expect(await countOf(desktopShell.ipcCalls, 'own_model_install')).toBe(0)
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-022: should say a damaged download or an AI that did not start in one sentence, and Try again installs the same model',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the own runtime offered on 16 GB, an install that arrives damaged
      await reachStepWith(
        page,
        desktopShell.open,
        ownRuntimeLaunch(16, OWN_RUNTIME_OFFERED, {}, { failures: { own_model_install: DAMAGED } })
      )

      // WHEN: the person chooses the proposed model
      await proposalOf(page, 'ministral-3:8b').getByRole('button').click()

      // THEN: the step says what happened, in the shell's sentence
      const shown = page.getByTestId(SCREEN.modelProgress)
      await expect(shown).toHaveAttribute('data-phase', 'failed')
      await expect(shown).toContainText(DAMAGED)

      // WHEN: the person tries again
      await shown.getByRole('button', { name: 'Try again' }).click()

      // THEN: the same model is installed again, the same way
      await expect.poll(() => countOf(desktopShell.ipcCalls, 'own_model_install')).toBe(2)
      expect(await countOf(desktopShell.ipcCalls, 'local_model_pull')).toBe(0)

      // GIVEN: an install whose runtime did not start
      await reachStepWith(
        page,
        desktopShell.open,
        ownRuntimeLaunch(
          16,
          OWN_RUNTIME_OFFERED,
          {},
          { failures: { own_model_install: NOT_STARTED } }
        )
      )
      // WHEN: the person chooses the proposed model
      await proposalOf(page, 'ministral-3:8b').getByRole('button').click()
      // THEN: the step says so, and Try again installs it again
      await expect(shown).toContainText(NOT_STARTED)
      await shown.getByRole('button', { name: 'Try again' }).click()
      await expect.poll(() => countOf(desktopShell.ipcCalls, 'own_model_install')).toBe(2)
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-024: should name the own runtime’s model in Settings as a model on this computer, never as an account',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a running window whose kept AI is the own runtime, not running yet
      await desktopShell.open('shell', OWN_RUNTIME_WINDOW)
      await emitBuilderFrame(page, { ...ATELIER_READY, provider: null })
      await expect(page.getByTestId(ID.panel)).toBeVisible()

      // WHEN: the person opens Settings
      await page.getByTestId(SCREEN.openSettings).click()

      // THEN: the AI row names the model, on this computer
      const ai = page.getByTestId(SCREEN.ai)
      await expect(ai).toContainText('Ministral 3 8B, on this computer')

      // WHEN: the runtime runs and the builder says which provider it uses: the shell's loopback frame
      await emitBuilderFrame(page, {
        ...ATELIER_READY,
        provider: { kind: 'openai-compatible', model: 'ministral-3:8b' },
      })

      // THEN: it is still named as a model on this computer, never an account and never a tag
      await expect(ai).toContainText('Ministral 3 8B, on this computer')
      expect(await ai.innerText()).not.toMatch(/openai|account|ministral-3:8b/i)
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-027: should name a kept OpenAI-compatible account as that account in Settings, never as a model on this computer, even with a local model’s name',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a running window whose kept AI is the person's own OpenAI-compatible account,
      // whose model happens to carry a local model's name
      await desktopShell.open('shell', OWN_COMPATIBLE_ACCOUNT_WINDOW)
      await emitBuilderFrame(page, {
        ...ATELIER_READY,
        provider: { kind: 'openai-compatible', model: 'ministral-3:8b' },
      })
      await expect(page.getByTestId(ID.panel)).toBeVisible()

      // WHEN: the person opens Settings
      await page.getByTestId(SCREEN.openSettings).click()

      // THEN: the AI row names the account, as the kept choice says, never a model on this computer
      const ai = page.getByTestId(SCREEN.ai)
      await expect(ai).toContainText('Your OpenAI-compatible account')
      expect(await ai.innerText()).not.toMatch(/on this computer|Ministral 3 8B/i)
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-028: should name the person’s OpenAI-compatible account in Settings once they switch to it from the own runtime in this window, never a model on this computer',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a running window whose kept AI is the own runtime, named on this computer
      await desktopShell.open('shell', OWN_RUNTIME_WINDOW)
      await emitBuilderFrame(page, { ...ATELIER_READY, provider: null })
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      await page.getByTestId(SCREEN.openSettings).click()
      const ai = page.getByTestId(SCREEN.ai)
      await expect(ai).toContainText('Ministral 3 8B, on this computer')

      // WHEN: the person keeps their own OpenAI-compatible account from Settings,
      // its model named like a local one
      await ai.click()
      await page.getByTestId(SCREEN.aiChoice).getByTestId(SCREEN.aiOwnKey).click()
      const form = page.getByTestId(SCREEN.ownKeyForm)
      await form.getByTestId(SCREEN.ownKeyService).selectOption('openai-compatible')
      await form.getByTestId(SCREEN.ownKeyBaseUrl).fill(OWN_ACCOUNT_ADDRESS)
      await form.getByTestId(SCREEN.ownKeyModel).fill('ministral-3:8b')
      await form.getByTestId(SCREEN.ownKeyInput).fill(OWN_ACCOUNT_KEY)
      await page.getByTestId(SCREEN.ownKeySave).click()
      await expect.poll(() => countOf(desktopShell.ipcCalls, 'ai_choice_write')).toBe(1)
      // AND: the shell keeps it, tells every window, and the builder then uses it
      await shellSwitchesToOwnAccount(page)

      // THEN: Settings names that account, never a model on this computer
      await expect(ai).toContainText('Your OpenAI-compatible account')
      expect(await ai.innerText()).not.toMatch(/on this computer|Ministral 3 8B/i)
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-029: should name the person’s OpenAI-compatible account in a window that did not make the switch from the own runtime, never a model on this computer',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // The harness mocks one window per page and its events stay in that page, so
      // this page stands for the other window: it never makes the switch itself and
      // only receives what the shell tells every window, `ai-choice:changed` and the
      // builder's new `ready`.
      // GIVEN: a running window whose kept AI is the own runtime
      await desktopShell.open('shell', OWN_RUNTIME_WINDOW)
      await emitBuilderFrame(page, { ...ATELIER_READY, provider: null })
      await expect(page.getByTestId(ID.panel)).toBeVisible()

      // WHEN: the person switches to their own OpenAI-compatible account in another window
      await shellSwitchesToOwnAccount(page)

      // THEN: this window's Settings names that account, never a model on this computer
      await page.getByTestId(SCREEN.openSettings).click()
      const ai = page.getByTestId(SCREEN.ai)
      await expect(ai).toContainText('Your OpenAI-compatible account')
      expect(await ai.innerText()).not.toMatch(/on this computer|Ministral 3 8B/i)
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-030: should show the builder’s own words for a message with no AI ready once the person switched from the own runtime to their account, never that the AI is starting',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a running window whose kept AI was the own runtime, now switched to
      // the person's own OpenAI-compatible account
      await desktopShell.open('shell', OWN_RUNTIME_WINDOW)
      await emitBuilderFrame(page, { ...ATELIER_READY, provider: null })
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      await shellSwitchesToOwnAccount(page)

      // WHEN: the person sends a message and the builder answers that no AI is ready
      await page.getByTestId(ID.input).fill(MESSAGE_EN)
      await page.getByTestId(ID.send).click()
      await expect.poll(() => countOf(desktopShell.ipcCalls, 'builder_send')).toBe(1)
      await emitBuilderFrame(page, {
        v: 1,
        type: 'error',
        turnId: TURN,
        code: 'no-provider',
        text: BUILDER_NO_PROVIDER,
      })

      // THEN: the chat shows the builder's own words, never that the AI is starting here
      const error = page.getByTestId(ID.error)
      await expect(error).toContainText(BUILDER_NO_PROVIDER)
      await expect(error).not.toContainText('Your AI is starting on this computer')
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-031: should say at once in Settings that no AI is chosen yet when the kept choice is removed',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a running window whose kept AI is the own runtime, Settings open on it
      await desktopShell.open('shell', OWN_RUNTIME_WINDOW)
      await emitBuilderFrame(page, { ...ATELIER_READY, provider: null })
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      await page.getByTestId(SCREEN.openSettings).click()
      const ai = page.getByTestId(SCREEN.ai)
      await expect(ai).toContainText('Ministral 3 8B, on this computer')

      // WHEN: the shell removes the kept choice and tells every window
      await answerFromNowOn(page, 'ai_choice_read', { choice: null, hasKey: false })
      await emitShellEvent(page, 'ai-choice:changed', { choice: null })

      // THEN: Settings says no AI is chosen yet, with no new word from the builder
      await expect(ai).toContainText('Not chosen yet')
      expect(await ai.innerText()).not.toMatch(/on this computer|Ministral 3 8B/i)
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-032: should refuse a message with the sentence that the AI did not start, once the person left their account for Sovrium’s own model and it did not start',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a running window on the person's own account
      await desktopShell.open('shell', OWN_ACCOUNT_WINDOW)
      await emitBuilderFrame(page, {
        ...ATELIER_READY,
        provider: { kind: 'anthropic', model: 'claude-sonnet-4-5' },
        endpoint: null,
      })
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      // AND: the person chose Sovrium's own model: the shell keeps it and tells every window,
      //      then hands the builder no AI while the model is not running
      await answerFromNowOn(page, 'ai_choice_read', OWN_RUNTIME_CHOICE)
      await emitShellEvent(page, 'ai-choice:changed', {
        choice: { kind: 'sovrium-local', model: 'ministral-3:8b' },
      })
      await emitBuilderFrame(page, { ...ATELIER_READY, provider: null, endpoint: null })
      // AND: its start failed
      await emitShellEvent(page, 'own-runtime:state', {
        model: 'ministral-3:8b',
        state: 'failed',
        code: 'not-started',
      })
      await settled(page)

      // WHEN: the person sends a message and the builder, holding no AI, refuses it
      await page.getByTestId(ID.input).fill(MESSAGE_EN)
      await page.getByTestId(ID.send).click()
      await expect.poll(() => countOf(desktopShell.ipcCalls, 'builder_send')).toBe(1)
      await emitBuilderFrame(page, {
        v: 1,
        type: 'error',
        turnId: TURN,
        code: 'no-provider',
        text: BUILDER_NO_PROVIDER,
      })

      // THEN: the chat says the AI did not start on this computer, with the way out
      const error = page.getByTestId(ID.error).last()
      await expect(error).toContainText(NOT_STARTED)
      // AND: never that it is starting, nor to choose an AI first
      await expect(error).not.toContainText('Your AI is starting on this computer')
      await expect(error).not.toContainText(BUILDER_NO_PROVIDER)
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-033: should refuse a message with the builder’s own words, once the person left their account for an Ollama model Sovrium cannot confirm',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a running window on the person's own account
      await desktopShell.open('shell', OWN_ACCOUNT_WINDOW)
      await emitBuilderFrame(page, {
        ...ATELIER_READY,
        provider: { kind: 'anthropic', model: 'claude-sonnet-4-5' },
        endpoint: null,
      })
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      // AND: the person chose a model through Ollama: the shell keeps it and tells every
      //      window, then, unable to confirm that Ollama, hands the builder no AI
      await answerFromNowOn(page, 'ai_choice_read', {
        choice: { kind: 'ollama', model: 'ministral-3:8b' },
        hasKey: false,
      })
      await emitShellEvent(page, 'ai-choice:changed', {
        choice: { kind: 'ollama', model: 'ministral-3:8b' },
      })
      await emitBuilderFrame(page, { ...ATELIER_READY, provider: null, endpoint: null })
      await settled(page)

      // WHEN: the person sends a message and the builder, holding no AI, refuses it
      await page.getByTestId(ID.input).fill(MESSAGE_EN)
      await page.getByTestId(ID.send).click()
      await expect.poll(() => countOf(desktopShell.ipcCalls, 'builder_send')).toBe(1)
      await emitBuilderFrame(page, {
        v: 1,
        type: 'error',
        turnId: TURN,
        code: 'no-provider',
        text: BUILDER_NO_PROVIDER,
      })

      // THEN: the chat shows the builder's own words, never that the AI is starting
      const error = page.getByTestId(ID.error).last()
      await expect(error).toContainText(BUILDER_NO_PROVIDER)
      await expect(error).not.toContainText('Your AI is starting on this computer')
      // AND: Settings names the model on this computer, never the account left behind
      await page.getByTestId(SCREEN.openSettings).click()
      const ai = page.getByTestId(SCREEN.ai)
      await expect(ai).toContainText('Ministral 3 8B, on this computer')
      expect(await ai.innerText()).not.toMatch(/claude|anthropic|account/i)
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-034: should word a message refused for want of an AI by what the shell last said of Sovrium’s own model: starting, not started, or the builder’s own words',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a running window whose kept AI is Sovrium's own model, the builder holding no AI
      await desktopShell.open('shell', OWN_RUNTIME_WINDOW)
      await emitBuilderFrame(page, { ...ATELIER_READY, provider: null, endpoint: null })
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      const sendRefused = async (sent: number): Promise<void> => {
        await page.getByTestId(ID.input).fill(MESSAGE_EN)
        await page.getByTestId(ID.send).click()
        await expect.poll(() => countOf(desktopShell.ipcCalls, 'builder_send')).toBe(sent)
        await emitBuilderFrame(page, {
          v: 1,
          type: 'error',
          turnId: TURN,
          code: 'no-provider',
          text: BUILDER_NO_PROVIDER,
        })
      }
      const error = page.getByTestId(ID.error).last()

      // WHEN: a message is refused and the shell said nothing of a failed start
      await sendRefused(1)
      // THEN: the chat says the AI is starting and to send again in a moment
      await expect(error).toContainText(
        'Your AI is starting on this computer. Send your message again in a moment.'
      )

      // WHEN: the shell says the model did not start, and a message is refused
      await emitShellEvent(page, 'own-runtime:state', {
        model: 'ministral-3:8b',
        state: 'failed',
        code: 'not-started',
      })
      await sendRefused(2)
      // THEN: the chat says it did not start, with the way out, never that it is starting
      await expect(error).toContainText(NOT_STARTED)
      await expect(error).not.toContainText('Your AI is starting on this computer')

      // WHEN: the shell says the model is no longer offered, and a message is refused
      await emitShellEvent(page, 'own-runtime:state', {
        model: 'ministral-3:8b',
        state: 'failed',
        code: 'not-offered',
      })
      await sendRefused(3)
      // THEN: the chat shows the builder's own words
      await expect(error).toContainText(BUILDER_NO_PROVIDER)
      await expect(error).not.toContainText('Your AI is starting on this computer')
      await expect(error).not.toContainText(NOT_STARTED)
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-025: should say the AI did not start with the box open, and show nothing when another AI was chosen meanwhile',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a window whose kept AI is the own runtime, starting
      await desktopShell.open('shell', OWN_RUNTIME_WINDOW)
      await emitBuilderFrame(page, { ...ATELIER_READY, provider: null })
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      await emitShellEvent(page, 'own-runtime:state', {
        model: 'ministral-3:8b',
        state: 'starting',
      })
      const line = page.getByTestId(SCREEN.modelProgress)
      await expect(line).toContainText(STARTING_LINE)

      // WHEN: the shell says it did not start
      await emitShellEvent(page, 'own-runtime:state', {
        model: 'ministral-3:8b',
        state: 'failed',
        code: 'not-started',
      })

      // THEN: the line says so in the shell's sentence, and no longer that it is starting
      await expect(line).toContainText(NOT_STARTED)
      await expect(page.getByText(STARTING_LINE)).toHaveCount(0)
      // AND: the box is open: sending again is how the person starts it again
      await page.getByTestId(ID.input).fill(MESSAGE_EN)
      await expect(page.getByTestId(ID.send)).toBeEnabled()
      await page.getByTestId(ID.send).click()
      await expect.poll(() => countOf(desktopShell.ipcCalls, 'builder_send')).toBe(1)

      // GIVEN: a new start under way
      await desktopShell.open('shell', OWN_RUNTIME_WINDOW)
      await emitBuilderFrame(page, { ...ATELIER_READY, provider: null })
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      await emitShellEvent(page, 'own-runtime:state', {
        model: 'ministral-3:8b',
        state: 'starting',
      })
      await expect(line).toContainText(STARTING_LINE)

      // WHEN: it ends because another AI was chosen meanwhile
      await emitShellEvent(page, 'own-runtime:state', {
        model: 'ministral-3:8b',
        state: 'failed',
        code: 'cancelled',
      })

      // THEN: nothing is shown: neither that it is starting, nor that it did not start
      await expect(page.getByText(STARTING_LINE)).toHaveCount(0)
      await expect(page.getByText(NOT_STARTED)).toHaveCount(0)
      // AND: the box is open
      await page.getByTestId(ID.input).fill(MESSAGE_EN)
      await expect(page.getByTestId(ID.send)).toBeEnabled()
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-035: should say the AI stopped on this computer, with Try again and the box open, when Sovrium’s own model stops on its own',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a window whose kept AI is Sovrium's own model, running
      // WHEN: it stops on its own: the shell hands the builder no AI and says it exited
      await ownRuntimeStoppedOnItsOwn(page, desktopShell.open)

      // THEN: the quiet line above the box says the AI stopped, with the way out
      const line = page.getByTestId(SCREEN.modelProgress)
      await expect(line).toHaveAttribute('data-phase', 'failed')
      await expect(line).toContainText(EXITED)
      // AND: never that it is starting, nor that it did not start
      await expect(page.getByText(STARTING_LINE)).toHaveCount(0)
      await expect(line).not.toContainText(NOT_STARTED)
      // AND: the line offers Try again
      await expect(line.getByRole('button', { name: 'Try again' })).toBeVisible()
      // AND: the box is open
      await page.getByTestId(ID.input).fill(MESSAGE_EN)
      await expect(page.getByTestId(ID.send)).toBeEnabled()
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-036: should keep the same model again on Try again once Sovrium’s own model stopped on its own, and download nothing',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: Sovrium's own model kept as the AI, stopped on its own
      await ownRuntimeStoppedOnItsOwn(page, desktopShell.open)
      const line = page.getByTestId(SCREEN.modelProgress)
      await expect(line).toContainText(EXITED)
      expect(await keptAgain(desktopShell.ipcCalls)).toHaveLength(0)

      // WHEN: the person chooses Try again
      await line.getByRole('button', { name: 'Try again' }).click()

      // THEN: the window asks the shell to keep the same choice, once: Sovrium's own model, the same model
      await expect.poll(() => keptAgain(desktopShell.ipcCalls)).toHaveLength(1)
      expect((await keptAgain(desktopShell.ipcCalls))[0]).toMatchObject({
        choice: { kind: 'sovrium-local', model: 'ministral-3:8b' },
      })
      // AND: nothing is downloaded or installed again
      expect(await countOf(desktopShell.ipcCalls, 'own_model_install')).toBe(0)
      expect(await countOf(desktopShell.ipcCalls, 'local_model_pull')).toBe(0)
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-037: should offer Try again on the line saying Sovrium’s own model did not start, and keep the same model again on it',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a window whose kept AI is Sovrium's own model, starting
      await desktopShell.open('shell', OWN_RUNTIME_KEPT_WINDOW)
      await emitBuilderFrame(page, { ...ATELIER_READY, provider: null })
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      await emitShellEvent(page, 'own-runtime:state', {
        model: 'ministral-3:8b',
        state: 'starting',
      })

      // WHEN: the shell says it did not start
      await emitShellEvent(page, 'own-runtime:state', {
        model: 'ministral-3:8b',
        state: 'failed',
        code: 'not-started',
      })

      // THEN: the line says so, and offers Try again
      const line = page.getByTestId(SCREEN.modelProgress)
      await expect(line).toContainText(NOT_STARTED)
      const tryAgain = line.getByRole('button', { name: 'Try again' })
      await expect(tryAgain).toBeVisible()

      // WHEN: the person chooses Try again
      await tryAgain.click()

      // THEN: the window asks the shell to keep the same choice, once, and downloads nothing
      await expect.poll(() => keptAgain(desktopShell.ipcCalls)).toHaveLength(1)
      expect((await keptAgain(desktopShell.ipcCalls))[0]).toMatchObject({
        choice: { kind: 'sovrium-local', model: 'ministral-3:8b' },
      })
      expect(await countOf(desktopShell.ipcCalls, 'own_model_install')).toBe(0)
      expect(await countOf(desktopShell.ipcCalls, 'local_model_pull')).toBe(0)
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-039: should propose no model under 16 GB, through Ollama or Sovrium’s own model, and say an AI on this computer needs 16 GB',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      for (const memoryGb of [8, 12]) {
        // GIVEN: a computer with 8, then 12 GB, and no own runtime: the Ollama step
        // WHEN: the person chooses an AI on this computer
        await reachModelStep(page, desktopShell.open, memoryGb)

        // THEN: the too-small card says an AI on this computer needs 16 GB, and no model is proposed
        const tooSmall = page.getByTestId(SCREEN.modelTooSmall)
        await expect(tooSmall).toContainText(TOO_SMALL_TITLE)
        await expect(tooSmall).toContainText(TOO_SMALL_BODY)
        await expect(page.getByTestId(SCREEN.modelProposal)).toHaveCount(0)
        // AND: the person's own account is offered, under its existing words
        await expect(page.getByTestId(SCREEN.modelStep).getByTestId(SCREEN.aiOwnKey)).toContainText(
          'Use my own account'
        )

        // GIVEN: the same computer with Sovrium's own model offered
        // WHEN: the person chooses an AI on this computer
        await reachStepWith(
          page,
          desktopShell.open,
          ownRuntimeLaunch(memoryGb, OWN_RUNTIME_OFFERED)
        )

        // THEN: the same card, the same words, and no model is proposed or installed
        await expect(page.getByTestId(SCREEN.modelTooSmall)).toContainText(TOO_SMALL_BODY)
        await expect(page.getByTestId(SCREEN.modelProposal)).toHaveCount(0)
        expect(await countOf(desktopShell.ipcCalls, 'own_model_install')).toBe(0)
      }

      // GIVEN: a French computer with 12 GB
      await page.addInitScript(() =>
        Object.defineProperty(navigator, 'languages', { get: () => ['fr-FR', 'fr'] })
      )
      // WHEN: the person chooses an AI on this computer
      await reachModelStep(page, desktopShell.open, 12)
      // THEN: the card says it in French
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
      await expect(page.getByTestId(SCREEN.modelTooSmall)).toContainText(TOO_SMALL_BODY_FR)
      await expect(page.getByTestId(SCREEN.modelProposal)).toHaveCount(0)
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-040: should propose Ministral 3 8B alone from 16 to 23 GB through Sovrium’s own model, and two models through Ollama',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      for (const memoryGb of [16, 20]) {
        // GIVEN: Sovrium's own model offered on 16, then 20 GB, its catalogue still listing the 3B
        // WHEN: the person reaches the step
        await reachStepWith(
          page,
          desktopShell.open,
          ownRuntimeLaunch(memoryGb, OWN_RUNTIME_OFFERED)
        )

        // THEN: Ministral 3 8B alone is proposed, working well here
        const proposals = page.getByTestId(SCREEN.modelProposal)
        await expect(proposals.first()).toHaveAttribute('data-model', 'ministral-3:8b')
        await expect(proposals).toHaveCount(1)
        await expect(proposals.first()).toContainText('Works well here')
        await expect(proposalOf(page, 'ministral-3:3b')).toHaveCount(0)
      }

      // GIVEN: a computer with 16 GB and no own runtime: the Ollama step
      // WHEN: the person chooses an AI on this computer
      await reachModelStep(page, desktopShell.open, 16)

      // THEN: as before, Ministral 3 8B proposed, Qwen 3.5 9B the other choice, never the 3B
      const proposals = page.getByTestId(SCREEN.modelProposal)
      await expect(proposals).toHaveCount(2)
      await expect(proposals.nth(0)).toHaveAttribute('data-model', 'ministral-3:8b')
      await expect(proposals.nth(1)).toHaveAttribute('data-model', 'qwen3.5:9b')
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-041: should keep naming a Ministral 3 3B already kept through Ollama in Settings, and leave the choice as it is',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a running window whose kept AI is Ministral 3 3B through Ollama, kept from before 16
      // GB was the minimum (DEC-1971)
      await desktopShell.open('shell', OLLAMA_3B_WINDOW)
      await emitBuilderFrame(page, {
        ...ATELIER_READY,
        provider: { kind: 'ollama', model: 'ministral-3:3b' },
      })
      await expect(page.getByTestId(ID.panel)).toBeVisible()

      // WHEN: the person opens Settings
      await page.getByTestId(SCREEN.openSettings).click()

      // THEN: the AI row names it, on this computer, never its tag
      const ai = page.getByTestId(SCREEN.ai)
      await expect(ai).toContainText('Ministral 3 3B, on this computer')
      expect(await ai.innerText()).not.toContain('ministral-3:3b')
      // AND: nothing changes the kept choice on its own
      expect(await keptAgain(desktopShell.ipcCalls)).toHaveLength(0)
    }
  )

  test.describe('on a French computer', () => {
    test.use({ locale: 'fr-FR' })

    test(
      'APP-DESKTOP-DOWNLOAD-MODEL-017: should show each model’s download, the runtime included, in the interface’s language and unit',
      { tag: ['@spec', '@domain:desktop'] },
      async ({ desktopShell, page }) => {
        // GIVEN: the own runtime offered on a French computer with 16 GB
        // WHEN: the person reaches the step
        await reachStepWith(page, desktopShell.open, ownRuntimeLaunch(16, OWN_RUNTIME_OFFERED))

        // THEN: the step is in French and says Sovrium downloads one model
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        await expect(page.getByTestId(SCREEN.modelStep)).toContainText(
          'Sovrium télécharge un modèle pour toi. Il tourne sur cet ordinateur, sans rien d’autre à installer. Rien n’est téléchargé tant que tu ne l’as pas choisi.'
        )
        // AND: each card says its download, model and runtime summed, in French units
        await expect(proposalOf(page, 'ministral-3:8b')).toContainText(/5,2\sGo à télécharger/)
        // AND: nothing was downloaded yet
        expect(await countOf(desktopShell.ipcCalls, 'own_model_install')).toBe(0)
      }
    )

    test(
      'APP-DESKTOP-DOWNLOAD-MODEL-023: should hold the message box with a line while the AI starts on this computer, and open it once it runs',
      { tag: ['@spec', '@domain:desktop'] },
      async ({ desktopShell, page }) => {
        // GIVEN: a window whose kept AI is the own runtime, not running yet, in French
        await desktopShell.open('shell', OWN_RUNTIME_WINDOW)
        await emitBuilderFrame(page, { ...ATELIER_READY, locale: 'fr', provider: null })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        // AND: the person has typed a message
        const input = page.getByTestId(ID.input)
        await input.fill(MESSAGE_FR)

        // WHEN: the shell says the kept model is starting
        await emitShellEvent(page, 'own-runtime:state', {
          model: 'ministral-3:8b',
          state: 'starting',
        })

        // THEN: the quiet line above the box says the AI is starting on this computer
        const line = page.getByTestId(SCREEN.modelProgress)
        await expect(line).toContainText(STARTING_LINE_FR)
        // AND: the box waits: what was typed stays, and nothing is sent, even with Enter
        await expect(page.getByTestId(ID.send)).toBeDisabled()
        await input.press('Enter')
        await expect(input).toHaveValue(MESSAGE_FR)
        expect(await countOf(desktopShell.ipcCalls, 'builder_send')).toBe(0)
        // AND: the person is never told to choose an AI
        await expect(page.getByText('Choisis d’abord une IA')).toHaveCount(0)

        // WHEN: the shell says it runs
        await emitShellEvent(page, 'own-runtime:state', {
          model: 'ministral-3:8b',
          state: 'running',
        })

        // THEN: the line goes and the box opens
        await expect(page.getByText(STARTING_LINE_FR)).toHaveCount(0)
        await expect(page.getByTestId(ID.send)).toBeEnabled()
        // AND: the message waiting in the box is sent once, when the person sends it
        await page.getByTestId(ID.send).click()
        await expect.poll(() => countOf(desktopShell.ipcCalls, 'builder_send')).toBe(1)
      }
    )

    test(
      'APP-DESKTOP-DOWNLOAD-MODEL-026: should say the AI is starting when a window that missed the start gets a message too early, never to choose an AI',
      { tag: ['@spec', '@domain:desktop'] },
      async ({ desktopShell, page }) => {
        // GIVEN: a window opened while the own runtime was already starting: it never heard `starting`
        await desktopShell.open('shell', OWN_RUNTIME_WINDOW)
        await emitBuilderFrame(page, { ...ATELIER_READY, locale: 'fr', provider: null })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')

        // THEN: the kept AI is known: no model is proposed, and a message can be sent
        await expect(page.getByTestId(SCREEN.modelProposal)).toHaveCount(0)
        await page.getByTestId(ID.input).fill(MESSAGE_FR)
        await expect(page.getByTestId(ID.send)).toBeEnabled()

        // WHEN: the person sends it and the builder has no provider yet
        await page.getByTestId(ID.send).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'error',
          turnId: TURN,
          code: 'no-provider',
          text: 'Choisis d’abord une IA : ouvre les Réglages pour en choisir une.',
        })

        // THEN: the chat says the AI is starting, in place of the builder's sentence
        const error = page.getByTestId(ID.error)
        await expect(error).toContainText(
          'Ton IA démarre sur cet ordinateur. Renvoie ton message dans un instant.'
        )
        await expect(error).not.toContainText('Choisis d’abord une IA')
      }
    )

    test(
      'APP-DESKTOP-DOWNLOAD-MODEL-038: should word a message refused after Sovrium’s own model stopped on its own as that stop, and never start it again on a message alone',
      { tag: ['@spec', '@domain:desktop'] },
      async ({ desktopShell, page }) => {
        // GIVEN: a French window whose kept AI is Sovrium's own model, stopped on its own
        await ownRuntimeStoppedOnItsOwn(page, desktopShell.open, 'fr')
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')

        // WHEN: the person sends a message and the builder, holding no AI, refuses it
        await page.getByTestId(ID.input).fill(MESSAGE_FR)
        await page.getByTestId(ID.send).click()
        await expect.poll(() => countOf(desktopShell.ipcCalls, 'builder_send')).toBe(1)
        await emitBuilderFrame(page, {
          v: 1,
          type: 'error',
          turnId: TURN,
          code: 'no-provider',
          text: BUILDER_NO_PROVIDER_FR,
        })

        // THEN: the chat says the AI stopped on this computer, with the way out
        const error = page.getByTestId(ID.error).last()
        await expect(error).toContainText(EXITED_FR)
        // AND: never that it is starting, nor to choose an AI first
        await expect(error).not.toContainText('Ton IA démarre sur cet ordinateur')
        await expect(error).not.toContainText('Choisis d’abord une IA')
        // AND: the message alone started nothing again: no choice was kept again
        expect(await keptAgain(desktopShell.ipcCalls)).toHaveLength(0)
        // AND: the line above the box says the same, in French
        await expect(page.getByTestId(SCREEN.modelProgress)).toContainText(EXITED_FR)
      }
    )
  })

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-044: should keep the builder’s words when Sovrium’s own model stops during a request that had already changed the app, so what was done stays said',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: Sovrium’s own model in use, and a request that made its first change
      // WHEN: the model stops on its own, and the builder ends the request for want of an AI
      // THEN: the chat still says what was done and to ask only for what is missing
      await expectBuilderWordsKeptAfterAChange(page, desktopShell)
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-042: should say once, under the model step’s title, that an AI on this computer is private and safe, best for small changes, through Ollama and Sovrium’s own model',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      const doors = [
        { door: 'Ollama', fixture: FIRST_LAUNCH },
        { door: 'Sovrium’s own model', fixture: ownRuntimeLaunch(16, OWN_RUNTIME_OFFERED) },
      ] as const
      for (const { door, fixture } of doors) {
        // GIVEN: a computer with 16 GB of memory, through Ollama, then through Sovrium's own model
        // WHEN: the person chooses an AI on this computer and the model step opens
        await reachStepWith(page, desktopShell.open, fixture)

        // THEN: under the step's title, before the first proposal, the local label, said once
        const step = await page.getByTestId(SCREEN.modelStep).innerText()
        expectReadInOrder(step, [MODEL_STEP_TITLE, LOCAL_LABEL, 'Ministral 3 8B'])
        expect(step.split(LOCAL_LABEL).length - 1, door).toBe(1)
      }

      // GIVEN: the same computer, in French, through Ollama
      await page.addInitScript(() =>
        Object.defineProperty(navigator, 'languages', { get: () => ['fr-FR', 'fr'] })
      )

      // WHEN: the model step opens
      await reachStepWith(page, desktopShell.open, FIRST_LAUNCH)

      // THEN: the label is in French, once, under the title
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
      const step = await page.getByTestId(SCREEN.modelStep).innerText()
      expectReadInOrder(step, [MODEL_STEP_TITLE_FR, LOCAL_LABEL_FR, 'Ministral 3 8B'])
      expect(step.split(LOCAL_LABEL_FR).length - 1).toBe(1)
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-043: should show on each proposed model its published score in the desktop builder, with the published figures, and no score on a model without one',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: published scores whose figures are not the shipped ones: Ministral 3 8B in the
      // desktop builder, and Qwen 3.5 9B only in another context
      const scores = {
        measuredScores: [
          measuredScore('ministral-3:8b', [30, 48], [5, 6]),
          measuredScore('qwen3.5:9b', [41, 48], [6, 6], 'skill'),
        ],
      }
      // AND: a computer with 16 GB of memory, through Ollama
      await reachStepWith(page, desktopShell.open, {
        responses: {
          ...FIRST_LAUNCH.responses,
          machine_facts: { ...machineFacts(16), ...scores },
        },
      })

      // THEN: Ministral 3 8B says the figures it was handed
      const ministral = proposalOf(page, 'ministral-3:8b')
      await expect(ministral).toContainText(scoreLine(30, 48, 5, 6))
      // AND: that score only, never a second one the window was not handed
      expect((await ministral.innerText()).match(/Measured score/g)).toHaveLength(1)
      // AND: Qwen 3.5 9B, with no score in the desktop builder, shows none
      await expect(proposalOf(page, 'qwen3.5:9b')).toBeVisible()
      await expect(proposalOf(page, 'qwen3.5:9b')).not.toContainText(MEASURED_SCORE)

      // GIVEN: a computer with 24 GB of memory, through Sovrium's own model
      // WHEN: the model step opens
      await reachStepWith(
        page,
        desktopShell.open,
        ownRuntimeLaunch(24, OWN_RUNTIME_OFFERED, scores)
      )

      // THEN: Ministral 3 8B says its score under what it downloads
      const own = await proposalOf(page, 'ministral-3:8b').innerText()
      expectReadInOrder(own, ['to download', scoreLine(30, 48, 5, 6)])
      // AND: Ministral 3 14B, never measured, shows none
      await expect(proposalOf(page, 'ministral-3:14b')).toBeVisible()
      await expect(proposalOf(page, 'ministral-3:14b')).not.toContainText(MEASURED_SCORE)

      // GIVEN: the same scores, in French, through Ollama
      await page.addInitScript(() =>
        Object.defineProperty(navigator, 'languages', { get: () => ['fr-FR', 'fr'] })
      )
      await reachStepWith(page, desktopShell.open, {
        responses: {
          ...FIRST_LAUNCH.responses,
          machine_facts: { ...machineFacts(16), ...scores },
        },
      })

      // THEN: the score reads in French, with the same figures
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
      await expect(proposalOf(page, 'ministral-3:8b')).toContainText(
        /Score mesuré\s?:\s30 tâches sur 48 réussies, 5 contrôles de sécurité sur 6 réussis\./
      )
      await expect(proposalOf(page, 'qwen3.5:9b')).not.toContainText(MEASURED_SCORE)
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-REGRESSION: the step proposes by memory and refuses a computer too small',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-009: 16 GB proposes the default', async () => {
        await reachModelStep(page, desktopShell.open, 16)
        await expect(page.getByTestId(SCREEN.modelProposal).first()).toHaveAttribute(
          'data-model',
          'ministral-3:8b'
        )
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-005: 6 GB is too small', async () => {
        await reachModelStep(page, desktopShell.open, 6)
        await expect(page.getByTestId(SCREEN.modelTooSmall)).toBeVisible()
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-040: 16 to 23 GB proposes Ministral 3 8B alone through Sovrium, two through Ollama', async () => {
        for (const memoryGb of [16, 20]) {
          await reachStepWith(
            page,
            desktopShell.open,
            ownRuntimeLaunch(memoryGb, OWN_RUNTIME_OFFERED)
          )
          const proposals = page.getByTestId(SCREEN.modelProposal)
          await expect(proposals.first()).toHaveAttribute('data-model', 'ministral-3:8b')
          await expect(proposals).toHaveCount(1)
          await expect(proposalOf(page, 'ministral-3:3b')).toHaveCount(0)
        }
        await reachModelStep(page, desktopShell.open, 16)
        const proposals = page.getByTestId(SCREEN.modelProposal)
        await expect(proposals).toHaveCount(2)
        await expect(proposals.nth(1)).toHaveAttribute('data-model', 'qwen3.5:9b')
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-002: the download starts, and Get Ollama opens its page', async () => {
        await reachModelStep(page, desktopShell.open, 16)
        await page.getByTestId(SCREEN.modelProposal).first().getByRole('button').click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'local_model_pull')
                ?.payload
          )
          .toEqual({ model: 'ministral-3:8b' })
        expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('ai_choice_write')
        await emitShellEvent(page, 'local-model:progress', progress('waiting-for-ollama'))
        await page.getByTestId(SCREEN.getOllama).click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'open_external')?.payload
          )
          .toEqual({ url: 'https://ollama.com/download' })
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-010: how far, the check, then ready', async () => {
        await emitShellEvent(page, 'local-model:progress', progress('downloading', 2.5e9, 5e9))
        const shown = page.getByTestId(SCREEN.modelProgress)
        await expect(shown).toHaveAttribute('data-phase', 'downloading')
        await expect(shown.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
        await emitShellEvent(page, 'local-model:progress', progress('verifying', 5e9, 5e9))
        await expect(shown).toHaveAttribute('data-phase', 'verifying')
        await emitShellEvent(page, 'local-model:progress', progress('ready', 5e9, 5e9))
        await expect(shown).toHaveAttribute('data-phase', 'ready')
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-004: the app is made at once, and the box waits for the model', async () => {
        await reachModelStep(page, desktopShell.open, 16)
        await page.getByTestId(SCREEN.modelProposal).first().getByRole('button').click()
        await emitShellEvent(page, 'local-model:progress', progress('downloading', 1e9, 5e9))
        await expect
          .poll(async () => commandsOf(await desktopShell.ipcCalls()))
          .toContain('app_create')
        const calls = commandsOf(await desktopShell.ipcCalls())
        expect(calls.indexOf('local_model_pull')).toBeLessThan(calls.indexOf('app_create'))
        await emitBuilderFrame(page, NEW_APP_READY)
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await expect(page.getByTestId(SCREEN.modelProgress)).toBeVisible()
        await expect(page.getByTestId(ID.send)).toBeDisabled()
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-011: Stop keeps how far it got, and choosing again goes on', async () => {
        await reachModelStep(page, desktopShell.open, 16)
        await page.getByTestId(SCREEN.modelProposal).first().getByRole('button').click()
        await emitShellEvent(page, 'local-model:progress', progress('downloading', 2e9, 5e9))
        const shown = page.getByTestId(SCREEN.modelProgress)
        await page.getByTestId(MODEL_CANCEL).click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'local_model_cancel')
                ?.payload
          )
          .toEqual({ model: 'ministral-3:8b' })
        await expect(shown.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40')
        await expect(page.getByTestId(MODEL_CANCEL)).toHaveCount(0)
        await page.getByTestId(SCREEN.modelProposal).first().getByRole('button').click()
        await expect
          .poll(async () =>
            commandsOf(await desktopShell.ipcCalls()).filter((cmd) => cmd === 'local_model_pull')
          )
          .toHaveLength(2)
        await emitShellEvent(page, 'local-model:progress', progress('downloading', 2.5e9, 5e9))
        await expect(shown.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-012: a download carried on shows in a window that never asked', async () => {
        await desktopShell.open('shell', OWN_ACCOUNT_WINDOW)
        await emitBuilderFrame(page, ATELIER_READY)
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await emitShellEvent(page, 'local-model:progress', progress('downloading', 3e9, 5e9))
        await expect(
          page.getByTestId(SCREEN.modelProgress).getByRole('progressbar')
        ).toHaveAttribute('aria-valuenow', '60')
        expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('local_model_pull')
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-013: Settings names the local model once ready', async () => {
        await page.getByTestId(SCREEN.openSettings).click()
        const ai = page.getByTestId(SCREEN.ai)
        const before = await ai.innerText()
        await emitShellEvent(page, 'local-model:progress', progress('ready', 5e9, 5e9))
        await expect(ai).not.toHaveText(before)
        expect(await ai.innerText()).not.toContain('ministral-3:8b')
        expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('ai_choice_write')
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-015: not offered, or unread, is Ollama’s step exactly', async () => {
        await reachAiChoice(page, desktopShell.open, ownRuntimeLaunch(16, OWN_RUNTIME_UNSIGNED))
        await expect
          .poll(async () => commandsOf(await desktopShell.ipcCalls()))
          .toContain('own_runtime_status')
        await expect(page.getByTestId(SCREEN.aiLocal)).toContainText(
          'Uses Ollama, set up with you.'
        )
        await page.getByTestId(SCREEN.aiLocal).click()
        await expect(page.getByTestId(SCREEN.modelStep)).toContainText(
          'Sovrium sets up Ollama and one model for you.'
        )
        await proposalOf(page, 'ministral-3:8b').getByRole('button').click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'local_model_pull')
                ?.payload
          )
          .toEqual({ model: 'ministral-3:8b' })
        expect(await countOf(desktopShell.ipcCalls, 'own_model_install')).toBe(0)
        await reachStepWith(
          page,
          desktopShell.open,
          ownRuntimeLaunch(
            16,
            OWN_RUNTIME_OFFERED,
            {},
            { failures: { own_runtime_status: 'This model cannot be downloaded here.' } }
          )
        )
        await expect(page.getByTestId(SCREEN.modelStep)).toContainText(
          'Sovrium sets up Ollama and one model for you.'
        )
        await proposalOf(page, 'ministral-3:8b').getByRole('button').click()
        await expect
          .poll(async () => commandsOf(await desktopShell.ipcCalls()))
          .toContain('local_model_pull')
        expect(await countOf(desktopShell.ipcCalls, 'own_model_install')).toBe(0)
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-016: offered, Sovrium downloads one model, proposed by memory', async () => {
        await reachAiChoice(page, desktopShell.open, ownRuntimeLaunch(16, OWN_RUNTIME_OFFERED))
        const card = page.getByTestId(SCREEN.aiLocal)
        await expect(card).toContainText(
          'Your business words stay on this computer. Sovrium sets it up for you.'
        )
        await expect(card).not.toContainText('Ollama')
        await card.click()
        const step = page.getByTestId(SCREEN.modelStep)
        await expect(step).toContainText('Sovrium downloads one model for you.')
        expect(await step.innerText()).not.toMatch(/ollama/i)
        const proposals = page.getByTestId(SCREEN.modelProposal)
        await expect(proposals.nth(0)).toHaveAttribute('data-model', 'ministral-3:8b')
        await expect(proposals.nth(0)).toContainText('5.2 GB to download')
        expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('own_model_install')
        await reachStepWith(page, desktopShell.open, ownRuntimeLaunch(24, OWN_RUNTIME_OFFERED))
        await expect(proposals.nth(0)).toHaveAttribute('data-model', 'ministral-3:14b')
        await expect(proposals.nth(1)).toHaveAttribute('data-model', 'ministral-3:8b')
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-018: installed through Sovrium, stopped, resumed, named in Settings', async () => {
        await reachStepWith(
          page,
          desktopShell.open,
          ownRuntimeLaunch(16, OWN_RUNTIME_OFFERED, {}, { pending: ['own_model_install'] })
        )
        await proposalOf(page, 'ministral-3:8b').getByRole('button').click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'own_model_install')
                ?.payload
          )
          .toEqual({ model: 'ministral-3:8b' })
        await emitShellEvent(page, 'local-model:progress', progress('downloading', 2e9, 5e9))
        const shown = page.getByTestId(SCREEN.modelProgress)
        await expect(shown).toContainText('Getting your AI ready… 40%')
        await page.getByTestId(MODEL_CANCEL).click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'own_model_cancel')
                ?.payload
          )
          .toEqual({ model: 'ministral-3:8b' })
        await expect(shown).toContainText('Download stopped at 40%.')
        await proposalOf(page, 'ministral-3:8b').getByRole('button').click()
        await expect.poll(() => countOf(desktopShell.ipcCalls, 'own_model_install')).toBe(2)
        await emitShellEvent(page, 'local-model:progress', progress('ready', 5e9, 5e9))
        await expect(shown).toContainText('Your AI is ready.')
        expect(await countOf(desktopShell.ipcCalls, 'local_model_pull')).toBe(0)
        await emitBuilderFrame(page, NEW_APP_READY)
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await page.getByTestId(SCREEN.openSettings).click()
        await expect(page.getByTestId(SCREEN.ai)).toContainText('Ministral 3 8B, on this computer')
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-019: a model already here is used with nothing to download', async () => {
        await reachStepWith(
          page,
          desktopShell.open,
          ownRuntimeLaunch(24, {
            ...OWN_RUNTIME_OFFERED,
            runtimeInstalled: true,
            runtimeSizeBytes: 0,
            models: [
              ownModel('ministral-3:8b', 'Ministral 3 8B', 5_200_000_000, true),
              ownModel('ministral-3:14b', 'Ministral 3 14B', 8_240_000_000),
            ],
          })
        )
        const eight = proposalOf(page, 'ministral-3:8b')
        await expect(eight).toContainText('Already on this computer')
        await eight.getByRole('button', { name: 'Use this model' }).click()
        await expect.poll(() => countOf(desktopShell.ipcCalls, 'own_model_install')).toBe(1)
        await expect(page.getByTestId(SCREEN.modelProgress)).toContainText('Your AI is ready.')
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-020: too little room refuses only that model', async () => {
        await reachStepWith(
          page,
          desktopShell.open,
          ownRuntimeLaunch(24, OWN_RUNTIME_OFFERED, { diskFreeGb: 6 })
        )
        const fourteen = proposalOf(page, 'ministral-3:14b')
        await expect(fourteen).toContainText('This computer has 6 GB free. It needs 8.3 GB.')
        await expect(fourteen.getByRole('button')).toBeDisabled()
        await expect(proposalOf(page, 'ministral-3:8b').getByRole('button')).toBeEnabled()
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-021: a person with Ollama can use it instead, and come back', async () => {
        await reachStepWith(
          page,
          desktopShell.open,
          ownRuntimeLaunch(16, OWN_RUNTIME_OFFERED, { ollamaInstalled: true })
        )
        const step = page.getByTestId(SCREEN.modelStep)
        await expect(step).toContainText('Ollama is already on this computer.')
        await page.getByTestId(USE_OLLAMA).click()
        await expect(step).toContainText('Sovrium sets up Ollama and one model for you.')
        await step.getByRole('button', { name: 'Back' }).click()
        await expect(step).toContainText('Sovrium downloads one model for you.')
        await page.getByTestId(USE_OLLAMA).click()
        await proposalOf(page, 'ministral-3:8b').getByRole('button').click()
        await expect
          .poll(async () => commandsOf(await desktopShell.ipcCalls()))
          .toContain('local_model_pull')
        expect(await countOf(desktopShell.ipcCalls, 'own_model_install')).toBe(0)
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-022: a damaged download says so, and Try again installs again', async () => {
        await reachStepWith(
          page,
          desktopShell.open,
          ownRuntimeLaunch(
            16,
            OWN_RUNTIME_OFFERED,
            {},
            { failures: { own_model_install: DAMAGED } }
          )
        )
        await proposalOf(page, 'ministral-3:8b').getByRole('button').click()
        const shown = page.getByTestId(SCREEN.modelProgress)
        await expect(shown).toContainText(DAMAGED)
        await shown.getByRole('button', { name: 'Try again' }).click()
        await expect.poll(() => countOf(desktopShell.ipcCalls, 'own_model_install')).toBe(2)
        expect(await countOf(desktopShell.ipcCalls, 'local_model_pull')).toBe(0)
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-024: the own runtime’s model is named as a model on this computer', async () => {
        await desktopShell.open('shell', OWN_RUNTIME_WINDOW)
        await emitBuilderFrame(page, { ...ATELIER_READY, provider: null })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await page.getByTestId(SCREEN.openSettings).click()
        const ai = page.getByTestId(SCREEN.ai)
        await expect(ai).toContainText('Ministral 3 8B, on this computer')
        await emitBuilderFrame(page, {
          ...ATELIER_READY,
          provider: { kind: 'openai-compatible', model: 'ministral-3:8b' },
        })
        await expect(ai).toContainText('Ministral 3 8B, on this computer')
        expect(await ai.innerText()).not.toMatch(/openai|account|ministral-3:8b/i)
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-027: a kept OpenAI-compatible account is named as that account, even with a local model’s name', async () => {
        await desktopShell.open('shell', OWN_COMPATIBLE_ACCOUNT_WINDOW)
        await emitBuilderFrame(page, {
          ...ATELIER_READY,
          provider: { kind: 'openai-compatible', model: 'ministral-3:8b' },
        })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await page.getByTestId(SCREEN.openSettings).click()
        const ai = page.getByTestId(SCREEN.ai)
        await expect(ai).toContainText('Your OpenAI-compatible account')
        expect(await ai.innerText()).not.toMatch(/on this computer|Ministral 3 8B/i)
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-028: a switch from the own runtime made in this window names the account', async () => {
        await desktopShell.open('shell', OWN_RUNTIME_WINDOW)
        await emitBuilderFrame(page, { ...ATELIER_READY, provider: null })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await page.getByTestId(SCREEN.openSettings).click()
        const ai = page.getByTestId(SCREEN.ai)
        await expect(ai).toContainText('Ministral 3 8B, on this computer')
        await ai.click()
        await page.getByTestId(SCREEN.aiChoice).getByTestId(SCREEN.aiOwnKey).click()
        const form = page.getByTestId(SCREEN.ownKeyForm)
        await form.getByTestId(SCREEN.ownKeyService).selectOption('openai-compatible')
        await form.getByTestId(SCREEN.ownKeyBaseUrl).fill(OWN_ACCOUNT_ADDRESS)
        await form.getByTestId(SCREEN.ownKeyModel).fill('ministral-3:8b')
        await form.getByTestId(SCREEN.ownKeyInput).fill(OWN_ACCOUNT_KEY)
        await page.getByTestId(SCREEN.ownKeySave).click()
        await expect.poll(() => countOf(desktopShell.ipcCalls, 'ai_choice_write')).toBe(1)
        await shellSwitchesToOwnAccount(page)
        await expect(ai).toContainText('Your OpenAI-compatible account')
        expect(await ai.innerText()).not.toMatch(/on this computer|Ministral 3 8B/i)
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-029: a switch made in another window names the account here', async () => {
        await desktopShell.open('shell', OWN_RUNTIME_WINDOW)
        await emitBuilderFrame(page, { ...ATELIER_READY, provider: null })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await shellSwitchesToOwnAccount(page)
        await page.getByTestId(SCREEN.openSettings).click()
        const ai = page.getByTestId(SCREEN.ai)
        await expect(ai).toContainText('Your OpenAI-compatible account')
        expect(await ai.innerText()).not.toMatch(/on this computer|Ministral 3 8B/i)
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-030: after the switch, no AI ready shows the builder’s own words', async () => {
        await desktopShell.open('shell', OWN_RUNTIME_WINDOW)
        await emitBuilderFrame(page, { ...ATELIER_READY, provider: null })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await shellSwitchesToOwnAccount(page)
        await page.getByTestId(ID.input).fill(MESSAGE_EN)
        await page.getByTestId(ID.send).click()
        await expect.poll(() => countOf(desktopShell.ipcCalls, 'builder_send')).toBe(1)
        await emitBuilderFrame(page, {
          v: 1,
          type: 'error',
          turnId: TURN,
          code: 'no-provider',
          text: BUILDER_NO_PROVIDER,
        })
        const error = page.getByTestId(ID.error)
        await expect(error).toContainText(BUILDER_NO_PROVIDER)
        await expect(error).not.toContainText('Your AI is starting on this computer')
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-031: a removed choice reads not chosen yet at once', async () => {
        await desktopShell.open('shell', OWN_RUNTIME_WINDOW)
        await emitBuilderFrame(page, { ...ATELIER_READY, provider: null })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await page.getByTestId(SCREEN.openSettings).click()
        const ai = page.getByTestId(SCREEN.ai)
        await expect(ai).toContainText('Ministral 3 8B, on this computer')
        await answerFromNowOn(page, 'ai_choice_read', { choice: null, hasKey: false })
        await emitShellEvent(page, 'ai-choice:changed', { choice: null })
        await expect(ai).toContainText('Not chosen yet')
        expect(await ai.innerText()).not.toMatch(/on this computer|Ministral 3 8B/i)
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-033: an unconfirmed Ollama after an account refuses with the builder’s own words', async () => {
        await desktopShell.open('shell', OWN_ACCOUNT_WINDOW)
        await emitBuilderFrame(page, {
          ...ATELIER_READY,
          provider: { kind: 'anthropic', model: 'claude-sonnet-4-5' },
          endpoint: null,
        })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await answerFromNowOn(page, 'ai_choice_read', {
          choice: { kind: 'ollama', model: 'ministral-3:8b' },
          hasKey: false,
        })
        await emitShellEvent(page, 'ai-choice:changed', {
          choice: { kind: 'ollama', model: 'ministral-3:8b' },
        })
        await emitBuilderFrame(page, { ...ATELIER_READY, provider: null, endpoint: null })
        await settled(page)
        await page.getByTestId(ID.input).fill(MESSAGE_EN)
        await page.getByTestId(ID.send).click()
        await expect.poll(() => countOf(desktopShell.ipcCalls, 'builder_send')).toBe(1)
        await emitBuilderFrame(page, {
          v: 1,
          type: 'error',
          turnId: TURN,
          code: 'no-provider',
          text: BUILDER_NO_PROVIDER,
        })
        const error = page.getByTestId(ID.error).last()
        await expect(error).toContainText(BUILDER_NO_PROVIDER)
        await expect(error).not.toContainText('Your AI is starting on this computer')
        await page.getByTestId(SCREEN.openSettings).click()
        const ai = page.getByTestId(SCREEN.ai)
        await expect(ai).toContainText('Ministral 3 8B, on this computer')
        expect(await ai.innerText()).not.toMatch(/claude|anthropic|account/i)
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-032: an own model that did not start after an account refuses with that sentence', async () => {
        await desktopShell.open('shell', OWN_ACCOUNT_WINDOW)
        await emitBuilderFrame(page, {
          ...ATELIER_READY,
          provider: { kind: 'anthropic', model: 'claude-sonnet-4-5' },
          endpoint: null,
        })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await answerFromNowOn(page, 'ai_choice_read', OWN_RUNTIME_CHOICE)
        await emitShellEvent(page, 'ai-choice:changed', {
          choice: { kind: 'sovrium-local', model: 'ministral-3:8b' },
        })
        await emitBuilderFrame(page, { ...ATELIER_READY, provider: null, endpoint: null })
        await emitShellEvent(page, 'own-runtime:state', {
          model: 'ministral-3:8b',
          state: 'failed',
          code: 'not-started',
        })
        await settled(page)
        await page.getByTestId(ID.input).fill(MESSAGE_EN)
        await page.getByTestId(ID.send).click()
        await expect.poll(() => countOf(desktopShell.ipcCalls, 'builder_send')).toBe(1)
        await emitBuilderFrame(page, {
          v: 1,
          type: 'error',
          turnId: TURN,
          code: 'no-provider',
          text: BUILDER_NO_PROVIDER,
        })
        const error = page.getByTestId(ID.error).last()
        await expect(error).toContainText(NOT_STARTED)
        await expect(error).not.toContainText('Your AI is starting on this computer')
        await expect(error).not.toContainText(BUILDER_NO_PROVIDER)
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-034: no AI is worded starting, not started, or in the builder’s words', async () => {
        await desktopShell.open('shell', OWN_RUNTIME_WINDOW)
        await emitBuilderFrame(page, { ...ATELIER_READY, provider: null, endpoint: null })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        const sendRefused = async (sent: number): Promise<void> => {
          await page.getByTestId(ID.input).fill(MESSAGE_EN)
          await page.getByTestId(ID.send).click()
          await expect.poll(() => countOf(desktopShell.ipcCalls, 'builder_send')).toBe(sent)
          await emitBuilderFrame(page, {
            v: 1,
            type: 'error',
            turnId: TURN,
            code: 'no-provider',
            text: BUILDER_NO_PROVIDER,
          })
        }
        const error = page.getByTestId(ID.error).last()
        await sendRefused(1)
        await expect(error).toContainText(
          'Your AI is starting on this computer. Send your message again in a moment.'
        )
        await emitShellEvent(page, 'own-runtime:state', {
          model: 'ministral-3:8b',
          state: 'failed',
          code: 'not-started',
        })
        await sendRefused(2)
        await expect(error).toContainText(NOT_STARTED)
        await expect(error).not.toContainText('Your AI is starting on this computer')
        await emitShellEvent(page, 'own-runtime:state', {
          model: 'ministral-3:8b',
          state: 'failed',
          code: 'not-offered',
        })
        await sendRefused(3)
        await expect(error).toContainText(BUILDER_NO_PROVIDER)
        await expect(error).not.toContainText('Your AI is starting on this computer')
        await expect(error).not.toContainText(NOT_STARTED)
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-025: a start that failed says so with the box open', async () => {
        await desktopShell.open('shell', OWN_RUNTIME_WINDOW)
        await emitBuilderFrame(page, { ...ATELIER_READY, provider: null })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await emitShellEvent(page, 'own-runtime:state', {
          model: 'ministral-3:8b',
          state: 'starting',
        })
        const line = page.getByTestId(SCREEN.modelProgress)
        await expect(line).toContainText(STARTING_LINE)
        await emitShellEvent(page, 'own-runtime:state', {
          model: 'ministral-3:8b',
          state: 'failed',
          code: 'not-started',
        })
        await expect(line).toContainText(NOT_STARTED)
        await page.getByTestId(ID.input).fill(MESSAGE_EN)
        await expect(page.getByTestId(ID.send)).toBeEnabled()
        await desktopShell.open('shell', OWN_RUNTIME_WINDOW)
        await emitBuilderFrame(page, { ...ATELIER_READY, provider: null })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await emitShellEvent(page, 'own-runtime:state', {
          model: 'ministral-3:8b',
          state: 'starting',
        })
        await expect(line).toContainText(STARTING_LINE)
        await emitShellEvent(page, 'own-runtime:state', {
          model: 'ministral-3:8b',
          state: 'failed',
          code: 'cancelled',
        })
        await expect(page.getByText(STARTING_LINE)).toHaveCount(0)
        await expect(page.getByText(NOT_STARTED)).toHaveCount(0)
        await page.getByTestId(ID.input).fill(MESSAGE_EN)
        await expect(page.getByTestId(ID.send)).toBeEnabled()
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-035: a model that stopped on its own says so, with Try again and the box open', async () => {
        await ownRuntimeStoppedOnItsOwn(page, desktopShell.open)
        const line = page.getByTestId(SCREEN.modelProgress)
        await expect(line).toHaveAttribute('data-phase', 'failed')
        await expect(line).toContainText(EXITED)
        await expect(page.getByText(STARTING_LINE)).toHaveCount(0)
        await expect(line.getByRole('button', { name: 'Try again' })).toBeVisible()
        await page.getByTestId(ID.input).fill(MESSAGE_EN)
        await expect(page.getByTestId(ID.send)).toBeEnabled()
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-036: Try again keeps the same model again, and downloads nothing', async () => {
        const line = page.getByTestId(SCREEN.modelProgress)
        expect(await keptAgain(desktopShell.ipcCalls)).toHaveLength(0)
        await line.getByRole('button', { name: 'Try again' }).click()
        await expect.poll(() => keptAgain(desktopShell.ipcCalls)).toHaveLength(1)
        expect((await keptAgain(desktopShell.ipcCalls))[0]).toMatchObject({
          choice: { kind: 'sovrium-local', model: 'ministral-3:8b' },
        })
        expect(await countOf(desktopShell.ipcCalls, 'own_model_install')).toBe(0)
        expect(await countOf(desktopShell.ipcCalls, 'local_model_pull')).toBe(0)
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-037: the line saying it did not start offers Try again, which keeps the same model again', async () => {
        await desktopShell.open('shell', OWN_RUNTIME_KEPT_WINDOW)
        await emitBuilderFrame(page, { ...ATELIER_READY, provider: null })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await emitShellEvent(page, 'own-runtime:state', {
          model: 'ministral-3:8b',
          state: 'starting',
        })
        await emitShellEvent(page, 'own-runtime:state', {
          model: 'ministral-3:8b',
          state: 'failed',
          code: 'not-started',
        })
        const line = page.getByTestId(SCREEN.modelProgress)
        await expect(line).toContainText(NOT_STARTED)
        await line.getByRole('button', { name: 'Try again' }).click()
        await expect.poll(() => keptAgain(desktopShell.ipcCalls)).toHaveLength(1)
        expect((await keptAgain(desktopShell.ipcCalls))[0]).toMatchObject({
          choice: { kind: 'sovrium-local', model: 'ministral-3:8b' },
        })
        expect(await countOf(desktopShell.ipcCalls, 'own_model_install')).toBe(0)
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-023: the box waits while the AI starts, and opens once it runs', async () => {
        await desktopShell.open('shell', OWN_RUNTIME_WINDOW)
        await emitBuilderFrame(page, { ...ATELIER_READY, locale: 'fr', provider: null })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        const input = page.getByTestId(ID.input)
        await input.fill(MESSAGE_FR)
        await emitShellEvent(page, 'own-runtime:state', {
          model: 'ministral-3:8b',
          state: 'starting',
        })
        await expect(page.getByTestId(SCREEN.modelProgress)).toContainText(STARTING_LINE_FR)
        await expect(page.getByTestId(ID.send)).toBeDisabled()
        await input.press('Enter')
        await expect(input).toHaveValue(MESSAGE_FR)
        await emitShellEvent(page, 'own-runtime:state', {
          model: 'ministral-3:8b',
          state: 'running',
        })
        await expect(page.getByText(STARTING_LINE_FR)).toHaveCount(0)
        await page.getByTestId(ID.send).click()
        await expect.poll(() => countOf(desktopShell.ipcCalls, 'builder_send')).toBe(1)
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-026: a window that missed the start says the AI is starting', async () => {
        await desktopShell.open('shell', OWN_RUNTIME_WINDOW)
        await emitBuilderFrame(page, { ...ATELIER_READY, locale: 'fr', provider: null })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await expect(page.getByTestId(SCREEN.modelProposal)).toHaveCount(0)
        await page.getByTestId(ID.input).fill(MESSAGE_FR)
        await page.getByTestId(ID.send).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'error',
          turnId: TURN,
          code: 'no-provider',
          text: 'Choisis d’abord une IA : ouvre les Réglages pour en choisir une.',
        })
        const error = page.getByTestId(ID.error)
        await expect(error).toContainText(
          'Ton IA démarre sur cet ordinateur. Renvoie ton message dans un instant.'
        )
        await expect(error).not.toContainText('Choisis d’abord une IA')
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-038: a message refused after the model stopped on its own reads that stop, in French, and starts nothing', async () => {
        await ownRuntimeStoppedOnItsOwn(page, desktopShell.open, 'fr')
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        await page.getByTestId(ID.input).fill(MESSAGE_FR)
        await page.getByTestId(ID.send).click()
        await expect.poll(() => countOf(desktopShell.ipcCalls, 'builder_send')).toBe(1)
        await emitBuilderFrame(page, {
          v: 1,
          type: 'error',
          turnId: TURN,
          code: 'no-provider',
          text: BUILDER_NO_PROVIDER_FR,
        })
        const error = page.getByTestId(ID.error).last()
        await expect(error).toContainText(EXITED_FR)
        await expect(error).not.toContainText('Choisis d’abord une IA')
        expect(await keptAgain(desktopShell.ipcCalls)).toHaveLength(0)
        await expect(page.getByTestId(SCREEN.modelProgress)).toContainText(EXITED_FR)
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-044: a model that stops during a request that had changed the app leaves the builder’s words', async () => {
        await expectBuilderWordsKeptAfterAChange(page, desktopShell)
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-041: a Ministral 3 3B kept through Ollama is still named in Settings', async () => {
        await desktopShell.open('shell', OLLAMA_3B_WINDOW)
        await emitBuilderFrame(page, {
          ...ATELIER_READY,
          provider: { kind: 'ollama', model: 'ministral-3:3b' },
        })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await page.getByTestId(SCREEN.openSettings).click()
        await expect(page.getByTestId(SCREEN.ai)).toContainText('Ministral 3 3B, on this computer')
        expect(await keptAgain(desktopShell.ipcCalls)).toHaveLength(0)
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-042: the local label, once, under the model step’s title, by both doors', async () => {
        for (const fixture of [FIRST_LAUNCH, ownRuntimeLaunch(16, OWN_RUNTIME_OFFERED)]) {
          await reachStepWith(page, desktopShell.open, fixture)
          const step = await page.getByTestId(SCREEN.modelStep).innerText()
          expectReadInOrder(step, [MODEL_STEP_TITLE, LOCAL_LABEL, 'Ministral 3 8B'])
          expect(step.split(LOCAL_LABEL).length - 1).toBe(1)
        }
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-043: each proposal shows the score it was handed in the desktop builder, and none without one', async () => {
        await reachStepWith(page, desktopShell.open, {
          responses: {
            ...FIRST_LAUNCH.responses,
            machine_facts: { ...machineFacts(16), ...HANDED_SCORES },
          },
        })
        const ministral = proposalOf(page, 'ministral-3:8b')
        await expect(ministral).toContainText(scoreLine(30, 48, 5, 6))
        expect((await ministral.innerText()).match(/Measured score/g)).toHaveLength(1)
        await expect(proposalOf(page, 'qwen3.5:9b')).toBeVisible()
        await expect(proposalOf(page, 'qwen3.5:9b')).not.toContainText(MEASURED_SCORE)
        await reachStepWith(
          page,
          desktopShell.open,
          ownRuntimeLaunch(24, OWN_RUNTIME_OFFERED, HANDED_SCORES)
        )
        expectReadInOrder(await proposalOf(page, 'ministral-3:8b').innerText(), [
          'to download',
          scoreLine(30, 48, 5, 6),
        ])
        await expect(proposalOf(page, 'ministral-3:14b')).toBeVisible()
        await expect(proposalOf(page, 'ministral-3:14b')).not.toContainText(MEASURED_SCORE)
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-039: under 16 GB no model is proposed, by either door, and the card names 16 GB', async () => {
        for (const memoryGb of [8, 12]) {
          await reachModelStep(page, desktopShell.open, memoryGb)
          const tooSmall = page.getByTestId(SCREEN.modelTooSmall)
          await expect(tooSmall).toContainText(TOO_SMALL_TITLE)
          await expect(tooSmall).toContainText(TOO_SMALL_BODY)
          await expect(page.getByTestId(SCREEN.modelProposal)).toHaveCount(0)
          await expect(
            page.getByTestId(SCREEN.modelStep).getByTestId(SCREEN.aiOwnKey)
          ).toContainText('Use my own account')
          await reachStepWith(
            page,
            desktopShell.open,
            ownRuntimeLaunch(memoryGb, OWN_RUNTIME_OFFERED)
          )
          await expect(page.getByTestId(SCREEN.modelTooSmall)).toContainText(TOO_SMALL_BODY)
          await expect(page.getByTestId(SCREEN.modelProposal)).toHaveCount(0)
          expect(await countOf(desktopShell.ipcCalls, 'own_model_install')).toBe(0)
        }
        // From here on, the page reads a French computer: the steps after this one are French.
        await page.addInitScript(() =>
          Object.defineProperty(navigator, 'languages', { get: () => ['fr-FR', 'fr'] })
        )
        await reachModelStep(page, desktopShell.open, 12)
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        await expect(page.getByTestId(SCREEN.modelTooSmall)).toContainText(TOO_SMALL_BODY_FR)
        await expect(page.getByTestId(SCREEN.modelProposal)).toHaveCount(0)
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-017: on a French computer, each download in French units', async () => {
        await reachStepWith(page, desktopShell.open, ownRuntimeLaunch(16, OWN_RUNTIME_OFFERED))
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        await expect(page.getByTestId(SCREEN.modelStep)).toContainText(
          'Sovrium télécharge un modèle pour toi.'
        )
        await expect(proposalOf(page, 'ministral-3:8b')).toContainText(/5,2\sGo à télécharger/)
        expect(await countOf(desktopShell.ipcCalls, 'own_model_install')).toBe(0)
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-042: on a French computer, the local label once under the title', async () => {
        await reachStepWith(page, desktopShell.open, FIRST_LAUNCH)
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        const step = await page.getByTestId(SCREEN.modelStep).innerText()
        expectReadInOrder(step, [MODEL_STEP_TITLE_FR, LOCAL_LABEL_FR, 'Ministral 3 8B'])
        expect(step.split(LOCAL_LABEL_FR).length - 1).toBe(1)
      })

      await test.step('APP-DESKTOP-DOWNLOAD-MODEL-043: on a French computer, the score with the same figures', async () => {
        await reachStepWith(page, desktopShell.open, {
          responses: {
            ...FIRST_LAUNCH.responses,
            machine_facts: { ...machineFacts(16), ...HANDED_SCORES },
          },
        })
        await expect(proposalOf(page, 'ministral-3:8b')).toContainText(
          /Score mesuré\s?:\s30 tâches sur 48 réussies, 5 contrôles de sécurité sur 6 réussis\./
        )
        await expect(proposalOf(page, 'qwen3.5:9b')).not.toContainText(MEASURED_SCORE)
      })
    }
  )
})
