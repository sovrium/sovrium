/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { RunVariables } from '@/application/ports/services/run-variables'
import { SecretStore } from '@/application/ports/services/secret-store'
import { TemplateEngineLive } from '@/infrastructure/templates/template-engine-live'
import { defaultActionHandlers, type ActionHandler } from '../action-handlers'
import { withMaskedAddresses } from '../action-handlers/browser/run-support'
import { boundTarget } from '../action-handlers/credential-binding'
import { sshHostOf } from '../action-handlers/ssh/ssh-host'
import { transferServerOf } from '../action-handlers/transfer/transfer-server'
import { runActionsWithTimeout } from './action-loop'
import { variableEnv } from './run-environment'
import { stepRowOf } from './run-step-rows'
import { actingStepContext } from './step-context'
import type { RunAccumulator } from './types'
import type { App } from '@/domain/models/app'

/**
 * A run whose variable is read from the operator's secret store: its steps work
 * with the value, its history never shows it, and the settings of the server
 * stay the ones it was started with.
 */

const TOKEN = 'crm-vault-51Q7xm'
const CEILING = 'SOVRIUM_AUTOMATION_MAX_RUN_STEPS'

const SERVER = {
  SECRETS_PROVIDER: 'vault',
  VAULT_ADDR: 'https://vault.internal:8200',
  VAULT_TOKEN: 'operator-token-9',
  [CEILING]: '40',
}

const STORED: Readonly<Record<string, string>> = { token: TOKEN, steps: '900000' }

/** The scheduler of a run nobody cancels. */
const NEVER_STOPPED = {
  isCancelled: () => Effect.succeed(false),
  awaitCancellation: () => Effect.never,
} as never

/** The services a step asks for around its handler, at any depth. */
const inHarness = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  program.pipe(
    Effect.provideService(AutomationScheduler, NEVER_STOPPED),
    Effect.provideService(OrganizationBoundary, { kind: 'neutral' } as never)
  )

const refusedCall = () => Promise.reject(new Error('no call'))
const callsNothing = () => refusedCall

/** Runs what a loop or a branch hands back to its run. */
const runNested = (nested: Effect.Effect<unknown>) => Effect.runPromise(inHarness(nested))

/** What a step's handler received: its props and the two environments. */
interface Seen {
  readonly note: unknown
  readonly setting: string | undefined
  readonly settingOfContext: string | undefined
  readonly variable: string | undefined
  readonly sshPassword: unknown
  readonly sftpPassword: unknown
}

const says = (props: Readonly<Record<string, unknown>>) => String(props['note'] ?? '')

const appRunning = (actions: readonly Readonly<Record<string, unknown>>[]) =>
  ({
    name: 'sales-desk',
    env: [
      { key: 'CRM_TOKEN', fromStore: 'sales/crm#token' },
      { key: CEILING, fromStore: 'sales/crm#steps' },
    ],
    connections: [
      {
        name: 'crm-host',
        type: 'ssh',
        props: { host: 'crm.internal', username: 'sync', password: '$env.CRM_TOKEN' },
      },
      {
        name: 'crm-files',
        type: 'sftp',
        props: { host: 'files.internal', username: 'sync', password: '$env.CRM_TOKEN' },
      },
    ],
    automations: [{ name: 'push-lead', trigger: { type: 'manual' }, actions }],
  }) as unknown as App

/** Runs `actions` as a run reading the store, and answers its state, its rows and what each step saw. */
const runOf = async (actions: readonly Readonly<Record<string, unknown>>[]) => {
  const seen: Seen[] = []
  const app = appRunning(actions)
  const echo: ActionHandler = (action, declared, _automation, runContext) =>
    Effect.gen(function* () {
      const props = action['props'] as Readonly<Record<string, unknown>>
      const host = yield* sshHostOf(declared, 'crm-host')
      const server = yield* transferServerOf(declared, 'crm-files')
      seen.push({
        note: props['note'],
        setting: (yield* ProcessEnv)[CEILING],
        settingOfContext: runContext?.env?.[CEILING],
        variable: (yield* variableEnv)['CRM_TOKEN'],
        sshPassword: 'password' in host ? host.password : host,
        sftpPassword: 'password' in server ? server.password : server,
      })
      return props['fails'] === true
        ? { status: 'failure', error: `the CRM refused ${says(props)}` }
        : {
            status: 'success',
            output: { echoed: says(props) },
            logs: [{ level: 'info', message: `sent ${says(props)}` }],
          }
    })
  const automation = app.automations?.[0]
  if (automation === undefined) throw new Error('the app has no automation')
  const program = Effect.gen(function* () {
    const { ctx } = yield* actingStepContext({
      name: 'push-lead',
      automationId: 'a-1',
      app,
      automation,
      trigger: { type: 'manual' } as never,
      triggerData: {} as never,
      handlers: new Map([...defaultActionHandlers, ['probe/echo', echo]]),
      userId: undefined,
      runId: 'r-1',
      runProgram: runNested as never,
      steps: actions,
    })
    const state = yield* runActionsWithTimeout(actions, ctx, {
      timeoutMs: 20_000,
      skipActionNames: new Set(),
      automationInvoker: callsNothing,
    })
    return { ctx, state }
  }).pipe(
    Effect.provideService(ProcessEnv, SERVER),
    Effect.provideService(SecretStore, {
      read: () => Effect.succeed({ found: true, keys: STORED }),
    }),
    Effect.provideService(AuthRepository, {} as never),
    Effect.provideService(AutomationRunRepository, {} as never),
    Effect.provide(TemplateEngineLive),
    inHarness
  )
  // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- the probe handlers need no other service, so the cast declares a requirement set the runtime genuinely satisfies here
  const { ctx, state } = await Effect.runPromise(program as Effect.Effect<Ended>)
  const rows = state.steps.map((step, index) => stepRowOf(step, index, new Date(0)))
  return { app, ctx, state, rows, seen }
}

type Ended = {
  readonly ctx: Effect.Success<ReturnType<typeof actingStepContext>>['ctx']
  readonly state: RunAccumulator
}

const step = (name: string, props: Readonly<Record<string, unknown>>) => ({
  name,
  type: 'probe',
  operator: 'echo',
  props: { note: 'token $env.CRM_TOKEN', ...props },
})

/** Every way a run comes to hold the value: straight, failing, retried, in a loop and in a branch. */
const WAYS = {
  'a step that succeeds': [step('push', {})],
  'a step that fails': [step('push', { fails: true })],
  'a step that is retried': [
    { ...step('push', { fails: true }), retry: { maxAttempts: 2, delay: 1 } },
  ],
  'a loop whose items fail': [
    {
      name: 'each',
      type: 'loop',
      operator: 'each',
      props: {
        items: ['one'],
        continueOnItemError: true,
        actions: [step('push', { fails: true })],
      },
    },
  ],
  'a branch': [
    {
      name: 'route',
      type: 'path',
      operator: 'branch',
      props: {
        mode: 'all-matching',
        paths: [{ name: 'always', actions: [step('push', {})] }],
      },
    },
  ],
} as const

describe('a value read from the secret store', () => {
  test.each(Object.keys(WAYS) as (keyof typeof WAYS)[])(
    'reaches %s and is masked in its input, output, error and logs',
    async (way) => {
      const { rows, seen, state } = await runOf(WAYS[way])
      expect(seen[0]).toEqual({
        note: `token ${TOKEN}`,
        setting: '40',
        settingOfContext: '40',
        variable: TOKEN,
        sshPassword: TOKEN,
        sftpPassword: TOKEN,
      })
      const recorded = JSON.stringify({ rows, error: state.runError })
      expect(recorded).toContain('token ***')
      expect(recorded).not.toContain(TOKEN)
    }
  )

  test('is recorded as *** where a template computes from it, while the step gets the result', async () => {
    const { rows, seen } = await runOf([step('push', { note: '{{uppercase $env.CRM_TOKEN}}' })])
    expect(seen[0]?.note).toBe(TOKEN.toUpperCase())
    expect(rows[0]?.input).toMatchObject({ note: '***' })
  })

  // Several passes mask one record, so a pass reading the wrong environment shows nowhere else.
  test('is what every mask and every $env lookup of a run is given', () => {
    const useCases = join(import.meta.dir, '../..')
    const readers =
      /\b(?:redactString|redactSecretsForRunHistory|envLookupAsRecorded|runHistorySecretValues|maskSecretText|buildEnvLookup|unhandledReporter)\(([^;]*?)\)(?=[\s,;)])|\bvariableEnv: [\w.]+/g
    const calls = ['automations/run', 'automations/action-handlers', 'agents'].flatMap((folder) =>
      [...new Bun.Glob('**/*.ts').scanSync(join(useCases, folder))]
        .filter((file) => !file.endsWith('.test.ts'))
        .flatMap((file) =>
          [...readFileSync(join(useCases, folder, file), 'utf8').matchAll(readers)].map(
            ([call]) => `${folder}/${file}: ${call}`
          )
        )
    )
    expect(calls.length).toBeGreaterThan(12)
    expect(calls.filter((call) => /processEnv|ProcessEnv\b/.test(call))).toEqual([])
  })

  test('is masked in the addresses a browser step reports', async () => {
    const url = `https://crm.example/people?key=${TOKEN}`
    const masked = await Effect.runPromise(
      withMaskedAddresses({ status: 'success', output: { url } }, appRunning([])).pipe(
        Effect.provideService(ProcessEnv, SERVER),
        Effect.provideService(RunVariables, { ...SERVER, CRM_TOKEN: TOKEN })
      )
    )
    expect(JSON.stringify(masked)).toContain('https://crm.example/people')
    expect(JSON.stringify(masked)).not.toContain(TOKEN)
  })

  test('answers the address a connection’s credential is bound to', async () => {
    // A credential bound to an address the store holds is judged against that address.
    const bound = {
      ...appRunning([]),
      connections: [{ name: 'crm', type: 'bearer', baseUrl: 'https://$env.CRM_TOKEN.example' }],
    } as unknown as App
    const target = { url: 'https://crm.example/leads', merged: { tokenFields: undefined } }
    const answered = await Effect.runPromise(
      boundTarget(bound, 'crm', target.url, target.merged).pipe(
        Effect.provideService(ProcessEnv, SERVER),
        Effect.provideService(RunVariables, { ...SERVER, CRM_TOKEN: 'crm' })
      )
    )
    expect(answered).toEqual(target)
  })
})

describe('a setting of the server the config declares from the store', () => {
  test('is read from the server’s own environment, while its reference answers the store', async () => {
    const { ctx, seen } = await runOf([step('push', { note: `$env.${CEILING}` })])
    expect(seen[0]).toMatchObject({ note: '900000', setting: '40', settingOfContext: '40' })
    expect(ctx.processEnv).toEqual(SERVER)
    expect(ctx.stepBudget.ceiling).toBe(40)
  })
})
