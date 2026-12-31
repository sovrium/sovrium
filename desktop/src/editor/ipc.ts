/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The editor's commands to the native side, over the same Tauri IPC the
 * shell's other views use (`../bridge.ts`). Each `builder_*` command becomes
 * one frame on the builder's stdin (`BUILDER_PANEL_COMMANDS` in the frozen
 * contract); the others are the window's own: the apps list, what the computer
 * can run, a link opened in the person's browser, the app's folder revealed.
 *
 * Nothing here writes the app's configuration: the builder does, from the
 * person's words, and only after their yes when the plan asks for one; a name
 * typed in Rename is handed to the builder, which judges and writes it. No
 * consent token crosses from the page either: `builder_consent` names the plan
 * the person agreed to, and the native side holds the token.
 *
 * Kept free of the frame decoder so the shell's first chunk can route on
 * `apps_list` without bundling the schema runtime.
 */

import { invoke } from '@tauri-apps/api/core'
import { listenHere } from '../own-events'
import { errorText } from '../bridge'
import type {
  AiChoice,
  AiChoiceChange,
  AiChoiceView,
  DeclaredSecret,
  ListedApp,
  LocalModelProgress,
  MachineFacts,
  NextStep,
  OwnRuntimeStartState,
  OwnRuntimeStatus,
  ReadyGroup,
  StartDoor,
  StartProgress,
  StartReport,
  StartTool,
  UpdateAnswer,
  UpdateView,
} from './model'

/** Listen to one of this window's events; returns the way to stop listening. */
const listening = <T>(event: string, onPayload: (payload: T) => void): (() => void) => {
  const unlisten = listenHere<T>(event, (heard) => onPayload(heard.payload)).catch(() => undefined)
  return () => {
    void unlisten.then((stop) => stop?.())
  }
}

/** The `ready` frame of this window's running builder, or `null` while it has sent none. */
export const builderReady = (): Promise<unknown> => invoke('builder_ready')

/**
 * The person's words, as a new request or as the reply to a question, which
 * stays in the request `id` that asked it.
 */
export const builderSend = (
  text: string,
  reply?: { readonly inReplyTo: string; readonly id?: string }
): Promise<unknown> => invoke('builder_send', { text, ...reply })

export const builderStop = (turnId: string): Promise<unknown> => invoke('builder_stop', { turnId })

export const builderConsent = (planId: string, planHash: string): Promise<unknown> =>
  invoke('builder_consent', { planId, planHash })

export const builderDecline = (planId: string): Promise<unknown> =>
  invoke('builder_decline', { planId })

export const builderRestore = (checkpointId: string): Promise<unknown> =>
  invoke('builder_restore', { checkpointId })

/**
 * Ask what the Context or History tab lists, or the app's previous
 * conversation; the answer comes back as a frame with this id.
 */
export const builderRead = (
  id: string,
  what: 'context' | 'history' | 'conversation'
): Promise<unknown> => invoke('builder_read', { id, what })

/**
 * Rename the app by hand (DEC-1939): the name the person typed, trimmed. The
 * builder judges and writes it, and answers with a `renamed` frame carrying
 * this id; the page never writes the configuration.
 */
export const builderRename = (id: string, name: string): Promise<unknown> =>
  invoke('builder_rename', { id, name })

/** Open an address in the person's own browser, never in this window. */
export const openExternal = (url: string): Promise<unknown> => invoke('open_external', { url })

/** Show the app's folder in the computer's file browser. */
export const revealAppFolder = (): Promise<unknown> => invoke('reveal_app_folder')

/** "Your apps": every app the person has, and which window shows it. */
export const appsList = (): Promise<readonly ListedApp[]> => invoke('apps_list')

/** What this computer can run: memory, free disk, whether Ollama is installed. */
export const machineFacts = (): Promise<MachineFacts> => invoke('machine_facts')

/** The AI every app uses, as the native side keeps it; never the key itself. */
export const aiChoiceRead = (): Promise<AiChoiceView> => invoke('ai_choice_read')

/**
 * Keep a choice of AI for every app (DEC-1933 point 6): the person's own
 * account with its key, which goes to the native side only, or the kept local
 * model again, with no key.
 */
export const aiChoiceWrite = (choice: AiChoice, apiKey?: string): Promise<AiChoiceView> =>
  invoke('ai_choice_write', apiKey === undefined ? { choice } : { choice, apiKey })

/**
 * Choose a local model by downloading it (DEC-1933 point 5): resolves once it
 * is ready, when the native side has kept it as the AI of every app; its steps
 * arrive as `local-model:progress`.
 */
export const localModelPull = (model: string): Promise<unknown> =>
  invoke('local_model_pull', { model })

/**
 * Make the app in this window through a door (DEC-1933 point 1, DEC-1955 point 2): from the
 * person's words, a ready-made app, a tool's export file, or a confirmed link. No path crosses;
 * the tool door answers what came across; it and an app of the catalogue, the first next step.
 */
export const appCreate = (
  door: StartDoor
): Promise<{
  readonly id: string
  readonly report?: StartReport
  readonly next?: NextStep
}> => invoke('app_create', door)

/** The tools whose data Sovrium brings over. */
export const startToolsList = (): Promise<readonly StartTool[]> => invoke('start_tools_list')

/** The ready-made apps, grouped by the person's need; none while too few passed the bar. */
export const startReadyList = (): Promise<readonly ReadyGroup[]> => invoke('start_ready_list')

/** Every app offered by need, ready-made or not. */
export const startCatalogueList = (): Promise<readonly ReadyGroup[]> =>
  invoke('start_catalogue_list')

/** The computer's file picker, for a tool's export file; the panel learns only whether one was chosen. */
export const startToolFile = (tool: string): Promise<{ readonly chosen: boolean }> =>
  invoke('start_tool_file', { tool })

/** Stop the start under way: the native side removes the half-made app. */
export const startCancel = (): Promise<unknown> => invoke('start_cancel')

/** A confirmed link to a ready-made app that reached this window before it listened, taken once. */
export const startLinkPending = (): Promise<{
  readonly door: 'template'
  readonly template: string
} | null> => invoke('start_link_pending')

/** Each step of a start under way in this window; returns the way to stop listening. */
export const onStartProgress = (onStep: (step: StartProgress) => void): (() => void) =>
  listening<StartProgress>('start:progress', onStep)

/** A confirmed link to a ready-made app, as it arrives; returns the way to stop listening. */
export const onStartLink = (
  onLink: (link: { readonly door: 'template'; readonly template: string }) => void
): (() => void) => listening('start:link', onLink)

/** The passwords and keys the open app asks for, each set or not; never a value. */
export const appSecretsList = (): Promise<readonly DeclaredSecret[]> => invoke('app_secrets_list')

/** Keep one value for the open app only; nothing is answered back. */
export const appSecretWrite = (name: string, value: string): Promise<unknown> =>
  invoke('app_secret_write', { name, value })

/** Remove the value kept under `name` for the open app. */
export const appSecretRemove = (name: string): Promise<unknown> =>
  invoke('app_secret_remove', { name })

/** Stop a model's download; what arrived is kept, and choosing it again continues. */
export const localModelCancel = (model: string): Promise<unknown> =>
  invoke('local_model_cancel', { model })

/** What Sovrium's own model runtime offers on this computer (ADR-166). */
export const ownRuntimeStatus = (): Promise<OwnRuntimeStatus> => invoke('own_runtime_status')

/**
 * Choose a model of Sovrium's own runtime by installing it, the runtime with it
 * when needed: resolves once it is ready and kept as the AI of every app, or
 * rejects with one sentence; its steps arrive as `local-model:progress`.
 */
export const ownModelInstall = (model: string): Promise<unknown> =>
  invoke('own_model_install', { model })

/** Stop an install of the own runtime; what arrived is kept, and choosing it again continues. */
export const ownModelCancel = (model: string): Promise<unknown> =>
  invoke('own_model_cancel', { model })

/** The own runtime starting, running or not started; returns the way to stop listening. */
export const onOwnRuntimeState = (onState: (state: OwnRuntimeStartState) => void): (() => void) =>
  listening('own-runtime:state', onState)

/** The kept AI, each time the native side writes or removes it; returns the way to stop listening. */
export const onAiChoiceChanged = (onChange: (change: AiChoiceChange) => void): (() => void) =>
  listening('ai-choice:changed', onChange)

/** "Try again" on the refused line: the app is asked once more to sign its window in. */
export const appPaneSignInRetry = (): Promise<unknown> => invoke('app_pane_sign_in_retry', {})

/** "New app": the Welcome window, focused if already open. */
export const openWelcomeWindow = (): Promise<unknown> => invoke('open_welcome_window')

/** Another app of the list: its window brought forward, else opened. */
export const appsOpen = (id: string): Promise<unknown> => invoke('apps_open', { id })

/** "Open an app I already have": the computer's own folder picker; the panel never sees a path. */
export const appsOpenExisting = (): Promise<{ readonly opened: boolean; readonly id?: string }> =>
  invoke('apps_open_existing', {})

/** "Show me": the app on the right opens that page of the app. */
export const appPaneShow = (path: string): Promise<unknown> => invoke('app_pane_show', { path })

/** The width the panel (or its rail) takes, so the app fills exactly the rest of the window. */
export const appPaneLayout = (panelWidth: number): Promise<unknown> =>
  invoke('app_pane_layout', { panelWidth })

/** The native side's report on a download; returns the way to stop listening. */
export const onLocalModelProgress = (
  onProgress: (progress: LocalModelProgress) => void
): (() => void) => listening('local-model:progress', onProgress)

/** A command that failed leaves the screen as it was; the native side reports its own failures. */
export const quietly = (command: Promise<unknown>): void => {
  void command.catch(() => undefined)
}

/**
 * A command whose refusal the screen shows: it rejects with the native side's
 * one sentence (`errorText`), ready to draw as is.
 */
export const saying = <T>(command: Promise<T>): Promise<T> =>
  command.catch((error: unknown) => Promise.reject(errorText(error)))

/** What the person can do that has no command yet: the view shows it, nothing is sent. */
export const noCommandYet = (): void => undefined

/** Sovrium's own update, as the native side knows it now. Asks nothing of the network. */
export const updateRead = (): Promise<UpdateView> => invoke('update_read')

/** Every window hears each change of it, whichever window caused it. */
export const onUpdateChanged = (onView: (view: UpdateView) => void): (() => void) =>
  listening<UpdateView>('update:changed', onView)

/** Check now, because the person asked: resolves to what the check came to. */
export const updateCheck = (): Promise<UpdateAnswer> => invoke('update_check')

/** Install the update on offer and restart; its steps arrive as `update:changed`. */
export const updateInstall = (): Promise<unknown> => invoke('update_install')

/** Put the message off until the next day, in every window. */
export const updateLater = (security: boolean): Promise<unknown> =>
  invoke('update_later', { security })

/** Give up on an installation that is still downloading or waiting. */
export const updateCancel = (): Promise<unknown> => invoke('update_cancel')
