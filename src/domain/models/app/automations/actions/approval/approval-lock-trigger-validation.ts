/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  isOpenToEveryone,
  requiresOnlyASession,
} from '@/domain/models/app/auth/permission-evaluation'
import { openPressesOf, openPressReason } from '../../manual-press-reach-service'
import { rawTriggersOf } from '../../trigger-entries-service'

/**
 * Which triggers may raise a LOCKING approval request, on a record or on whole
 * tables. An allow-list, not a refuse-list: a trigger kind added later is
 * refused until someone rules on it.
 *
 * Accepted: `manual` (a record button starts one), unless it declares no
 * `requiredRole` and a page anyone may open presses it; `cron`; a `webhook`
 * checking a secret or a session (`public` is refused, and `projectKey` when
 * someone signed out can write its key table, since anyone could mint a key);
 * a `record` or `comment` event on a table nobody signed out can write; and an
 * `automation-call` whose every caller is itself accepted, judged through the
 * whole chain. An automation reached a second time is judged on its other
 * triggers; one no automation calls is accepted.
 *
 * A table someone signed out can write: a form open to everyone submits to
 * it, its `create`, `update` or `delete` permission is open to everyone, or,
 * for a comment event, it takes guest comments.
 *
 * When the app declares anonymous sign-in, a guest account is someone who is
 * not signed in: anyone obtains one. A page, a form or a write permission open
 * to its guest role, or to any signed-in account, is then open here too.
 *
 * Runs over the config as written. Pure.
 */

type RawRecord = Readonly<Record<string, unknown>>

const recordsOf = (value: unknown): readonly RawRecord[] =>
  Array.isArray(value) ? value.filter(isRecord) : []

/** The role a guest sign-in hands out, when the app declares anonymous sign-in. */
const guestRoleOf = (config: RawRecord): string | undefined => {
  const auth = isRecord(config['auth']) ? config['auth'] : {}
  const guest = recordsOf(auth['strategies']).find((strategy) => strategy['type'] === 'anonymous')
  if (guest === undefined) return undefined
  return typeof guest['role'] === 'string' ? guest['role'] : ''
}

/**
 * Whether a grant (`require`, a write permission) admits someone signed out:
 * everyone, or, with guest sign-in, any signed-in account or the guest role.
 */
const admitsSignedOut = (config: RawRecord, grant: unknown): boolean => {
  if (isOpenToEveryone(grant as never)) return true
  const guestRole = guestRoleOf(config)
  if (guestRole === undefined) return false
  return requiresOnlyASession(grant as never) || (Array.isArray(grant) && grant.includes(guestRole))
}

/** Whether the form `form` is open to someone signed out (no `access` included). */
const isOpenForm = (config: RawRecord, form: RawRecord): boolean => {
  const access = isRecord(form['access']) ? form['access'] : undefined
  const { require } = access ?? {}
  return require === undefined || admitsSignedOut(config, require)
}

/** Whether someone who is not signed in can write a record of `tableName`. */
const tableOpenToSignedOut = (config: RawRecord, tableName: unknown): boolean => {
  const submittedByOpenForm = recordsOf(config['forms']).some((form) => {
    const submitTo = isRecord(form['submitTo']) ? form['submitTo'] : {}
    return submitTo['table'] === tableName && isOpenForm(config, form)
  })
  const table = recordsOf(config['tables']).find((candidate) => candidate['name'] === tableName)
  const permissions = isRecord(table?.['permissions']) ? table['permissions'] : {}
  const openWrite = (['create', 'update', 'delete'] as const).some((operation) =>
    admitsSignedOut(config, permissions[operation])
  )
  return submittedByOpenForm || openWrite
}

/** Whether `tableName` takes comments from someone who is not signed in. */
const takesGuestComments = (config: RawRecord, tableName: unknown): boolean => {
  const table = recordsOf(config['tables']).find((candidate) => candidate['name'] === tableName)
  const comments = isRecord(table?.['comments']) ? table['comments'] : {}
  return comments['guestComments'] === true
}

/** Whether a step (or a step nested in it) calls the automation `callee`. */
const callsAutomation = (value: unknown, callee: string): boolean => {
  if (Array.isArray(value)) return value.some((entry) => callsAutomation(entry, callee))
  if (!isRecord(value)) return false
  const props = isRecord(value['props']) ? value['props'] : {}
  const self =
    value['type'] === 'automation' && value['operator'] === 'call' && props['name'] === callee
  return (
    self ||
    [value['actions'], value['paths'], props['actions'], props['paths']].some((nested) =>
      callsAutomation(nested, callee)
    )
  )
}

/** The automations whose steps call `callee`, in declaration order. */
const callersOf = (config: RawRecord, callee: string): readonly RawRecord[] =>
  recordsOf(config['automations']).filter((automation) =>
    callsAutomation(automation['actions'], callee)
  )

const nameOf = (automation: RawRecord): string => String(automation['name'] ?? '(unnamed)')

/** The reason fixed kinds of trigger are refused, keyed by type. */
const REFUSED_KINDS: Readonly<Record<string, string>> = {
  auth: 'an `auth` trigger',
  form: 'a `form` trigger',
  signature: 'a `signature` trigger',
  'automation-failure': 'an `automation-failure` trigger',
}

/** What a judge of one trigger kind reads. */
interface Judged {
  readonly config: RawRecord
  readonly automation: RawRecord
  readonly trigger: RawRecord
  readonly visited: ReadonlySet<string>
}

/** The reason a record or comment event on its table is refused, when its table is open. */
const eventOnOpenTable =
  (event: 'record' | 'comment') =>
  ({ config, trigger }: Judged): string | undefined => {
    const { table } = trigger
    const open =
      tableOpenToSignedOut(config, table) ||
      (event === 'comment' && takesGuestComments(config, table))
    return open
      ? `a ${event} event on '${String(table)}', which someone who is not signed in can write`
      : undefined
  }

/** The reason an `automation-call` is refused: a caller, up the chain, outside the list. */
const callFromOpenCaller = ({ config, automation, visited }: Judged): string | undefined => {
  const self = nameOf(automation)
  const next = new Set([...visited, self])
  const openCaller = callersOf(config, self)
    .filter((caller) => !next.has(nameOf(caller)))
    .find((caller) => lockBlockerOf(config, caller, next) !== undefined)
  return openCaller === undefined
    ? undefined
    : `an \`automation-call\` from '${nameOf(openCaller)}', which someone who is not signed in can start`
}

/**
 * The reason a manual run is refused: it declares no `requiredRole` and a page
 * someone signed out may open presses it: a page anyone may open, or, with
 * guest sign-in, one open to the guest role or to any signed-in account. A
 * declared role, or the run's default, needs an account.
 */
const manualPressedByVisitor = ({ config, automation, trigger }: Judged): string | undefined => {
  if (typeof trigger['requiredRole'] === 'string') return undefined
  const guestRole = guestRoleOf(config)
  // Only the guest role counts among roles: the list asks what someone signed out can do.
  const roles: ReadonlySet<string> = new Set(guestRole === undefined ? [] : [guestRole])
  const press = openPressesOf(config, nameOf(automation), roles).find(
    (candidate) => candidate.reach.kind === 'anyone' || guestRole !== undefined
  )
  return press === undefined ? undefined : openPressReason(press)
}

/** The reason a webhook is refused: no `auth`, a public endpoint, or a key anyone could mint. */
const webhookOpenToSignedOut = ({ config, trigger }: Judged): string | undefined => {
  const auth = isRecord(trigger['auth']) ? trigger['auth'] : undefined
  if (auth === undefined) return 'a webhook without `auth`'
  if (auth['type'] === 'public') return 'a public function endpoint'
  if (auth['type'] === 'projectKey' && tableOpenToSignedOut(config, auth['table'])) {
    return `a webhook checking a key read from table '${String(auth['table'])}', which someone who is not signed in can write`
  }
  return undefined
}

/** The judge of each trigger kind on the list; a kind absent here is refused. */
const JUDGES: Readonly<Record<string, (judged: Judged) => string | undefined>> = {
  manual: manualPressedByVisitor,
  cron: () => undefined,
  webhook: webhookOpenToSignedOut,
  record: eventOnOpenTable('record'),
  comment: eventOnOpenTable('comment'),
  'automation-call': callFromOpenCaller,
}

/** Why one trigger may not raise a locking request, or `undefined`. */
const triggerReasonOf = (judged: Judged): string | undefined => {
  const { type } = judged.trigger
  const kind = String(type)
  const judge = JUDGES[kind]
  if (judge !== undefined) return judge(judged)
  return REFUSED_KINDS[kind] ?? `a \`${kind}\` trigger`
}

/**
 * Why `automation` may not raise a locking request, or `undefined` when every
 * trigger it has is on the list. `visited` holds the automations already on
 * the chain being judged, so a cycle ends: one reached a second time is judged
 * on its other triggers.
 */
function lockBlockerOf(
  config: RawRecord,
  automation: RawRecord,
  visited: ReadonlySet<string>
): string | undefined {
  return rawTriggersOf(automation)
    .map((trigger) => triggerReasonOf({ config, automation, trigger, visited }))
    .find((reason) => reason !== undefined)
}

/**
 * The refusal of a locking request of `kind` in `automation`, or `undefined`
 * when every trigger of the automation may raise one. `where` names the
 * automation and the step.
 */
export const lockTriggerRefusalOf = (
  config: RawRecord,
  automation: RawRecord,
  where: string,
  kind: 'tables' | 'record'
): string | undefined => {
  const reason = lockBlockerOf(config, automation, new Set())
  return reason === undefined
    ? undefined
    : `${where}: a request with \`${kind}.lock: true\` may not be raised by ${reason}, since someone who is not signed in could start it and freeze ${kind === 'tables' ? 'whole tables' : 'a record'}. Raise it by hand, from a record button, on a schedule, from a webhook that checks a secret or a session, or from a record or comment event on a table only signed-in accounts can write.`
}
