/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { isEmbeddedAgent } from '@/domain/models/app/agent-embed'
import {
  isOpenToEveryone,
  requiresOnlyASession,
} from '@/domain/models/app/auth/permission-evaluation'
import { hasOperationPermission } from '@/domain/models/app/auth/permission-evaluator-service'
import { openPressReason, openPressesOf } from './manual-press-reach-service'
import { requiredManualTriggerRole } from './manual-trigger-role-service'
import {
  offeredTemplateVars,
  offersToAi,
  stepWalkerOf,
  type StepWalker,
} from './reachable-steps-service'
import { rawTriggersOf } from './trigger-entries-service'

/**
 * Who may start an automation: the ONE rule every step that reaches a host
 * reads (the SSH command, the file transfer).
 *
 * An ALLOW-LIST. A trigger is CLOSED only when one of these holds; every other
 * trigger is OPEN, including any kind of trigger added later, until this list
 * judges it:
 *
 *   - a schedule (`cron`) or the configuration being applied (`config-applied`);
 *   - a `manual` run whose declared `requiredRole` is not a role anyone can
 *     obtain on their own; or, declaring none, whose default role (the one the
 *     run applies, read from the run's own function) is not such a role and
 *     every page pressing it requires a role list holding no such role;
 *   - a `webhook` checking a secret the team gave its sender: `auth.type`
 *     `bearer`, `apiKey`, `hmac` or `basic`;
 *   - a `session` webhook whose `requiredRole` is declared and is not a role
 *     anyone can obtain on their own;
 *   - an `automation-call`, when at least one automation calls it and every
 *     caller is itself closed (a loop of calls is open, and so is a call whose
 *     target is named by a template, since it may reach any automation);
 *   - a `record` event on a table no grant opens: no `create`, `update` or
 *     `delete` granted to such a role (everyone and every signed-in account
 *     included), no form open to such a caller adding to it, no open automation
 *     writing it (an `ai` agent step whose agent writes it included), no action
 *     template offered to AI clients writing it, no agent such a caller may ask
 *     that writes it, and no automation writing a table it names by a template.
 *
 * A step writes the table it names (a record read aside), the record it
 * attaches a file to, and the record of the signing flow it moves
 * ({@link tablesWrittenBy}).
 *
 * "Writing" and "calling" read every step an automation or a template can run
 * (`reachable-steps-service`): a table written, or an automation called,
 * through an action template or a called automation counts.
 *
 * The roles anyone can obtain on their own are the role every new account
 * receives (`auth.defaultRole`, `member` when none is declared) and the role an
 * anonymous sign-in hands out, when the app declares one.
 *
 * An automation is closed when every one of its triggers is closed. Runs over
 * the config as written. Pure.
 */

type RawRecord = Readonly<Record<string, unknown>>

/** The webhook `auth.type`s that check a secret the team gave one sender. */
const SECRET_CHECKED_WEBHOOKS: ReadonlySet<string> = new Set(['bearer', 'apiKey', 'hmac', 'basic'])

/** Record operators that only read their table. */
const READING_RECORD_OPERATORS: ReadonlySet<string> = new Set(['read', 'list', 'aggregate'])

/** Why fixed kinds of trigger are open, keyed by type. */
const OPEN_KINDS: Readonly<Record<string, string>> = {
  auth: 'an `auth` trigger',
  form: 'a `form` trigger',
  comment: 'a `comment` trigger',
  signature: 'a `signature` trigger',
  'automation-failure': 'an `automation-failure` trigger',
}

const recordsOf = (value: unknown): readonly RawRecord[] =>
  Array.isArray(value) ? value.filter(isRecord) : []

const nameOf = (automation: RawRecord): string => String(automation['name'] ?? '(unnamed)')

const isTemplated = (value: unknown): boolean => typeof value === 'string' && value.includes('{{')

/** The roles anyone can hold by signing up or signing in anonymously. */
const selfServiceRolesOf = (config: RawRecord): ReadonlySet<string> => {
  const auth = isRecord(config['auth']) ? config['auth'] : {}
  const defaultRole = typeof auth['defaultRole'] === 'string' ? auth['defaultRole'] : 'member'
  const guest = recordsOf(auth['strategies']).find((strategy) => strategy['type'] === 'anonymous')
  const guestRole = typeof guest?.['role'] === 'string' ? [guest['role']] : []
  return new Set([defaultRole, ...guestRole])
}

const propsOf = (step: RawRecord): RawRecord => (isRecord(step['props']) ? step['props'] : {})

/** Every step `automation` can run, through templates and calls too. */
const stepsOf = (walker: StepWalker, automation: RawRecord): readonly RawRecord[] =>
  walker.fromAutomation(automation).map((reached) => reached.step)

/** The steps that call another automation. */
const callStepsOf = (walker: StepWalker, automation: RawRecord): readonly RawRecord[] =>
  stepsOf(walker, automation).filter(
    (step) => step['type'] === 'automation' && step['operator'] === 'call'
  )

/** The table of the signing flow a `signature` step names, or every flow's when a template names it. */
const signingFlowTables = (config: RawRecord, flow: unknown): readonly unknown[] => {
  const flows = recordsOf(config['signatures'])
  const named = isTemplated(flow) ? flows : flows.filter((candidate) => candidate['name'] === flow)
  return named.map((candidate) => candidate['table'])
}

/**
 * The tables a step may write, as the config names them (a name may hold a
 * template, which may be any table):
 *
 *   - the `table` of every step naming one, but a record read;
 *   - the record a generated or downloaded file is attached to
 *     (`output.attachTo.table`), whose update starts that table's automations;
 *   - the table of the signing flow a `signature` step moves, whose status it writes.
 */
export const tablesWrittenBy = (config: RawRecord, step: RawRecord): readonly string[] => {
  const props = propsOf(step)
  const reads = step['type'] === 'record' && READING_RECORD_OPERATORS.has(String(step['operator']))
  const output = isRecord(props['output']) ? props['output'] : {}
  const attachTo = isRecord(output['attachTo']) ? output['attachTo'] : {}
  const flows = step['type'] === 'signature' ? signingFlowTables(config, props['flow']) : []
  return [...(reads ? [] : [props['table']]), attachTo['table'], ...flows].filter(
    (table): table is string => typeof table === 'string'
  )
}

/** Whether a code step, which may write any table through its context, is among `steps`. */
const runsCode = (steps: readonly RawRecord[]): boolean =>
  steps.some((step) => step['type'] === 'code')

/** The agent tools that write the tables an agent names. */
const AGENT_RECORD_WRITES: ReadonlySet<string> = new Set([
  'record.create',
  'record.update',
  'record.delete',
])

/** The agent tool that may write any table. */
const AGENT_CODE_ACTION = 'code.runTypescript'

const stringsOf = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.map(String) : []

/**
 * Whether `agent` may write `table`: a record write on a table its tools name,
 * or code, which may write any. An agent whose embed is turned on may only
 * read (checked when the config is read, on the one reading of an embed both
 * rules share, `agent-embed.ts`), so it never writes; an embed turned off, or
 * declaring no `enabled`, changes nothing.
 */
export const agentWrites = (agent: RawRecord, table: string): boolean => {
  if (isEmbeddedAgent(agent)) return false
  const tools = isRecord(agent['tools']) ? agent['tools'] : {}
  const actions = stringsOf(tools['actions'])
  if (actions.includes(AGENT_CODE_ACTION)) return true
  return (
    actions.some((action) => AGENT_RECORD_WRITES.has(action)) &&
    stringsOf(tools['tables']).includes(table)
  )
}

/** Whether an `ai` `agent` step among `steps` runs an agent that writes `table`. */
const runsWritingAgent = (
  config: RawRecord,
  steps: readonly RawRecord[],
  table: string
): boolean => {
  const agents = recordsOf(config['agents'])
  return steps
    .filter((step) => step['type'] === 'ai' && step['operator'] === 'agent')
    .some((step) => {
      const named = propsOf(step)['agent']
      // An agent named by a template may be any agent.
      const candidates = isTemplated(named)
        ? agents
        : agents.filter((agent) => agent['name'] === named)
      return candidates.some((agent) => agentWrites(agent, table))
    })
}

/**
 * Who may ask `agent` outside any automation, worded for a refusal, when a
 * role anyone can obtain may: `undefined` for `none` or a list of team roles.
 */
const agentAskedBy = (agent: RawRecord, roles: ReadonlySet<string>): string | undefined => {
  const permissions = isRecord(agent['permissions']) ? agent['permissions'] : {}
  const trigger = permissions['trigger'] ?? 'authenticated'
  if (isOpenToEveryone(trigger as never)) return 'anyone may ask it'
  if (requiresOnlyASession(trigger as never)) return 'any signed-in account may ask it'
  const role = stringsOf(trigger).find((candidate) => roles.has(candidate))
  return role === undefined ? undefined : `any '${role}' account may ask it`
}

/** What one judge reads. */
interface Judged {
  readonly config: RawRecord
  readonly automation: RawRecord
  readonly trigger: RawRecord
  readonly roles: ReadonlySet<string>
  readonly walker: StepWalker
  /** The automations already on the chain being judged. */
  readonly visited: ReadonlySet<string>
}

/** Whether a form adding to `table` admits someone holding no role the team gave. */
const openFormAddsTo = (config: RawRecord, table: unknown, roles: ReadonlySet<string>): boolean =>
  recordsOf(config['forms']).some((form) => {
    const submitTo = isRecord(form['submitTo']) ? form['submitTo'] : {}
    if (submitTo['table'] !== table) return false
    const access = isRecord(form['access']) ? form['access'] : {}
    const { require } = access
    if (require === undefined || isOpenToEveryone(require as never)) return true
    if (requiresOnlyASession(require as never)) return true
    return !Array.isArray(require) || require.some((role) => roles.has(String(role)))
  })

/** Whether a role anyone can obtain may create, update or delete a record of `table`. */
const grantOpens = (config: RawRecord, table: unknown, roles: ReadonlySet<string>): boolean => {
  const tables = recordsOf(config['tables'])
  const declared = tables.find((candidate) => candidate['name'] === table)
  if (declared === undefined) return true
  const scope = tables as never
  return (['create', 'update', 'delete'] as const).some((operation) =>
    [...roles].some((role) => hasOperationPermission(operation, declared as never, { role }, scope))
  )
}

/** The automations of the config, judged together. */
interface Scope {
  readonly config: RawRecord
  readonly roles: ReadonlySet<string>
  readonly walker: StepWalker
}

/** How steps write `table`: the reason they may, worded after `who`, or `undefined`. */
const writingReason = (
  config: RawRecord,
  steps: readonly RawRecord[],
  table: string,
  who: string
): string | undefined => {
  const written = steps.flatMap((step) => tablesWrittenBy(config, step))
  if (written.some(isTemplated)) {
    return `${who} may write through a table named by a template`
  }
  const writes =
    runsCode(steps) || written.includes(table) || runsWritingAgent(config, steps, table)
  return writes ? `${who} writes` : undefined
}

/** The first action template offered to AI clients that writes `table`, worded, or `undefined`. */
const offeredTemplateWriting = ({ config, walker }: Scope, table: string): string | undefined =>
  recordsOf(config['actions'])
    .filter((template) => offersToAi(template['aiAccess']))
    .map((template) =>
      writingReason(
        config,
        walker.fromTemplate(template, offeredTemplateVars(template)).map((reached) => reached.step),
        table,
        `template '${nameOf(template)}', offered to AI clients,`
      )
    )
    .find((reason) => reason !== undefined)

/** Why a record event on its table is open, or `undefined`. */
const recordEventReason = (judged: Judged): string | undefined => {
  const { config, trigger, roles, visited, walker } = judged
  const { table } = trigger
  const where = `a record event on '${String(table)}'`
  if (typeof table !== 'string') return `${where}, a table named by a template`
  if (grantOpens(config, table, roles)) {
    return `${where}, which an account anyone can open may write`
  }
  if (openFormAddsTo(config, table, roles)) return `${where}, which a form open to anyone adds to`
  const writers = recordsOf(config['automations']).flatMap((writer) => {
    const reason = writingReason(config, stepsOf(walker, writer), table, `'${nameOf(writer)}'`)
    // An automation already on the chain adds nothing: it is judged on its other triggers.
    if (reason === undefined || visited.has(nameOf(writer))) return []
    if (reason.endsWith('by a template')) return [`${where}, which ${reason}`]
    return openReasonWithin(judged, writer, visited) === undefined
      ? []
      : [`${where}, which ${reason}, and anyone may start it`]
  })
  if (writers[0] !== undefined) return writers[0]
  const offered = offeredTemplateWriting(judged, table)
  if (offered !== undefined) return `${where}, which ${offered}`
  const asked = recordsOf(config['agents']).flatMap((agent) => {
    const who = agentWrites(agent, table) ? agentAskedBy(agent, roles) : undefined
    return who === undefined ? [] : [`${where}, which agent '${nameOf(agent)}' writes, and ${who}`]
  })
  return asked[0]
}

/** Why an `automation-call` is open, or `undefined` when every caller is closed. */
const callReason = (judged: Judged): string | undefined => {
  const { config, automation, visited, walker } = judged
  const self = nameOf(automation)
  const automations = recordsOf(config['automations'])
  const templated = automations.find((caller) =>
    callStepsOf(walker, caller).some((step) => isTemplated(propsOf(step)['name']))
  )
  if (templated !== undefined) {
    return `a call from '${nameOf(templated)}', which names the automation it calls by a template`
  }
  const callers = automations.filter((caller) =>
    callStepsOf(walker, caller).some((step) => propsOf(step)['name'] === self)
  )
  if (callers.length === 0) return 'an `automation-call` trigger no automation calls'
  const next = new Set([...visited, self])
  const looped = callers.find((caller) => next.has(nameOf(caller)))
  if (looped !== undefined) return `a loop of calls through '${nameOf(looped)}'`
  const open = callers.find((caller) => openReasonWithin(judged, caller, next) !== undefined)
  return open === undefined ? undefined : `a call from '${nameOf(open)}', which anyone may start`
}

/** Why a webhook is open, or `undefined` when it checks a secret or a team role. */
const webhookReason = ({ trigger, roles }: Judged): string | undefined => {
  const auth = isRecord(trigger['auth']) ? trigger['auth'] : undefined
  if (auth === undefined) return 'a webhook without `auth`'
  const type = String(auth['type'])
  if (SECRET_CHECKED_WEBHOOKS.has(type)) return undefined
  if (type === 'public') return 'a public function endpoint'
  if (type === 'session') {
    const role = auth['requiredRole']
    return typeof role === 'string' && !roles.has(role)
      ? undefined
      : 'a `session` webhook any account may call'
  }
  if (type === 'projectKey') return 'a webhook checking a key read from a table'
  return `a webhook with \`auth.type\` '${type}'`
}

/**
 * The role a manual run applies when its trigger declares none, read from the
 * run's own function (`admin`, or `member` when every connection-bound step is
 * a user-scoped `oauth2`).
 */
const defaultManualRole = (config: RawRecord, automation: RawRecord, trigger: RawRecord): string =>
  requiredManualTriggerRole(
    {
      triggers: [{ ...trigger, requiredRole: undefined }],
      actions: Array.isArray(automation['actions']) ? automation['actions'] : [],
    } as never,
    config as never
  )

/**
 * Why a manual run is open, or `undefined` when only the team may start it.
 * A declared role decides alone: the page press checks it too. Declaring
 * none, the run's default role decides, and so does every page pressing it.
 */
const manualReason = ({ config, automation, trigger, roles }: Judged): string | undefined => {
  const declared = trigger['requiredRole']
  const role =
    typeof declared === 'string' ? declared : defaultManualRole(config, automation, trigger)
  if (roles.has(role)) return `a manual run any '${role}' account may start`
  if (typeof declared === 'string') return undefined
  const press = openPressesOf(config, nameOf(automation), roles)[0]
  return press === undefined ? undefined : openPressReason(press)
}

/** The judge of each closed-able kind; a kind absent here is open. */
const JUDGES: Readonly<Record<string, (judged: Judged) => string | undefined>> = {
  cron: () => undefined,
  'config-applied': () => undefined,
  manual: manualReason,
  webhook: webhookReason,
  'automation-call': callReason,
  record: recordEventReason,
}

/** Why one trigger is open, or `undefined` when it is closed. */
const triggerReasonOf = (judged: Judged): string | undefined => {
  const kind = String(judged.trigger['type'])
  const judge = JUDGES[kind]
  if (judge !== undefined) return judge(judged)
  return OPEN_KINDS[kind] ?? `a \`${kind}\` trigger`
}

/** Why `automation` is open, judged on a chain already holding `visited`. */
function openReasonWithin(
  scope: Scope,
  automation: RawRecord,
  visited: ReadonlySet<string>
): string | undefined {
  const { config, roles, walker } = scope
  const next = new Set([...visited, nameOf(automation)])
  const triggers = rawTriggersOf(automation)
  if (triggers.length === 0) return 'an automation declaring no trigger'
  return triggers
    .map((trigger) =>
      triggerReasonOf({ config, automation, trigger, roles, walker, visited: next })
    )
    .find((reason) => reason !== undefined)
}

/**
 * Why anyone may start `automation`: the first of its triggers that is open,
 * worded for a refusal ("a webhook without `auth`"), or `undefined` when every
 * trigger it has is closed.
 */
export const openTriggerReasonOf = (config: RawRecord, automation: RawRecord): string | undefined =>
  openReasonWithin(
    { config, roles: selfServiceRolesOf(config), walker: stepWalkerOf(config) },
    automation,
    new Set()
  )

/** Whether a value holds a template expression anywhere: a string with `{{`, at any depth. */
export const holdsTemplate = (value: unknown): boolean => {
  if (typeof value === 'string') return value.includes('{{')
  if (Array.isArray(value)) return value.some(holdsTemplate)
  if (isRecord(value)) return Object.values(value).some(holdsTemplate)
  return false
}
