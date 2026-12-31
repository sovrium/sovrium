/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The code an agent wrote (`code.runTypescript`), run as the agent's own act.
 *
 * It can do nothing the agent may not do. Each `context.actions` call it makes
 * becomes a tool call of the agent, judged by {@link judgeAgentCall} as one the
 * model made, then run and logged on the same road:
 *
 *  - one the agent holds, and that waits for nobody, runs;
 *  - one that would wait for a person is refused, saying the agent is to ask for
 *    it itself: a script cannot wait, and nothing is held;
 *  - any other is refused by name, an action the engine gains tomorrow included.
 *    A named action (`context.actions.ref`) is judged by the action it runs.
 *
 * It runs in the closed room a read model's code runs in
 * (`code-step-sealed-realm.ts`): the language, and nothing of the server. It is
 * handed the `inputData` the agent gave it and an empty `env`; the room itself
 * knows only a run's `params` and its action calls, so {@link roomSource} gives
 * the script the `context` a code step has out of those two.
 *
 * A code step the app's author wrote takes another road (`action-handlers/code.ts`).
 */

import { Data, Effect } from 'effect'
import { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { TemplateEngine } from '@/application/ports/services/template-engine'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { isAgentActionName, toolCallTable } from '@/domain/models/app/agents/agent-turn-service'
import { buildEnvLookup } from '@/domain/models/app/env-reference-service'
import { transpileOrFailure } from '../automations/action-handlers/code'
import { createCodeLogCollector } from '../automations/action-handlers/code-log-collector'
import { runOnWorker } from '../automations/action-handlers/code-step-session'
import { dispatchRefusal } from '../automations/disabled-action-kinds'
import { fillNamedAction } from '../automations/named-action'
import { findTemplate } from '../automations/run/prop-substitution'
import { variableEnv } from '../automations/run/run-environment'
import { judgeAgentCall } from './agent-call-gates'
import { executedContent, failedContent } from './agent-tool-call-content'
import type { AgentActionResult, AgentToolContext } from './agent-tool-call'
import type { AgentGuard } from '@/application/ports/services/agent-guard'
import type { ChatToolCall } from '@/application/ports/services/ai-service'
import type { Agent } from '@/domain/models/app/agents/agent'

const CODE_ACTION = 'code.runTypescript'

/** How long a script may run when the agent does not say. */
const DEFAULT_TIMEOUT_MS = 30_000

/** How many scripts deep a script may start another. */
const MAX_SCRIPT_DEPTH = 3

/** Is this call code the agent wrote? */
export const isAgentCode = (action: string): boolean => action === CODE_ACTION

/** What running a script needs besides what the calls it makes do. */
export type AgentCodeRequirements = AgentGuard | AutomationFiberBridge | TemplateEngine

/** Runs one admitted action of the agent and logs it (`agent-tool-call.ts`). */
type PerformAction<Q> = <R>(
  agent: Agent,
  call: ChatToolCall,
  context: AgentToolContext<R>
) => Effect.Effect<AgentActionResult, never, R | Q>

type Props = Readonly<Record<string, unknown>>

/**
 * The script as the closed room runs it: its `execute`, given the `context` of a
 * code step made of what the room holds. `env` is empty and `log` keeps nothing.
 * Leaving this text by any trick leads to the room's own `actions`, whose every
 * call is judged below.
 */
const roomSource = (source: string): string => `var execute = (() => {
${source}
;
  if (typeof execute !== 'function') {
    throw new Error('code action must define a function named "execute"')
  }
  const written = execute
  return (room) => {
    const actions = new Proxy({}, {
      get: (_target, type) =>
        type === 'ref' ? (name, vars) => room.actions.ref[String(name)](vars) : room.actions[type],
    })
    const quiet = () => undefined
    const log = { debug: quiet, info: quiet, warn: quiet, error: quiet }
    return written({ ...room.params, env: {}, run: { attempt: 1 }, log, actions })
  }
})()`

/** A script that did not end well: its reason goes to the model that wrote it, not to the log. */
const scriptFailed = (reason: string): AgentActionResult => ({
  ok: false,
  error: 'the code the agent wrote did not run to its end',
  // The room says what it runs for: a read model everywhere else.
  explanation: reason.replace(/^the read model /, 'the code '),
})

/** The room's answer, as a code step's output reads: a list or a single value under `value`. */
const outputOf = (json: unknown): Props => {
  const answer = typeof json === 'string' ? parseJsonText(json) : undefined
  if (answer === undefined || answer === null) return {}
  return isRecord(answer) ? answer : { value: answer }
}

/** Why a call the script made did not run, or did not end well: what the script catches. */
class ScriptCallFailed extends Data.TaggedError('ScriptCallFailed')<{
  readonly message: string
}> {}

/** A refusal as the script catches it: always naming the action. */
const refusedFor = (action: string, why: string): Readonly<ScriptCallFailed> =>
  new ScriptCallFailed({ message: `${action} is refused to the code this agent wrote: ${why}` })

const withoutPrefix = (content: string): string =>
  content.replace(/^Error: /, '').replace(/^permission denied — /, '')

/** A named action of the app as the call it makes: its action, and its props filled in. */
const namedCall = (
  context: AgentToolContext<unknown>,
  name: string,
  vars: Props
): Effect.Effect<Pick<ChatToolCall, 'name' | 'arguments'>, ScriptCallFailed, TemplateEngine> =>
  Effect.gen(function* () {
    const { app } = context
    const processEnv = yield* ProcessEnv
    const template = app === undefined ? undefined : findTemplate({ app, processEnv }, name)
    if (app === undefined || template === undefined) {
      return yield* refusedFor(`the named action "${name}"`, 'the app has none so named')
    }
    const envLookup = buildEnvLookup(app.env, yield* variableEnv)
    const { action, rendered } = fillNamedAction(template, {
      envLookup,
      passed: vars,
      context: {},
      templates: yield* TemplateEngine,
    })
    const { props, refusal } = rendered
    const called = `${String(action['type'] ?? '')}.${String(action['operator'] ?? '')}`
    if (refusal !== undefined) return yield* refusedFor(called, refusal)
    return { name: called, arguments: props }
  })

/** What the script is answered for a call that ran: what the model would have read. */
const answerOf = <R>(
  call: ChatToolCall,
  output: Props,
  context: AgentToolContext<R>
): Effect.Effect<unknown, never, R> =>
  Effect.map(executedContent(call, output, context.tools.runAction), (content) => {
    const answer = parseJsonText(content)
    return call.name === 'record.create' && isRecord(answer) && output['id'] !== undefined
      ? { id: output['id'], ...answer }
      : answer
  })

/** One call the script makes: judged as the agent's own, then run, or refused by name. */
const callFromScript = <R, Q>(
  agent: Agent,
  asked: Pick<ChatToolCall, 'name' | 'arguments'>,
  context: AgentToolContext<R>,
  perform: PerformAction<Q>
): Effect.Effect<unknown, ScriptCallFailed, R | Q | AgentCodeRequirements> =>
  Effect.gen(function* () {
    const call: ChatToolCall = { id: crypto.randomUUID(), ...asked }
    if (!isAgentActionName(call.name)) {
      return yield* refusedFor(call.name, 'it is not an action an agent may hold')
    }
    const verdict = yield* judgeAgentCall(agent, call, context)
    if (verdict.kind === 'refused') {
      return yield* refusedFor(call.name, withoutPrefix(verdict.result.content))
    }
    if (verdict.kind === 'waits') {
      return yield* refusedFor(
        call.name,
        'it waits for a person to approve it. Ask for it yourself, as a tool call'
      )
    }
    const result = yield* perform(agent, call, context)
    if (result.ok) return yield* answerOf(call, result.output, context)
    const failure = yield* failedContent(agent, call, toolCallTable(call.arguments), result)
    return yield* new ScriptCallFailed({ message: withoutPrefix(failure) })
  }).pipe(Effect.withSpan('agents.code-action-call', { attributes: { 'agent.tool': asked.name } }))

/** Why a script does not start at all, or `undefined`. */
const startRefusal = (call: ChatToolCall, depth: number, env: Props): string | undefined => {
  if (depth > MAX_SCRIPT_DEPTH) return 'the code started code too many times over'
  const { code } = call.arguments
  if (typeof code !== 'string' || code === '')
    return `${CODE_ACTION} requires a non-empty code string`
  return dispatchRefusal(
    env as Readonly<Record<string, string | undefined>>,
    'code',
    'runTypescript'
  )
}

const timeoutOf = (call: ChatToolCall): number => {
  const { timeout } = call.arguments
  return typeof timeout === 'number' && Number.isFinite(timeout) ? timeout : DEFAULT_TIMEOUT_MS
}

/** Run the code `call` carries, each action it calls judged as `agent`'s own through `perform`. */
export const runAgentCode = <R, Q>(
  agent: Agent,
  call: ChatToolCall,
  context: AgentToolContext<R>,
  perform: PerformAction<Q>
): Effect.Effect<AgentActionResult, never, R | Q | AgentCodeRequirements> =>
  Effect.gen(function* () {
    const depth = (context.scriptDepth ?? 0) + 1
    const refusal = startRefusal(call, depth, yield* ProcessEnv)
    if (refusal !== undefined) return scriptFailed(refusal)
    const compiled = transpileOrFailure(String(call.arguments['code']))
    if ('failure' in compiled) return scriptFailed(compiled.failure.error ?? 'it does not compile')
    const services = yield* Effect.context<R | Q | AgentCodeRequirements>()
    const runProgram = (yield* AutomationFiberBridge).promiseRunner(services)
    const within: AgentToolContext<R> = { ...context, scriptDepth: depth }
    const { inputData } = call.arguments
    const outcome = yield* runOnWorker({
      source: roomSource(compiled.source),
      data: {
        inputData: {},
        env: {},
        run: { attempt: 1 },
        params: { inputData: isRecord(inputData) ? inputData : {} },
      },
      sealed: true,
      quiet: true,
      timeoutMs: timeoutOf(call),
      log: createCodeLogCollector().log,
      dispatchers: {
        // The room asks for every action by type and operator, a named one as `ref.<name>`.
        invokeTemplate: () => Promise.reject(refusedFor('context.actions.ref', 'it has no name')),
        invokeNativeAction: (type, operator, props = {}) =>
          runProgram(
            Effect.flatMap(
              type === 'ref'
                ? namedCall(within, operator, props)
                : Effect.succeed({ name: `${type}.${operator}`, arguments: props }),
              (asked) => callFromScript(agent, asked, within, perform)
            )
          ),
      },
    })
    return outcome.status === 'success'
      ? { ok: true as const, output: outputOf(outcome.output?.['json']) }
      : scriptFailed(outcome.error ?? 'the code failed')
  }).pipe(Effect.withSpan('agents.run-agent-code', { attributes: { 'agent.name': agent.name } }))
