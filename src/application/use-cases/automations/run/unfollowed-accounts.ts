/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The automations that can open an account with a password their configuration
 * does not follow back to the data that started them:
 *
 *  1. the password an account step names is what an earlier step answered, or is
 *     put together from several values. One a step makes up, handed nothing that
 *     started the run and calling no action, is not concerned;
 *  2. a script names the account action, calls by its name what opens an account,
 *     or calls an action under a name it works out as it runs;
 *  3. an agent that may open accounts is given a task;
 *  4. an automation that is concerned is called, or one that opens accounts is
 *     handed a password as in 1.
 *
 * Which value was the password, only a run of them knows (`run-word.ts`). The
 * history of every other automation is read whole.
 */

import {
  actionsOf,
  handedOn,
  PATH,
  propsOf,
  stepsWithin,
  type RawAction,
} from './account-password-sources'
import { readActionIdentity } from './action-identity'
import { callsActions, scriptCallsOf } from './script-calls'
import { chosenSecretProps } from './secret-props'
import type { App } from '@/domain/models/app'

/** The account action, as an agent holds it. */
const OPENS_ACCOUNT = 'auth.createUser'
/** What an agent writes code with: in a run of an earlier version, that code could open an account. */
const WRITES_CODE = 'code.runTypescript'

type Chain = ReadonlySet<string>

/** The configuration a run is judged by, and whether an earlier version recorded that run. */
interface Judged {
  readonly app: App
  readonly past: boolean
}

const isDynamic = (name: unknown): boolean => typeof name === 'string' && name.includes('{{')

const opensOne = (action: RawAction): boolean =>
  chosenSecretProps(readActionIdentity(action)).length > 0

type Agent = NonNullable<App['agents']>[number]

const holdsAccounts = ({ past }: Judged, agent: Agent): boolean => {
  const held = (agent.tools?.actions ?? []) as readonly string[]
  return held.includes(OPENS_ACCOUNT) || (past && held.includes(WRITES_CODE))
}

/** Whether the agent `name` may open accounts: any of them when `name` is computed. */
const agentOpens = (judged: Judged, name: unknown): boolean =>
  (judged.app.agents ?? []).some(
    (agent) => (isDynamic(name) || agent.name === name) && holdsAccounts(judged, agent)
  )

const quotes = (code: string, name: string): boolean =>
  ["'", '"', '`'].some((mark) => code.includes(`${mark}${name}${mark}`))

/** Whether the shared action `name` opens accounts; one that calls itself is read once. */
const sharedOpens = (judged: Judged, name: string, action: unknown, chain: Chain): boolean => {
  const key = `shared ${name}`
  if (chain.has(key)) return false
  const within = new Set([...chain, key])
  return stepsWithin(judged.app, [action as RawAction]).some((step) =>
    actionOpens(judged, step, within)
  )
}

/** Whether a script opens accounts: itself, or through what it calls, by a name or not. */
const codeOpens = (judged: Judged, code: unknown, chain: Chain): boolean => {
  if (typeof code !== 'string') return false
  const { app } = judged
  const calls = scriptCallsOf(code)
  return (
    calls.namesCreateUser ||
    calls.worksOutAction ||
    (app.actions ?? []).some(
      ({ name, action }) => quotes(code, name) && sharedOpens(judged, name, action, chain)
    ) ||
    (app.agents ?? []).some(
      (agent) => (calls.worksOutAgent || quotes(code, agent.name)) && holdsAccounts(judged, agent)
    ) ||
    (app.automations ?? []).some(
      ({ name }) => (calls.worksOutAutomation || quotes(code, name)) && opens(judged, name, chain)
    )
  )
}

/** The automations a call may start: every one when the step computes the name. */
const calledBy = (app: App, name: unknown): readonly string[] => {
  if (isDynamic(name)) return (app.automations ?? []).map((automation) => automation.name)
  return typeof name === 'string' ? [name] : []
}

/** What `action` runs in place of a step of its own, when it is a script, an agent or a call. */
const indirectOf = (action: RawAction): 'code' | 'agent' | 'call' | undefined => {
  const { type, operator } = readActionIdentity(action)
  if (type === 'code') return 'code'
  if (type === 'ai' && operator === 'agent') return 'agent'
  return type === 'automation' && operator === 'call' ? 'call' : undefined
}

/** Whether a step opens an account in any way. */
const actionOpens = (judged: Judged, action: RawAction, chain: Chain): boolean => {
  const props = propsOf(action)
  const kind = indirectOf(action)
  if (kind === 'code') return codeOpens(judged, props['code'], chain)
  if (kind === 'agent') return agentOpens(judged, props['agent'])
  if (kind === 'call') {
    return calledBy(judged.app, props['name']).some((one) => opens(judged, one, chain))
  }
  return opensOne(action)
}

/** Whether the automation `name` does. */
const opens = (judged: Judged, name: string, callers: Chain): boolean => {
  if (callers.has(name)) return false
  const chain = new Set([...callers, name])
  return (actionsOf(judged.app, name) ?? []).some((action) => actionOpens(judged, action, chain))
}

const EXPRESSIONS = /\{\{[\s\S]*?\}\}/g
const FROM_THE_SERVER: ReadonlySet<string> = new Set(['env', '$env'])

const rootOf = (path: string): string => path.slice(0, path.indexOf('.'))

const QUOTED = /"[^"]*"|'[^']*'/g

/** Every path `template` reads, whatever stands around them. */
const everyPathOf = (template: unknown): readonly string[] =>
  typeof template !== 'string'
    ? []
    : (template.match(EXPRESSIONS) ?? []).flatMap(
        (expression) => expression.replaceAll(QUOTED, ' ').match(PATH) ?? []
      )

/** The step `path` reads, when `actions` declare it. */
const stepRead = (path: string, actions: readonly RawAction[]): RawAction | undefined => {
  const [root, second] = path.split('.')
  const name = root === 'steps' ? second : root
  return actions.find((action) => action['name'] === name)
}

/** Whether what `action` answers may come from elsewhere: a script calls an action, a call or an agent does. */
const callsOut = (action: RawAction): boolean => {
  const kind = indirectOf(action)
  if (kind !== 'code') return kind !== undefined
  const { code } = propsOf(action)
  return typeof code === 'string' && callsActions(code)
}

/** Whether what `action` answers may come from the data that started the run. */
const readsTheStart = (action: RawAction, actions: readonly RawAction[], seen: Chain): boolean => {
  const name = String(action['name'])
  if (seen.has(name)) return false
  if (callsOut(action)) return true
  const read = (JSON.stringify(propsOf(action)).match(EXPRESSIONS) ?? []).join(' ')
  if (/\btrigger\b/.test(read)) return true
  return (read.match(PATH) ?? []).some((path) => {
    const step = stepRead(path, actions)
    if (step !== undefined) return readsTheStart(step, actions, new Set([...seen, name]))
    // Neither a step nor the server's own settings: a loop's item, whatever its name.
    return rootOf(path) !== 'steps' && !FROM_THE_SERVER.has(rootOf(path))
  })
}

/** Whether `template` puts a password together from several values. */
const isJoined = (template: unknown): boolean => {
  const read = everyPathOf(template)
  return read.length > 1 && read.some((path) => !FROM_THE_SERVER.has(rootOf(path)))
}

/** Whether `template`, a password, is what an earlier step answered, or put together. */
const isRenamed = (template: unknown, actions: readonly RawAction[]): boolean =>
  isJoined(template) ||
  everyPathOf(template).some((path) => {
    const step = stepRead(path, actions)
    return step !== undefined && readsTheStart(step, actions, new Set())
  })

/** Whether `action`, a call, starts an automation that hides where its password came from. */
const callHides = (
  judged: Judged,
  action: RawAction,
  actions: readonly RawAction[],
  chain: Chain
): boolean => {
  const { app } = judged
  const { name, inputData } = propsOf(action)
  const called = calledBy(app, name)
  if (isDynamic(name)) return called.some((one) => opens(judged, one, chain))
  if (called.some((one) => hidingSteps(judged, one, chain).length > 0)) return true
  const handed = handedOn(app, action, chain)
  // Data handed on as one value: nothing says which of it the called automation reads.
  return typeof inputData === 'string'
    ? handed.length > 0
    : handed.some((template) => isRenamed(template, actions))
}

/** The steps of the automation `name` that keep its password from being followed. */
const hidingSteps = (judged: Judged, name: string, callers: Chain): readonly RawAction[] => {
  if (callers.has(name)) return []
  const chain = new Set([...callers, name])
  const actions = actionsOf(judged.app, name) ?? []
  return actions.filter((action) => {
    const kind = indirectOf(action)
    if (kind === 'call') return callHides(judged, action, actions, chain)
    if (kind !== undefined) return actionOpens(judged, action, chain)
    return chosenSecretProps(readActionIdentity(action)).some((prop) =>
      isRenamed(propsOf(action)[prop], actions)
    )
  })
}

/**
 * Whether a run of the automation `name` may open an account with a value the
 * configuration does not follow back to the data that started it. False for one
 * the configuration no longer declares.
 */
export const opensUnfollowedAccounts = (app: App, name: string): boolean =>
  hidingSteps({ app, past: false }, name, new Set()).length > 0

/** How a configuration reads the runs an earlier version recorded of the automation `name`. */
export const pastRunsOf = (
  app: App,
  name: string
): {
  /** Whether such a run may have opened an account with a password nothing names. */
  readonly concerned: boolean
  /** The scripts, agents and called automations that make it so: they may have made it up. */
  readonly answering: readonly string[]
} => {
  const hiding = hidingSteps({ app, past: true }, name, new Set())
  return {
    concerned: hiding.length > 0,
    answering: hiding
      .filter((action) => indirectOf(action) !== undefined)
      .map((action) => readActionIdentity(action).name),
  }
}

/** The steps of an automation that can open an account. */
export interface AccountSteps {
  /** Their names: a path or a loop that holds one is one. */
  readonly names: ReadonlySet<string>
  /** For each path or loop that holds some, their names. */
  readonly within: ReadonlyMap<string, readonly string[]>
}

/** The steps of the automation `name` that can open an account, in a run of this version. */
export const accountStepsOf = (app: App, name: string): AccountSteps => {
  const judged = { app, past: false }
  const chain = new Set([name])
  const holding = (actionsOf(app, name) ?? []).map((action) => {
    const [, ...inner] = stepsWithin(app, [action])
    return {
      name: readActionIdentity(action).name,
      opens: actionOpens(judged, action, chain),
      within: inner
        .filter((step) => actionOpens(judged, step, chain))
        .map((step) => readActionIdentity(step).name),
    }
  })
  const able = holding.filter(({ opens: itself, within }) => itself || within.length > 0)
  return {
    names: new Set(able.map((step) => step.name)),
    within: new Map(
      able.filter(({ within }) => within.length > 0).map((step) => [step.name, step.within])
    ),
  }
}
