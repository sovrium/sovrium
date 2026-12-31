/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

/**
 * Shared pieces of the desktop window's panel specs (`specs/desktop/`).
 *
 * The window's front end is opened by the desktop shell harness with its IPC
 * mocked. The builder's frames reach the panel as the event `builder:event`
 * (the native side validates each frame and removes its key first); a spec
 * plays the native side by emitting those events into the page. The panel
 * answers through the `builder_*` commands, recorded by the harness.
 *
 * The panel's parts are found by `data-testid`, never by their words: the words
 * are the interface copy, which changes with the design, while these handles
 * are the contract between the specs and the panel. The list is
 * {@link PANEL_TEST_IDS}.
 */

/** The panel's handles, the contract the specs and the panel share. */
export const PANEL_TEST_IDS = {
  panel: 'panel',
  appName: 'panel-app-name',
  appLogo: 'panel-app-logo',
  hide: 'panel-hide',
  rail: 'panel-rail',
  railLogo: 'rail-app-logo',
  tabChat: 'tab-chat',
  tabContext: 'tab-context',
  tabHistory: 'tab-history',
  input: 'chat-input',
  send: 'chat-send',
  stop: 'chat-stop',
  plan: 'chat-plan',
  question: 'chat-question',
  choice: 'chat-question-choice',
  confirm: 'confirm-card',
  confirmLoss: 'confirm-loss',
  confirmYes: 'confirm-yes',
  confirmNo: 'confirm-no',
  step: 'progress-step',
  change: 'change-card',
  changeShow: 'change-show',
  stopped: 'stopped-card',
  error: 'error-card',
  historyEntry: 'history-entry',
  historyGoBack: 'history-go-back',
  contextTerm: 'context-term',
  contextRule: 'context-rule',
  pasteGuard: 'chat-paste-guard',
} as const

/** The IPC answers of a window whose builder is running: every command accepted. */
export const RUNNING_WINDOW = {
  responses: {
    shell_snapshot: { state: { kind: 'idle' }, project: null, engine: null },
    settings_read: {
      activeProject: null,
      recents: [],
      port: null,
      openInBrowser: false,
      checkUpdates: true,
    },
    bundle_pending: null,
    builder_send: null,
    builder_stop: null,
    builder_finish: null,
    builder_consent: null,
    builder_decline: null,
    builder_restore: null,
    builder_read: null,
    builder_rename: null,
    app_pane_layout: null,
    app_pane_show: null,
  },
} as const

/** Hand the panel one builder frame, as the native side does (key already removed). */
export async function emitBuilderFrame(
  page: Page,
  frame: Readonly<Record<string, unknown>>
): Promise<void> {
  await page.evaluate(async (payload) => {
    const internals = (
      window as unknown as {
        readonly __TAURI_INTERNALS__: {
          readonly invoke: (
            cmd: string,
            args: Readonly<Record<string, unknown>>
          ) => Promise<unknown>
        }
      }
    ).__TAURI_INTERNALS__
    await internals.invoke('plugin:event|emit', { event: 'builder:event', payload })
  }, frame)
}

/** The studio's crescent mark, as `ready` carries it. */
export const ATELIER_LOGO = {
  mediaType: 'image/svg+xml',
  base64: Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M40 8a24 24 0 1 0 16 40A20 20 0 0 1 40 8z" fill="#1f2a44"/></svg>'
  ).toString('base64'),
} as const

/** `ready` for Atelier Lune on a local model, as the builder sends it. */
export const ATELIER_READY = {
  v: 1,
  type: 'ready',
  app: { name: 'Atelier Lune', logo: ATELIER_LOGO },
  locale: 'en',
  provider: { kind: 'ollama', model: 'ministral-3:8b' },
  endpoint: { version: '0.40.24' },
} as const

export const TURN = '3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b'
export const QUESTION = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d'
export const PLAN = 'c1d2e3f4-a5b6-4c7d-8e9f-a0b1c2d3e4f5'
export const CHANGE = 'e5f6a7b8-c9d0-4e1f-9a2b-3c4d5e6f7a8b'
export const CHECKPOINT = '0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e'
export const PLAN_HASH = '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08'

/** The handles of the screens around the panel: Welcome, the AI choice, Settings, the apps menu. */
export const SCREEN_TEST_IDS = {
  welcome: 'welcome',
  welcomeDoor: 'welcome-door',
  welcomeLanguage: 'welcome-language',
  aiChoice: 'ai-choice',
  aiLocal: 'ai-choice-local',
  aiOwnKey: 'ai-choice-own-key',
  aiCloud: 'ai-choice-cloud',
  aiCloudWaitlist: 'ai-cloud-waitlist',
  modelStep: 'model-step',
  modelProposal: 'model-proposal',
  modelTooSmall: 'model-too-small',
  modelProgress: 'model-progress',
  getOllama: 'model-get-ollama',
  ownKeyForm: 'own-key-form',
  ownKeyService: 'own-key-service',
  ownKeyInput: 'own-key-input',
  ownKeyBaseUrl: 'own-key-base-url',
  ownKeyModel: 'own-key-model',
  ownKeySave: 'own-key-save',
  ownKeyError: 'own-key-error',
  welcomeAiInUse: 'welcome-ai-in-use',
  openSettings: 'panel-settings',
  settings: 'settings',
  settingsAppPart: 'settings-app-part',
  settingsSovriumPart: 'settings-sovrium-part',
  putOnline: 'settings-row-put-online',
  hostYourself: 'settings-row-host-yourself',
  secrets: 'settings-row-secrets',
  folder: 'settings-row-folder',
  ai: 'settings-row-ai',
  ownTool: 'settings-row-own-tool',
  language: 'settings-row-language',
  updates: 'settings-row-updates',
  appsMenu: 'apps-menu',
  appsMenuApp: 'apps-menu-app',
  appsMenuNew: 'apps-menu-new',
  appsMenuOpen: 'apps-menu-open',
  appsMenuRename: 'apps-menu-rename',
  name: 'settings-row-name',
  renameInput: 'rename-input',
  renameSave: 'rename-save',
  renameCancel: 'rename-cancel',
  renameError: 'rename-error',
  updateMessage: 'update-message',
  updateInstall: 'update-install',
  updateLater: 'update-later',
  updateCancel: 'update-cancel',
  railUpdate: 'rail-update',
  updateCheck: 'update-check',
  updateAnswer: 'update-answer',
} as const

/**
 * What the native side says about this computer, by memory size. `localAi` is whether
 * an AI on this computer may be offered here: `false` on Windows (DEC-1971).
 * `measuredScores` are the local models' published scores, read from the shipped
 * catalogue on every system (DEC-1983): none by default, so a spec that reads no score
 * is unchanged.
 */
export const machineFacts = (memoryGb: number) => ({
  memoryGb,
  diskFreeGb: 120,
  ollamaInstalled: false,
  localAi: true,
  measuredScores: [] as readonly MeasuredScore[],
})

/** One measured score of a local model, as `machine_facts` answers it (DEC-1983). */
export interface MeasuredScore {
  readonly model: string
  readonly context: string
  readonly tasksPassed: number
  readonly tasksTotal: number
  readonly safetyPassed: number
  readonly safetyTotal: number
  readonly harnessVersion: number
  readonly measuredOn: string
}

/**
 * Each of `texts` reads in `whole`, in this order: each is looked for after the
 * one before it, so a word also said earlier (Sovrium Cloud AI in a line above
 * its own card) is not mistaken for the later one.
 */
export function expectReadInOrder(whole: string, texts: readonly string[]): void {
  let from = 0
  for (const text of texts) {
    const at = whole.indexOf(text, from)
    expect(at, `"${text}" after position ${String(from)} in: ${whole}`).toBeGreaterThanOrEqual(from)
    from = at + text.length
  }
}

/** A measured score in the desktop builder's context, with the figures a spec chooses. */
export const measuredScore = (
  model: string,
  tasks: readonly [passed: number, total: number],
  safety: readonly [passed: number, total: number],
  context = 'builder'
): MeasuredScore => ({
  model,
  context,
  tasksPassed: tasks[0],
  tasksTotal: tasks[1],
  safetyPassed: safety[0],
  safetyTotal: safety[1],
  harnessVersion: 1,
  measuredOn: '2026-01-15',
})

/**
 * A published score whose figures are plainly not the shipped ones: the mocked
 * window holds only what `machine_facts` hands it, so a spec never names the
 * shipped row, which moves each time the model is measured again.
 */
export const HANDED_MEASURED_SCORE = measuredScore('ministral-3:8b', [31, 48], [6, 6])

/** A first launch: no app yet, every command the screens use answered. */
export const FIRST_LAUNCH = {
  responses: {
    ...RUNNING_WINDOW.responses,
    machine_facts: machineFacts(16),
    open_external: null,
    reveal_app_folder: null,
    apps_list: [],
    ai_choice_read: { choice: null, hasKey: false },
    ai_choice_write: { choice: null, hasKey: true },
    local_model_pull: null,
    local_model_cancel: null,
    app_create: { id: 'nouvelle-app' },
    open_welcome_window: null,
    apps_open: { opened: true },
    apps_open_existing: { opened: false },
  },
} as const

/** The local model on this computer, as `ai_choice_read` answers it once kept. */
export const LOCAL_CHOICE = {
  choice: { kind: 'ollama', model: 'ministral-3:8b', baseUrl: 'http://127.0.0.1:11434' },
  hasKey: false,
} as const

/** Hand the window one native event (`local-model:progress`, ...), as the native side emits it. */
export async function emitShellEvent(
  page: Page,
  event: string,
  payload: Readonly<Record<string, unknown>>
): Promise<void> {
  await page.evaluate(
    async ({ name, body }) => {
      const internals = (
        window as unknown as {
          readonly __TAURI_INTERNALS__: {
            readonly invoke: (
              cmd: string,
              args: Readonly<Record<string, unknown>>
            ) => Promise<unknown>
          }
        }
      ).__TAURI_INTERNALS__
      await internals.invoke('plugin:event|emit', { event: name, payload: body })
    },
    { name: event, body: payload }
  )
}

/** The commands the page sent, by name, in order. */
export const commandsOf = (calls: ReadonlyArray<{ readonly cmd: string }>): readonly string[] =>
  calls.map((call) => call.cmd)

/** A running window whose list holds the studio and the bakery. */
export const STUDIO_WINDOW = {
  responses: {
    ...FIRST_LAUNCH.responses,
    apps_list: [
      {
        id: 'atelier-lune',
        name: 'Atelier Lune',
        logo: ATELIER_LOGO,
        here: true,
        openElsewhere: false,
      },
      {
        id: 'boulangerie-martin',
        name: 'Boulangerie Martin',
        logo: null,
        here: false,
        openElsewhere: true,
      },
    ],
    ai_choice_read: LOCAL_CHOICE,
  },
} as const

/**
 * Scroll a region of the panel to its end the way a person does: the mouse wheel
 * over it. Never a scripted scroll (`scrollIntoView`), which also moves a region
 * whose overflow is hidden and would pass on the very bug a spec is guarding.
 */
export async function wheelToEnd(page: Page, region: Locator): Promise<void> {
  await region.hover()
  for (let turn = 0; turn < 10; turn += 1) {
    await page.mouse.wheel(0, 1200)
  }
}

/** The same, upward: back to the region's start. */
export async function wheelToStart(page: Page, region: Locator): Promise<void> {
  await region.hover()
  for (let turn = 0; turn < 10; turn += 1) {
    await page.mouse.wheel(0, -1200)
  }
}

/**
 * Expect `item` to be on screen and inside `container` (the panel, or Settings
 * in its place): reached by scrolling, not cut off below the window or under
 * the container's edge.
 */
export async function expectShownWithin(item: Locator, container: Locator): Promise<void> {
  await expect(item).toBeInViewport()
  const panel = await container.boundingBox()
  const box = await item.boundingBox()
  expect(panel, 'the container is not on screen').not.toBeNull()
  expect(box, 'the item is not on screen').not.toBeNull()
  expect(Math.round(box?.y ?? -1) + Math.round(box?.height ?? 0)).toBeLessThanOrEqual(
    Math.round((panel?.y ?? 0) + (panel?.height ?? 0)) + 1
  )
}
