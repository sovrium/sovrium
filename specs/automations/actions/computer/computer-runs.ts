/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { followRunToEnd, runIdOfAnswer, type EndedRun } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  captureCliOutput,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import {
  HOST_CALLS_FILE,
  HOST_RECORDER_VAR,
  parseHostCalls,
  type HostCall,
} from '@/specs/fixtures/computer-desktop-core'
import type { AppEncoded } from '@/domain/models/app'
import type { DesktopEngine } from '@/specs/fixtures/computer-desktop'
import type { APIRequestContext, PlaywrightWorkerArgs } from '@playwright/test'

/**
 * Shared shapes of the `computer` family's specs (access, notify, keepAwake).
 *
 * A desktop engine (`startDesktopEngine`) is not the server the authentication
 * fixtures are bound to, so its admin is bootstrapped from the environment
 * ({@link DESKTOP_OWNER}) and signed in through the same route the login page
 * uses; every call after that goes through a request context carrying that
 * session.
 */

/** The owner of the app open in the desktop app: its one admin. */
export const DESKTOP_OWNER = {
  email: 'camille@atelier-nord.example',
  password: 'Atelier-Nord-2026!',
  name: 'Camille Martin',
} as const

/**
 * A request context on the desktop engine, signed in as {@link DESKTOP_OWNER}.
 *
 * The session is bound to the user agent that signed in, so the context signs
 * in itself, through the route the login page uses, and keeps the cookie in
 * its own jar (as `signInContextToProject` does for a browser context).
 */
export const ownerApi = async (
  playwright: PlaywrightWorkerArgs['playwright'],
  desktop: DesktopEngine
): Promise<APIRequestContext> => {
  const api = await playwright.request.newContext({
    baseURL: desktop.url,
    extraHTTPHeaders: { Origin: desktop.url },
  })
  const signedIn = await api.post('/api/auth/sign-in/email', {
    data: { email: DESKTOP_OWNER.email, password: DESKTOP_OWNER.password },
  })
  if (!signedIn.ok()) {
    throw new Error(`the owner could not sign in on ${desktop.url}: ${String(signedIn.status())}`)
  }
  return api
}

/** One step of an ended run, as the runs API records it. */
export interface RecordedStep {
  readonly name: string
  readonly status?: string
  readonly output?: unknown
  readonly error?: string | null
}

/** An ended run with each step's error, read off the run detail. */
export interface ComputerRun extends EndedRun {
  readonly recordedSteps: readonly RecordedStep[]
  /** The named step, or a thrown error naming the steps the run did record. */
  readonly step: (name: string) => RecordedStep
}

export const withSteps = (run: EndedRun): ComputerRun => {
  const parsed = JSON.parse(run.raw) as { readonly steps?: readonly RecordedStep[] }
  const recordedSteps = parsed.steps ?? []
  return {
    ...run,
    recordedSteps,
    step: (name) => {
      const found = recordedSteps.find((step) => step.name === name)
      if (found === undefined) {
        throw new Error(
          `run ${run.id} recorded no step "${name}"; it recorded ${JSON.stringify(recordedSteps.map((step) => step.name))}`
        )
      }
      return found
    },
  }
}

/**
 * Start automation `name` through its webhook with `data` as the body, and
 * follow the run it started to its end. `api` is signed in as someone who may
 * read the run.
 */
export const runComputerAutomation = async (
  api: APIRequestContext,
  name: string,
  data: Readonly<Record<string, unknown>> = {},
  options: { readonly followMs?: number } = {}
): Promise<ComputerRun> => {
  const deadline = Date.now() + (options.followMs ?? 30_000)
  const response = await api.post(`/api/automations/${name}/webhook`, {
    data,
    timeout: options.followMs ?? 30_000,
  })
  const runId = runIdOfAnswer((await response.json()) as Record<string, unknown>)
  if (runId === undefined) {
    throw new Error(`the webhook of "${name}" answered ${String(response.status())} with no run id`)
  }
  return withSteps(await followRunToEnd(api, runId, { deadline, startedBy: name }))
}

/** One automation of an app, as a config author writes it. */
export type AutomationConfig = NonNullable<AppEncoded['automations']>[number]

/** One step of an automation, as a config author writes it: checked against the schema. */
export type AutomationStep = AutomationConfig['actions'][number]

/** A webhook-started automation: the shape every spec of the family boots. */
const webhookAutomation = (name: string, actions: readonly AutomationStep[]): AutomationConfig => ({
  name,
  trigger: { type: 'webhook', method: 'POST' },
  actions,
})

/**
 * The owner's app, Atelier Nord: email-and-password sign-in and one
 * webhook-started automation named `automation`, holding `steps`.
 */
export const atelierNordApp = (
  automation: string,
  steps: readonly AutomationStep[]
): AppEncoded => ({
  name: 'atelier-nord',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  automations: [webhookAutomation(automation, steps)],
})

/**
 * The same app with steps the schema refuses, for the validation criteria
 * only: untyped on purpose, since the point is a config the schema rejects.
 */
export const refusedAtelierNordApp = (
  automation: string,
  steps: readonly Readonly<Record<string, unknown>>[]
): object => ({
  name: 'atelier-nord',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  automations: [{ name: automation, trigger: { type: 'webhook', method: 'POST' }, actions: steps }],
})

/**
 * Start `app` with `sovrium start` under `env` and say whether it was refused.
 * A refused boot exits within seconds with a non-zero code; one that starts is
 * stopped by the helper and reported as started, its output kept so an
 * assertion names what was missing.
 */
export const bootOutcome = async (
  app: object,
  env: Readonly<Record<string, string>>
): Promise<{ readonly refused: boolean; readonly output: string }> => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const { output, exitCode } = await captureCliOutput(configPath, { env: { PORT: '0', ...env } })
    return { refused: exitCode !== null && exitCode !== 0, output }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** Run `sovrium validate` on `app` and return its exit code and everything it printed. */
export const validateApp = async (
  app: object
): Promise<{ readonly exitCode: number | null; readonly text: string }> => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const run = await captureCliCommand('validate', [configPath])
    return { exitCode: run.exitCode, text: `${run.stdout}\n${run.stderr}` }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/**
 * The engine's recorder seam on a server started WITHOUT the desktop app
 * (`startServerWithSchema`, spawned): `env` turns it on, `calls` reads what the
 * engine recorded. `startDesktopEngine` owns its own seam; this one is for the
 * criteria about an engine with no desktop app around it.
 */
export const serverHostRecorder = async (): Promise<{
  readonly env: Readonly<Record<string, string>>
  readonly calls: () => Promise<readonly HostCall[]>
  readonly cleanup: () => Promise<void>
}> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-computer-host-'))
  return {
    env: { [HOST_RECORDER_VAR]: dir },
    calls: async () => {
      const text = await readFile(join(dir, HOST_CALLS_FILE), 'utf-8').catch(() => '')
      const { calls, invalid } = parseHostCalls(text)
      if (invalid.length > 0) {
        throw new Error(`the recorder seam wrote lines that are not calls:\n${invalid.join('\n')}`)
      }
      return calls
    },
    cleanup: () => rm(dir, { recursive: true, force: true }),
  }
}
