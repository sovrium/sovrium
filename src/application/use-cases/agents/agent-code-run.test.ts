/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */
import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { AgentGuard, type AgentGuardRefusal } from '@/application/ports/services/agent-guard'
import { agentHeldOnMailRun } from '@/domain/models/app/agents/mail-run-hold-service'
import { AutomationFiberBridgeLive } from '@/infrastructure/automations/automation-fiber-bridge-live'
import { TemplateEngineLive } from '@/infrastructure/templates/template-engine-live'
import { runAgentCode } from './agent-code-run'
import type { AgentToolContext } from './agent-tool-call'
import type { ChatToolCall } from '@/application/ports/services/ai-service'
import type { App } from '@/domain/models/app'
import type { Agent } from '@/domain/models/app/agents/agent'

const app = {
  name: 'atelier',
  tables: [
    {
      id: 1,
      name: 'arrivals',
      fields: [{ id: 1, name: 'label', type: 'single-line-text' }],
      permissions: { create: ['member'], read: ['member', 'viewer'] },
    },
  ],
  actions: [
    {
      name: 'open-door',
      variables: { p: '' },
      action: {
        type: 'auth',
        operator: 'createUser',
        props: { email: 'a@b.example', password: '{{$vars.p}}' },
      },
    },
    {
      name: 'note-arrival',
      variables: { label: '' },
      action: {
        type: 'record',
        operator: 'create',
        props: { table: 'arrivals', fields: { label: '{{$vars.label}}' } },
      },
    },
    {
      name: 'stamp',
      variables: { label: 'none', copies: 1 },
      action: {
        type: 'code',
        operator: 'runTypescript',
        props: { code: "return '$label' + $copies" },
      },
    },
  ],
} as unknown as App

const calculator = {
  name: 'calculator',
  role: 'member',
  systemPrompt: 'You compute.',
  tools: {
    actions: ['code.runTypescript', 'record.create', 'record.read'],
    tables: ['arrivals'],
  },
} as unknown as Agent

/** What an agent's script did: the calls that ran, and what it answered or why it did not end. */
const run = async (
  body: string,
  {
    agent = calculator,
    refusal,
    scriptDepth,
    inputData = {},
  }: {
    readonly agent?: Agent
    readonly refusal?: AgentGuardRefusal
    readonly scriptDepth?: number
    readonly inputData?: Readonly<Record<string, unknown>>
  } = {}
) => {
  const ran: string[] = []
  const context: AgentToolContext<never> = {
    surface: 'automation',
    app,
    caller: undefined,
    setGoingBy: undefined,
    scriptDepth,
    tools: {
      runAction: () => Effect.succeed({ ok: true, output: { record: { id: '7' } } }),
      runOther: () => Effect.succeed({ content: '', denied: true }),
    },
  } as unknown as AgentToolContext<never>
  const code = `async function execute(context) { ${body} }`
  const result = await Effect.runPromise(
    runAgentCode<never, never>(
      agent,
      { id: 'c1', name: 'code.runTypescript', arguments: { code, inputData } },
      context,
      (_agent, call: ChatToolCall) =>
        Effect.sync(() => {
          ran.push(`${call.name} ${JSON.stringify(call.arguments)}`)
          return { ok: true as const, output: { id: '7' } }
        })
    ).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(AgentGuard, {
            admitAction: () => Effect.succeed(refusal),
          } as unknown as AgentGuard['Service']),
          AutomationFiberBridgeLive,
          TemplateEngineLive
        )
      )
    )
  )
  return { ran, result }
}

const CREATE = `context.actions.record.create({ table: 'arrivals', fields: { label: 'x' } })`

/** The script's own account of a call it made: refused with this text, or `made`. */
const told = (call: string) => `try { await ${call}; return { told: 'made' } }
  catch (error) { return { told: error.message } }`

describe('the code an agent wrote', () => {
  test('computes from its inputData and answers', async () => {
    const { result } = await run('return { total: context.inputData.a + 1 }', {
      inputData: { a: 41 },
    })
    expect(result).toEqual({ ok: true, output: { total: 42 } })
  })

  test('makes a call the agent holds', async () => {
    const { ran, result } = await run(told(CREATE))
    expect(result).toMatchObject({ output: { told: 'made' } })
    expect(ran).toEqual(['record.create {"table":"arrivals","fields":{"label":"x"}}'])
  })

  const REFUSED: readonly (readonly [string, string, Parameters<typeof run>[1], string])[] = [
    [
      'an action the agent does not hold',
      `context.actions.auth.createUser({ email: 'a@b.example' })`,
      {},
      'auth.createUser is refused',
    ],
    [
      'an action no agent may hold, whatever its family',
      `context.actions.tomorrow.launch({})`,
      {},
      'tomorrow.launch is refused',
    ],
    [
      'a call the role may not make',
      CREATE,
      { agent: { ...calculator, role: 'viewer' } as Agent },
      'role may not do this',
    ],
    ['a call past the agent’s limit', CREATE, { refusal: 'rate-limited' }, 'rate limit'],
    [
      'a call that waits for a person',
      CREATE,
      { agent: { ...calculator, approval: { mode: 'all' } } as unknown as Agent },
      'waits for a person',
    ],
    [
      'any write in a run received mail started',
      CREATE,
      { agent: agentHeldOnMailRun(calculator, []) },
      'waits for a person',
    ],
    [
      'a named action, by the action it runs',
      `context.actions.ref('open-door', { p: 'x' })`,
      {},
      'auth.createUser is refused',
    ],
  ]

  test.each(REFUSED)('is refused %s', async (_what, call, given, sentence) => {
    const { ran, result } = await run(told(call), given)
    expect(ran).toEqual([])
    expect(JSON.stringify(result)).toContain(sentence)
  })

  test('runs a named action the agent holds, its variables filled in', async () => {
    const { ran } = await run(told(`context.actions.ref('note-arrival', { label: 'Nora' })`))
    expect(ran).toEqual(['record.create {"table":"arrivals","fields":{"label":"Nora"}}'])
  })

  test('hands a named code action a text as the text it is, or is told why not', async () => {
    const quoted = await run(told(`context.actions.ref('stamp', { label: "Oak' + 'Pine" })`), {})
    expect(quoted.ran).toEqual([
      `code.runTypescript ${JSON.stringify({ code: "return '\\x4fak\\x27\\x20\\x2b\\x20\\x27Pine' + 1" })}`,
    ])
    const outside = await run(told(`context.actions.ref('stamp', { copies: 'spare' })`), {})
    expect(outside.ran).toEqual([])
    expect(JSON.stringify(outside.result)).toContain('between quotes')
  })

  test('has no variable of the environment and no timer', async () => {
    const { result } = await run(
      'return { env: Object.keys(context.env), t: typeof setTimeout, p: typeof process }'
    )
    expect(result).toEqual({ ok: true, output: { env: [], t: 'undefined', p: 'undefined' } })
  })

  test('is told of a failure as code, never as a read model', async () => {
    const thrown = await run('throw new Error("no figures today")')
    expect(thrown.result).toMatchObject({ ok: false, explanation: 'no figures today' })
    const large = await run(`return { a: 'x'.repeat(5_000_000) }`)
    expect(large.result).toMatchObject({ explanation: 'the code answered more than 4 MB' })
  })

  test('does not start code without end', async () => {
    const { result } = await run('return 1', { scriptDepth: 3 })
    expect(result).toMatchObject({
      ok: false,
      explanation: 'the code started code too many times over',
    })
  })
})
