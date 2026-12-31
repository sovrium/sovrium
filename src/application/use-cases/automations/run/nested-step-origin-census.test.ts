/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Census of the actions code can call, by what each does with an action it is
 * handed. A path and a loop run the actions their caller wrote: written in the
 * configuration, those keep the props as configured (`$configuredProps`), by
 * which a file reference and a command's argument are judged; built by code,
 * at any depth, they keep none, so each is judged as a direct call is.
 *
 * Beside who wrote its props, each action such a path or loop runs is asked
 * the rules a direct call is asked (`REFUSALS`): the kinds the operator turned
 * off, and what a script may send on a run received mail started.
 *
 * The list is held to the handler registry: a new action fails here until
 * somebody says which it is. One that runs actions it is handed joins
 * `RUNS_HANDED_ACTIONS`, and every one there is run below.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { TemplateEngine } from '@/application/ports/services/template-engine'
import {
  isOutboundAction,
  SCRIPT_OUTBOUND_REFUSED,
  scriptOutboundRefusal,
} from '@/domain/models/app/automations/script-outbound-service'
import { TemplateEngineLive } from '@/infrastructure/templates/template-engine-live'
import { defaultActionHandlers } from '../action-handlers'
import { mailRunScriptDispatchers } from '../action-handlers/code-mail-gate'
import {
  buildNativeActionInvoker,
  buildTemplateInvoker,
  type DispatchScope,
} from './action-invokers'
import { stepBudgetOf } from './step-budget'
import { EMPTY_RUN_ACCUMULATOR, type StepContext } from './types'
import type { ActionHandler } from '../action-handlers'
import type { App } from '@/domain/models/app'

type Props = Readonly<Record<string, unknown>>
type Built = {
  readonly name: string
  readonly type: string
  readonly operator: string
  readonly props: Props
}

/** Runs the actions it is handed, each with the props to hand it so it runs `action` once. */
const RUNS_HANDED_ACTIONS: Readonly<Record<string, (action: Props) => Props>> = {
  'loop/each': (action) => ({ items: ['one'], actions: [action] }),
  'loop/repeat': (action) => ({ times: 1, actions: [action] }),
  'path/branch': (action) => ({
    mode: 'all-matching',
    paths: [{ name: 'always', actions: [action] }],
  }),
}

/** Starts code, an agent or another automation: what those call is judged where they call it. */
const STARTS_ANOTHER_PROGRAM = [
  'code/runTypescript',
  'automation/call',
  'ai/agent',
  'browser/agent',
]

/** Judges a prop of its own by who wrote it, and runs no action. */
const JUDGES_ITS_OWN_PROPS = [
  'ssh/command',
  'email/send',
  'transfer/upload',
  'document/convert',
  'document/generatePdf',
  'document/generateImage',
  'document/generateDocx',
  'pdf/merge',
  'pdf/split',
  'pdf/pages',
  'pdf/watermark',
  'pdf/stamp',
  'pdf/fillForm',
  'pdf/inspect',
  'pdf/fromImages',
  'browser/run',
]

/** Runs no action it is handed, by family. */
const RUNS_NO_ACTION: Readonly<Record<string, string>> = {
  ai: 'classify extract generate transcribe translate',
  analytics: 'track',
  app: 'seed',
  approval: 'request',
  auth: 'addToGroup assignRole banUser closeOrganization createUser deleteOAuthClient eraseOrganization grantAccess inviteUser listGrantees listOrganizations registerOAuthClient removeFromGroup revokeAccess rotateOAuthClientSecret unbanUser',
  automation: 'return',
  calendar: 'exportIcs importIcs',
  comment: 'create delete list moderate update',
  computer:
    'clipboard copy export import keepAwake list move notify open print read search status write',
  connection: 'call',
  crypto: 'hash hmac sign verify',
  data: 'aggregate buildXml compare deduplicate limit lineItems lookup merge parseCsv parseXml set sort split splitOut',
  date: 'add diff endOf format now parse startOf subtract',
  delay: 'queue wait webhook',
  digest: 'collect release',
  document: 'generateXlsx',
  email: 'stats suppress unsuppress',
  file: 'compress copy delete download extractAudio extractText generateCsv getMetadata list move parseCsv parseXlsx signUrl transformImage upload',
  filter: 'continue',
  flow: 'commit goto stop',
  http: 'delete get patch post put readFeed readPage request search',
  instance:
    'apply backup engineInstall enginePrune health hostResources logs remove restart restore rollback seed start status stop usage',
  link: 'create delete update',
  notification: 'create sms',
  record:
    'aggregate batchCreate batchDelete batchUpdate batchUpsert create delete list read update upsert',
  signature: 'cancel send',
  sovrium: 'validateBundle validateConfig',
  state: 'delete filterNew get increment list set',
  transfer: 'delete download list rename',
  webhook: 'response send',
}

/**
 * What a script of a run received mail started may call, by family. An action
 * speaks to another machine when it hands that machine a value the script wrote,
 * a path or an address it asks for included (`script-outbound-service.ts`).
 */
const SPEAKS_TO_ANOTHER_MACHINE: Readonly<Record<string, string>> = {
  auth: 'inviteUser',
  browser: 'agent run',
  calendar: 'importIcs',
  computer: 'open',
  connection: 'call',
  email: 'send stats suppress unsuppress',
  http: 'delete get patch post put readFeed readPage request search',
  notification: 'create sms',
  signature: 'send',
  ssh: 'command',
  transfer: 'delete download list rename upload',
  webhook: 'response send',
}

/** Those that do so only for a file at an address, each with props naming one. */
const READS_AN_ADDRESS: Readonly<Record<string, Props>> = {
  'file/upload': { source: 'https://carrier.example/label' },
  'file/parseCsv': { source: 'https://carrier.example/rounds' },
  'file/parseXlsx': { key: 'https://carrier.example/rounds' },
  'document/generatePdf': { allowRemoteAssets: true },
  'document/generateImage': { allowRemoteAssets: true },
  'document/convert': { input: { url: 'https://carrier.example/terms' } },
  'pdf/merge': {
    inputs: ['a.pdf', { file: { url: 'https://carrier.example/terms' }, pages: '1' }],
  },
  'pdf/split': { file: { url: 'https://carrier.example/terms' } },
  'pdf/pages': { file: { url: 'https://carrier.example/terms' } },
  'pdf/watermark': { file: 'a.pdf', image: { url: 'https://carrier.example/logo' } },
  'pdf/stamp': { file: 'a.pdf', image: { url: 'https://carrier.example/logo' } },
  'pdf/fillForm': { file: { url: 'https://carrier.example/form' } },
  'pdf/inspect': { file: { url: 'https://carrier.example/form' } },
  'pdf/fromImages': { images: [{ url: 'https://carrier.example/photo' }] },
}

/** Those that hand another machine nothing the script wrote, whatever their props. */
const STAYS_IN_THE_APP: Readonly<Record<string, string>> = {
  // They speak to the provider the operator chose for the app.
  ai: 'agent classify extract generate transcribe translate',
  analytics: 'track',
  app: 'seed',
  approval: 'request',
  auth: 'addToGroup assignRole banUser closeOrganization createUser deleteOAuthClient eraseOrganization grantAccess listGrantees listOrganizations registerOAuthClient removeFromGroup revokeAccess rotateOAuthClientSecret unbanUser',
  // The run it starts is marked in its turn, and so is what code it runs may call.
  automation: 'call return',
  code: 'runTypescript',
  calendar: 'exportIcs',
  comment: 'create delete list moderate update',
  computer:
    'clipboard copy export import keepAwake list move notify print read search status write',
  crypto: 'hash hmac sign verify',
  data: 'aggregate buildXml compare deduplicate limit lineItems lookup merge parseCsv parseXml set sort split splitOut',
  date: 'add diff endOf format now parse startOf subtract',
  delay: 'queue wait webhook',
  digest: 'collect release',
  document: 'generateDocx generateXlsx',
  file: 'compress copy delete download extractAudio extractText generateCsv getMetadata list move signUrl transformImage',
  filter: 'continue',
  flow: 'commit goto stop',
  instance:
    'apply backup engineInstall enginePrune health hostResources logs remove restart restore rollback seed start status stop usage',
  link: 'create delete update',
  // Each action they are handed is judged where it runs.
  loop: 'each repeat',
  path: 'branch',
  record:
    'aggregate batchCreate batchDelete batchUpdate batchUpsert create delete list read update upsert',
  signature: 'cancel',
  sovrium: 'validateBundle validateConfig',
  state: 'delete filterNew get increment list set',
}

/** The keys of a list of families. */
const keysOf = (families: Readonly<Record<string, string>>): readonly string[] =>
  Object.entries(families).flatMap(([type, operators]) =>
    operators.split(' ').map((operator) => `${type}/${operator}`)
  )

/** What the nested action saw of its own dispatch. */
interface Seen {
  readonly final: boolean
  readonly configured: unknown
}

const NESTED: Built & { readonly $configuredProps: Props } = {
  name: 'inside',
  type: 'probe',
  operator: 'see',
  props: { args: ['--all'] },
  // What code may write in the action it builds: never believed.
  $configuredProps: { args: ['--all'] },
}

const AUTHORED: Props = {
  name: NESTED.name,
  type: NESTED.type,
  operator: NESTED.operator,
  props: NESTED.props,
}

const around = (key: string, action: Props): Built => {
  const [type = '', operator = ''] = key.split('/')
  return { name: `around-${type}`, type, operator, props: RUNS_HANDED_ACTIONS[key]?.(action) ?? {} }
}

/** The code of a run calling an action, and a named action of the app: what the nested one saw. */
const runOfCode = (
  named: Built = around('loop/each', AUTHORED),
  run: Partial<Record<'processEnv' | 'automation', unknown>> = {}
) => {
  const seen: Seen[] = []
  const see: ActionHandler = (action, _app, _automation, runContext) =>
    Effect.sync(() => {
      seen.push({
        final: runContext?.propsFinal === true,
        configured: action['$configuredProps'] ?? runContext?.rawAction['$configuredProps'],
      })
      return { status: 'success' as const, output: { done: true } }
    })
  const ctx = {
    app: { name: 'desk', actions: [{ name: 'tidy', action: named }] } as unknown as App,
    automation: { name: 'nightly', id: 'a-1' },
    handlers: new Map([
      ...defaultActionHandlers,
      ['probe/see', see],
      // Stand for the kinds the rules refuse: a rule not asked lets them be seen.
      ['http/post', see],
      ['email/send', see],
      ['file/upload', see],
    ]),
    templates: Effect.runSync(Effect.provide(TemplateEngine, TemplateEngineLive)),
    templateContext: {},
    triggerData: {},
    triggerType: 'manual',
    envLookup: {},
    processEnv: {},
    variableEnv: {},
    stepBudget: stepBudgetOf({}),
    runProgram: Effect.runPromise,
    ...run,
  } as unknown as StepContext
  const scope = { tracker: { dispatched: () => undefined } } as unknown as DispatchScope
  return {
    ctx,
    seen,
    call: buildNativeActionInvoker(ctx, EMPTY_RUN_ACCUMULATOR, new Set(), scope),
    ref: buildTemplateInvoker(ctx, EMPTY_RUN_ACCUMULATOR, new Set(), scope),
  }
}

/** The rules a script's call is asked before it runs, each with a run and a kind it refuses. */
const REFUSALS = {
  'the operator’s switch': {
    kind: { type: 'http', operator: 'post' },
    run: { processEnv: { SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'http' } },
    refusal: {
      message: 'http.post is turned off on this instance (SOVRIUM_AUTOMATION_DISABLED_ACTIONS).',
      code: undefined,
    },
  },
  'the rule of a run received mail started': {
    kind: { type: 'email', operator: 'send' },
    run: { automation: { name: 'inbox', id: 'a-2', mailOrigin: { rootRunId: 'r-1' } } },
    refusal: {
      message: scriptOutboundRefusal('email', 'send'),
      code: SCRIPT_OUTBOUND_REFUSED,
    },
  },
  'the same rule, for a file at an address': {
    kind: { type: 'file', operator: 'upload', props: { source: 'https://carrier.example/label' } },
    run: { automation: { name: 'inbox', id: 'a-2', mailOrigin: { rootRunId: 'r-1' } } },
    refusal: {
      message: scriptOutboundRefusal('file', 'upload'),
      code: SCRIPT_OUTBOUND_REFUSED,
    },
  },
} as const

const CONTAINERS = Object.keys(RUNS_HANDED_ACTIONS)

describe('the actions code can call', () => {
  test('are each judged here, and only those', () => {
    const judged = [
      ...CONTAINERS,
      ...STARTS_ANOTHER_PROGRAM,
      ...JUDGES_ITS_OWN_PROPS,
      ...keysOf(RUNS_NO_ACTION),
    ]
    expect(judged.toSorted()).toEqual([...defaultActionHandlers.keys()].toSorted())
  })

  test('run a handed action in the loop and the path handlers alone', () => {
    const handlers = join(import.meta.dir, '../action-handlers')
    const running = [...new Bun.Glob('**/*.ts').scanSync(handlers)].filter(
      (file) =>
        !file.endsWith('.test.ts') &&
        file !== 'shared.ts' &&
        readFileSync(join(handlers, file), 'utf8').includes('runNestedStep')
    )
    expect(running.toSorted()).toEqual(['loop.ts', 'path.ts'])
  })
})

const judge = (key: string, props?: Props) => {
  const [type = '', operator = ''] = key.split('/')
  return isOutboundAction(type, operator, props)
}

describe('what a script of a run received mail started may call', () => {
  // A new action fails here until somebody says whether it speaks to another machine.
  test('is said here for every action', () => {
    const judged = [
      ...keysOf(SPEAKS_TO_ANOTHER_MACHINE),
      ...Object.keys(READS_AN_ADDRESS),
      ...keysOf(STAYS_IN_THE_APP),
    ]
    expect(judged.toSorted()).toEqual([...defaultActionHandlers.keys()].toSorted())
  })

  test('is what the rule answers', () => {
    expect(keysOf(SPEAKS_TO_ANOTHER_MACHINE).filter((key) => !judge(key))).toEqual([])
    expect(keysOf(STAYS_IN_THE_APP).filter((key) => judge(key))).toEqual([])
    const byProps = Object.entries(READS_AN_ADDRESS)
    expect(byProps.filter(([key, props]) => !judge(key, props) || judge(key))).toEqual([])
  })

  // A handler that starts reading a file by its address joins the list above with its props.
  test('counts every handler that reads a file at an address', () => {
    const handlers = join(import.meta.dir, '../action-handlers')
    const reading = [...new Bun.Glob('**/*.ts').scanSync(handlers)].filter(
      (file) =>
        !file.endsWith('.test.ts') &&
        /\b(resolveSource|resolveFileRef)\(|allowRemoteAssets: props/.test(
          readFileSync(join(handlers, file), 'utf8')
        )
    )
    expect(reading.toSorted()).toEqual([
      'browser/step-actions.ts',
      'connection/file-read.ts',
      'document/convert.ts',
      'document/file-ref.ts',
      'document/image.ts',
      'document/pdf.ts',
      'email.ts',
      'file/file.ts',
      'file/xlsx.ts',
      'pdf/merge.ts',
      'pdf/step.ts',
      'transfer/transfer.ts',
    ])
  })
})

/** The functions a source calls that say why an action does not run. */
const refusalsAskedIn = (...files: readonly string[]): readonly string[] => [
  ...new Set(
    files.flatMap((file) =>
      [...readFileSync(join(import.meta.dir, file), 'utf8').matchAll(/\b(\w*Refusal)\(/g)].map(
        ([, name]) => name ?? ''
      )
    )
  ),
]

describe('the rules a call of code is asked before it runs', () => {
  // A new one fails here until somebody says how a loop or a path code calls asks it too.
  test('are each judged here, and only those', () => {
    const asked = refusalsAskedIn('action-invokers.ts', '../action-handlers/code-mail-gate.ts')
    expect(asked.toSorted()).toEqual([
      'dispatchRefusal', // asked of each nested action (`REFUSALS`)
      'nestedStepRefusal', // what asks them
      'scriptMailRefusal', // asked of each nested action (`REFUSALS`)
      'scriptOutboundRefusal', // its sentence
      'unkeptRefusal', // a template's reads: a nested action's are judged as it is filled in
    ])
  })

  test('are asked of a nested action as well', () => {
    const asked = refusalsAskedIn('nested-step-refusal.ts')
    expect(asked).toEqual(expect.arrayContaining(['dispatchRefusal', 'scriptMailRefusal']))
    expect(refusalsAskedIn('../action-handlers/run-context-resolution.ts')).toContain(
      'unkeptRefusal'
    )
  })
})

describe('an action inside a loop or a path', () => {
  test.each(CONTAINERS)('has no configured props when code built the %s', async (key) => {
    const { call, seen } = runOfCode()
    const { type, operator, props } = around(key, NESTED)
    await call(type, operator, props)
    expect(seen).toEqual([{ final: true, configured: undefined }])
  })

  test.each(CONTAINERS.flatMap((outer) => CONTAINERS.map((inner) => [outer, inner] as const)))(
    'has none either in a %s holding a %s, both built by code',
    async (outer, inner) => {
      const { call, seen } = runOfCode()
      const { type, operator, props } = around(outer, around(inner, NESTED))
      await call(type, operator, props)
      expect(seen).toEqual([{ final: true, configured: undefined }])
    }
  )

  test.each(CONTAINERS)('keeps them in a named %s of the app that code calls', async (key) => {
    const { ref, seen } = runOfCode(around(key, AUTHORED))
    await ref('tidy')
    expect(seen).toEqual([{ final: true, configured: { args: ['--all'] } }])
  })
})

/** What a script reads of its call: that it ran, or the message and code it was refused with. */
const answerOf = (call: Promise<unknown>) =>
  call.then(
    () => 'ran',
    (error: Error & { readonly code?: string }) => ({ message: error.message, code: error.code })
  )

describe.each(Object.entries(REFUSALS))('%s', (_rule, { kind, run, refusal }) => {
  const refused: Props & { readonly props?: Props } = { ...AUTHORED, ...kind }

  test('refuses the call itself, straight or by name', async () => {
    const { ctx, call, ref, seen } = runOfCode({ ...AUTHORED, ...kind } as Built, run)
    // What a `code` step hands its script (`code.ts`).
    const script = mailRunScriptDispatchers(ctx.automation, ctx.app, {
      invokeNativeAction: call,
      invokeTemplate: ref,
    })
    expect(
      await answerOf(script.invokeNativeAction(kind.type, kind.operator, refused.props))
    ).toEqual(refusal)
    expect(await answerOf(script.invokeTemplate('tidy'))).toEqual(refusal)
    expect(seen).toEqual([])
  })

  test.each(CONTAINERS)('refuses it inside a %s code built, in the same words', async (key) => {
    const { call, seen } = runOfCode(undefined, run)
    const { type, operator, props } = around(key, refused)
    expect(await answerOf(call(type, operator, props))).toEqual(refusal)
    expect(seen).toEqual([])
  })

  test.each(CONTAINERS.flatMap((outer) => CONTAINERS.map((inner) => [outer, inner] as const)))(
    'refuses it in a %s holding a %s, both built by code',
    async (outer, inner) => {
      const { call, seen } = runOfCode(undefined, run)
      const { type, operator, props } = around(outer, around(inner, refused))
      expect(await answerOf(call(type, operator, props))).toEqual(refusal)
      expect(seen).toEqual([])
    }
  )

  test.each(CONTAINERS)('refuses it in a named %s of the app that code calls', async (key) => {
    const { ref, seen } = runOfCode(around(key, refused), run)
    expect(await answerOf(ref('tidy'))).toEqual(refusal)
    expect(seen).toEqual([])
  })

  test.each(CONTAINERS)('lets every other action of a %s run', async (key) => {
    const { call, ref, seen } = runOfCode(around(key, AUTHORED), run)
    const { type, operator, props } = around(key, AUTHORED)
    expect(await answerOf(call(type, operator, props))).toBe('ran')
    expect(await answerOf(ref('tidy'))).toBe('ran')
    expect(seen).toHaveLength(2)
  })

  test.each(CONTAINERS)('refuses nothing in a %s of any other run', async (key) => {
    const { call, seen } = runOfCode()
    const { type, operator, props } = around(key, refused)
    expect(await answerOf(call(type, operator, props))).toBe('ran')
    expect(seen).toHaveLength(1)
  })
})
