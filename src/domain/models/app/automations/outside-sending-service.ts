/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a change would send outside the app: a step of an automation it adds
 * or changes that sends something of a run beyond the app.
 *
 * Such an automation opens records by another road than a permission: the
 * message leaves the app. It is found here so every door that writes an app
 * can say where it goes, the records counted.
 *
 * Deny by default. Only the type and operator pairs `step-reach-service.ts`
 * names stay inside: working on records, loops, branches, flow, waits, data,
 * dates, filters, state, a return to the calling automation, an in-app
 * notification where nobody signs themselves up, and an email or a text whose
 * every recipient is read as inside. Any other step, wherever it runs (in a
 * loop, in each path of a branch, in a reusable action, in an automation it
 * calls: the engine's own walker, `reachable-steps-service.ts`), in an
 * automation that is new or differs from the one of the same name before,
 * sends outside when it reads anything of the run: any of its words filled
 * from the run (`{{…}}`), a file it attaches by reference, or by nature (a
 * code step reads the run through its context, an AI agent acts on it). It is
 * named by its type and where it goes (a web host, an address). A call to an
 * automation the app does not name, or names by a template, cannot be read
 * from here, and is named so.
 *
 * An email or a text is read as inside only when each recipient value in
 * `to`, `cc` and `bcc` is exactly one template reading the record's own
 * email or phone detail, the address of the account a person detail of the
 * record names (only where nobody can sign themselves up), or exactly one bare mailbox that (left to the caller,
 * which reads the accounts where the app keeps them) an account of the app
 * signs in with, which counts only where nobody can sign themselves up.
 * Anything else (a list in one value, a display name, text around an address)
 * is held, naming each address the mailer would send to.
 *
 * Its records are those of the table its trigger watches, else of the table
 * its first record list reads, with that list's `equals` conditions; any other
 * condition, a condition filled in when it runs, or neither, makes the count
 * unknown. The hold reads recipients and templates, never what the words say.
 */

import { findEmailAddresses } from '@/domain/kernel/sanitize/email-redaction'
import { isBareMailbox } from '@/domain/kernel/sanitize/email-validation'
import { anyoneCanSignUp } from '@/domain/models/app/record-exposure-service'
import { stepReferenceOf, stepWalkerOf, type StepWalker } from './reachable-steps-service'
import {
  agentPlace,
  NAMED_PEOPLE,
  PAST_THE_BOUND,
  personPlace,
  stepPlace,
  UNNAMED_CALL,
  WHAT_EACH_RUN_CARRIES,
} from './sent-place-words-service'
import {
  expandedStepCount,
  MAX_EXPANDED_STEPS,
  type ExpansionIndex,
} from './step-expansion-bound-service'
import { stepPairOf, stepReachOf } from './step-reach-service'
import type { App } from '@/domain/models/app'

/** One `equals` condition of the list an automation reads, by stored column. */
export interface SentWhere {
  readonly column: string
  readonly value: string
}

/** How a step sends outside the app; `step` for any other step not known to stay inside. */
export type SendWay = 'email' | 'text' | 'web' | 'step'

/** Where a step sends to, as the summary names it. */
export interface SentPlace {
  /** The email address, the phone number, or the web address's host; else words for it, and those in French. */
  readonly name: string
  readonly french?: string | undefined
  /** Whether it is inside the app when an account of the app signs in with it. */
  readonly mayBeAccount: boolean
}

/** One step sending something of its runs outside the app. */
export interface OutsideSend {
  /** The automation's stored name. */
  readonly automation: string
  /** How it sends. */
  readonly way: SendWay
  /** The type of the step that sends, as the summary names it: "code", "email". */
  readonly step: string
  /** Where it sends: every recipient not read as the record's own. */
  readonly places: readonly SentPlace[]
  /** The stored table whose records are sent; `undefined` when none can be read. */
  readonly table: string | undefined
  /** How the person names those records: "Invoices". */
  readonly label: string
  /** The details of a record its words quote, as the person names them, in the order quoted. */
  readonly details: readonly string[]
  /** The conditions selecting them; `undefined` when they cannot be counted. */
  readonly where: readonly SentWhere[] | undefined
}

type Node = Readonly<Record<string, unknown>>

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const nodes = (value: unknown): readonly Node[] =>
  Array.isArray(value) ? value.filter(isNode) : []

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

export const propsOf = (step: Node): Node => (isNode(step['props']) ? step['props'] : {})

/** The templates and automations of an app, read once for every automation of it. */
export interface AppSteps {
  readonly walker: StepWalker
  readonly index: ExpansionIndex & { readonly automations: ReadonlyMap<string, Node> }
}

/** The first entry of each name, as a run finds one. */
const firstByName = (value: unknown): ReadonlyMap<string, Node> =>
  new Map(
    nodes(value)
      .toReversed()
      .map((entry) => [String(entry['name']), entry] as const)
  )

/** One reading of `app`'s reusable actions and automations. */
export const appStepsOf = (app: unknown): AppSteps => ({
  walker: stepWalkerOf(app),
  index: {
    templates: firstByName(isNode(app) ? app['actions'] : undefined),
    automations: firstByName(isNode(app) ? app['automations'] : undefined),
  },
})

/**
 * Every step `automation` runs, as the engine walks it: inside a loop, in each
 * path of a branch, in each reusable action it uses, its variables filled,
 * and in each automation it calls. `undefined` when it expands past the
 * engine's bound, which cannot be read from here.
 */
export const stepsOf = (app: AppSteps, automation: Node): readonly Node[] | undefined => {
  const self = `automation:${String(automation['name'])}`
  if (expandedStepCount(automation['actions'], app.index, self) > MAX_EXPANDED_STEPS)
    return undefined
  return app.walker
    .fromAutomation(automation)
    .map(({ step }) => step)
    .filter((step) => typeof step['type'] === 'string')
}

/** Every recipient template a notification is filled with from the run. */
const fromRunRecipients = (step: Node): readonly string[] =>
  stringsIn(propsOf(step)['recipients']).filter((recipient) => recipient.includes('{{'))

/** Whether a step is known to stay inside the app, by its type and operator. */
const staysInside = (app: unknown, step: Node): boolean => {
  const reach = stepReachOf(step)
  if (reach === 'inside') return true
  return (
    reach === 'inside-unless-anyone-signs-up' &&
    !(anyoneCanSignUp(app as App) && fromRunRecipients(step).length > 0)
  )
}

/** The steps that read the run by nature, not only through a template: code reads its context, an agent acts on it. */
const READS_RUN_BY_NATURE: ReadonlySet<string> = new Set(['code', 'ai/agent'])

/** The steps whose way of sending is read from their recipients or their web address. */
const KNOWN_WAYS: Readonly<Record<string, SendWay>> = {
  'email/send': 'email',
  'notification/sms': 'text',
  'webhook/send': 'web',
}

/** How a step may send outside the app; `undefined` for a step known to stay inside, or a call. */
export const wayOf = (app: unknown, step: Node): SendWay | undefined => {
  if (staysInside(app, step) || stepReferenceOf(step) !== undefined) return undefined
  if (step['type'] === 'http') return 'web'
  return KNOWN_WAYS[`${String(step['type'])}/${String(step['operator'])}`] ?? 'step'
}

/** The keys naming a step's recipients, which never count as its words. */
const RECIPIENT_KEYS: Readonly<Record<SendWay, readonly string[]>> = {
  email: ['to', 'cc', 'bcc'],
  text: ['to'],
  web: [],
  step: [],
}

/** Every string inside a value. */
const stringsIn = (value: unknown): readonly string[] => {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(stringsIn)
  return isNode(value) ? Object.values(value).flatMap(stringsIn) : []
}

/** The words of a step: every prop but its recipients. */
const wordsOf = (step: Node, way: SendWay): readonly string[] =>
  Object.entries(propsOf(step))
    .filter(([key]) => !RECIPIENT_KEYS[way].includes(key))
    .flatMap(([, value]) => stringsIn(value))

/** Whether an email attaches a file by reference: a stored key, a bucket's, a step's or a record's file. */
const attachesByReference = (step: Node): boolean => {
  if (step['type'] !== 'email') return false
  const { attachments }: { readonly attachments?: unknown } = propsOf(step)
  const files: readonly unknown[] = Array.isArray(attachments) ? attachments : [attachments]
  // A bundled asset is the app's own file, not a record's.
  return nodesOrTexts(files).some((file) => typeof file === 'string' || !('asset' in file))
}

/** The items of a list that are a text or an object, the rest left out. */
const nodesOrTexts = (value: readonly unknown[]): readonly (string | Node)[] =>
  value.filter(
    (each): each is string | Node => (typeof each === 'string' && each !== '') || isNode(each)
  )

/** Whether a step reads anything of the run: by nature, by a file it attaches, or through a word filled from it. */
export const fillsFromRun = (step: Node, way: SendWay): boolean =>
  (way === 'step' &&
    (READS_RUN_BY_NATURE.has(String(step['type'])) || READS_RUN_BY_NATURE.has(stepPairOf(step)))) ||
  attachesByReference(step) ||
  wordsOf(step, way).some((words) => words.includes('{{'))

/** A template reading one detail of the record a run is about: its stored column. */
const OWN_DETAIL = /^\{\{\s*(?:trigger\.(?:data\.)?record|loop\.item|item)\.(\w+)\s*\}\}$/

/** A template reading the address of the account a detail of that record names: its stored column. */
const OWN_PERSON = /^\{\{\s*(?:trigger\.(?:data\.)?record|loop\.item|item)\.(\w+)\.email\s*\}\}$/

/** The stored columns a template quotes of a record, in the order quoted. */
const QUOTED_COLUMN = /\{\{[^}]*\b(?:record|item)\.(\w+)/g

/** The fields of a stored table. */
const fieldsOf = (app: unknown, table: string | undefined): readonly Node[] =>
  nodes(
    (isNode(app) ? nodes(app['tables']) : []).find((node) => node['name'] === table)?.['fields']
  )

/** The field types a recipient of each way may be read from as the record's own. */
const OWN_TYPES: Readonly<Record<SendWay, readonly string[]>> = {
  email: ['email'],
  text: ['phone-number'],
  web: [],
  step: [],
}

/** Each template filled from the run that a value holds. */
const TEMPLATE = /\{\{[^}]*\}\}/g

/** Every recipient a value holds: each address the kernel finds in it, and each template filled from the run. */
const recipientsIn = (value: string): readonly string[] => [
  ...findEmailAddresses(value.replace(TEMPLATE, ' ')),
  ...[...value.matchAll(TEMPLATE)].map((match) => match[0]),
]

/** Every web address in a value. */
const WEB_ADDRESS = /https?:\/\/[^\s'"`<>]+/g

/** The recipient values of a key: each item of a list, or the one value written. */
const recipientValues = (value: unknown): readonly string[] =>
  (Array.isArray(value) ? value : [value])
    .flatMap((each) => (typeof each === 'string' ? [each.trim()] : stringsIn(each)))
    .filter((each) => each !== '')

/** The host a web address names, or the address as written when it has none to read. */
const hostOf = (url: unknown): string => {
  const written = text(url)?.trim() ?? ''
  const host = URL.canParse(written) ? new URL(written).host : ''
  return host === '' ? written : host
}

/** Where an AI agent step or a notification read as outside goes, as the summary names it. */
const namedPlaceOf = (step: Node): SentPlace | undefined => {
  const pair = stepPairOf(step)
  if (pair === 'ai/agent') return agentPlace(text(propsOf(step)['agent']) ?? '')
  if (pair === 'notification/create') return NAMED_PEOPLE
  return undefined
}

/** Where any other step goes: each web host and address its props name, else the step itself. */
const stepPlacesOf = (step: Node): readonly SentPlace[] => {
  const place = namedPlaceOf(step)
  if (place !== undefined) return [place]
  const written = stringsIn(propsOf(step))
  const named = [
    ...written.flatMap((each) => [...each.matchAll(WEB_ADDRESS)].map((match) => hostOf(match[0]))),
    ...written.flatMap((each) => findEmailAddresses(each)),
  ]
  if (named.length === 0) return [stepPlace(String(step['type']))]
  return [...new Set(named)].map((name) => ({ name, mayBeAccount: false }))
}

/**
 * Where a step sends that is not inside: a recipient value that is not exactly
 * the record's own detail nor exactly one bare mailbox is named by each
 * address the mailer would send to in it, never as an account.
 */
export const placesOf = (
  app: unknown,
  table: string | undefined,
  step: Node,
  way: SendWay
): readonly SentPlace[] => {
  if (way === 'web') return [{ name: hostOf(propsOf(step)['url']), mayBeAccount: false }]
  if (way === 'step') return stepPlacesOf(step)
  const props = propsOf(step)
  const fields = fieldsOf(app, table)
  const accountsCount = !anyoneCanSignUp(app as App)
  const own = (recipient: string): boolean => {
    const column = OWN_DETAIL.exec(recipient)?.[1]
    const field = fields.find((node) => node['name'] === column)
    return column !== undefined && OWN_TYPES[way].includes(String(field?.['type']))
  }
  const personAt = (recipient: string): Node | undefined => {
    const column = OWN_PERSON.exec(recipient)?.[1]
    return way === 'email'
      ? fields.find((node) => node['name'] === column && node['type'] === 'user')
      : undefined
  }
  return RECIPIENT_KEYS[way]
    .flatMap((key) => recipientValues(props[key]))
    .filter((recipient) => !own(recipient))
    .flatMap((recipient) => {
      const person = personAt(recipient)
      if (person !== undefined)
        return accountsCount ? [] : [personPlace(text(person['label']) ?? String(person['name']))]
      if (isBareMailbox(recipient))
        return [{ name: recipient, mayBeAccount: way === 'email' && accountsCount }]
      const addresses = way === 'email' ? recipientsIn(recipient) : []
      return (addresses.length === 0 ? [recipient] : addresses).map((name) => ({
        name,
        mayBeAccount: false,
      }))
    })
}

/** The stored columns a step's words quote, in the order quoted. */
const quotedColumns = (step: Node, way: SendWay): readonly string[] =>
  wordsOf(step, way).flatMap((words) =>
    [...words.matchAll(QUOTED_COLUMN)].flatMap((match) =>
      match[1] === undefined ? [] : [match[1]]
    )
  )

/**
 * The `equals` conditions of a list's filter; `undefined` when another
 * condition is there, or one filled in when it runs.
 */
export const equalsOf = (filter: unknown): readonly SentWhere[] | undefined => {
  if (filter === undefined) return []
  const conditions = isNode(filter) ? nodes(filter['conditions']) : []
  if (!isNode(filter) || Object.keys(filter).some((key) => key !== 'conditions')) return undefined
  // A condition filled in when it runs selects records nobody can count now.
  const read = conditions.map((condition) => {
    const column = text(condition['field'])
    const { value } = condition
    return condition['operator'] === 'equals' &&
      column !== undefined &&
      !column.includes('{{') &&
      (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') &&
      !String(value).includes('{{')
      ? { column, value: String(value) }
      : undefined
  })
  return read.every((condition) => condition !== undefined) ? read : undefined
}

/** The records an automation sends: the table its trigger watches, else its first list's. */
export const recordsOf = (
  automation: Node,
  steps: readonly Node[]
): { readonly table: string | undefined; readonly where: readonly SentWhere[] | undefined } => {
  // `trigger` as written; `triggers` once decoded.
  const triggers = [automation['trigger'], ...nodes(automation['triggers'])].filter(isNode)
  const watched = text(triggers.find((trigger) => trigger['type'] === 'record')?.['table'])
  if (watched !== undefined) return { table: watched, where: [] }
  const list = steps.find((step) => step['type'] === 'record' && step['operator'] === 'list')
  const table = list === undefined ? undefined : text(propsOf(list)['table'])
  return table === undefined
    ? { table: undefined, where: undefined }
    : { table, where: equalsOf(propsOf(list ?? {})['filter']) }
}

/** The entries an app lists under `key`, by stored name. */
const namedIn = (app: unknown, key: 'automations' | 'actions'): ReadonlyMap<string, Node> =>
  new Map(
    (isNode(app) ? nodes(app[key]) : []).flatMap((entry) => {
      const name = text(entry['name'])
      return name === undefined ? [] : [[name, entry] as const]
    })
  )

/** How the person names a table's records; what each run carries when none is read. */
export const labelOf = (app: unknown, table: string | undefined): string => {
  if (table === undefined) return WHAT_EACH_RUN_CARRIES.name
  const found = (isNode(app) ? nodes(app['tables']) : []).find((node) => node['name'] === table)
  return text(found?.['labelPlural']) ?? text(found?.['label']) ?? table
}

/** How the person names a column of a table: its label, else its name. */
const detailLabelOf = (app: unknown, table: string | undefined, column: string): string => {
  const field = fieldsOf(app, table).find((node) => node['name'] === column)
  return text(field?.['label']) ?? column
}

/** Whether a step calls an automation the app does not name, or names by a template. */
export const callsUnnamed = (app: AppSteps, step: Node): boolean => {
  if (stepPairOf(step) !== 'automation/call') return false
  const reference = stepReferenceOf(step)
  return reference?.kind !== 'automation' || !app.index.automations.has(reference.name)
}

/** How a summary names the step that sends. */
export const stepNameOf = (step: Node): string =>
  stepPairOf(step) === 'ai/agent' ? 'AI agent' : String(step['type'])

/**
 * The outside sends of one automation, one per step it runs: its own, those
 * of the reusable actions it uses and of the automations it calls, each a
 * send of this automation's records to its places. A call the app does not
 * name, and an automation past the bound, cannot be read: each is one send to
 * what cannot be read from here.
 */
const sendsOf = (
  app: unknown,
  read: AppSteps,
  name: string,
  automation: Node
): readonly OutsideSend[] => {
  const steps = stepsOf(read, automation)
  const records = recordsOf(automation, steps ?? [])
  const of = {
    automation: name,
    table: records.table,
    label: labelOf(app, records.table),
    where: records.where,
  }
  const unread = (place: SentPlace, step: string): OutsideSend => ({
    ...of,
    way: 'step',
    step,
    places: [place],
    details: [],
  })
  if (steps === undefined) return [unread(PAST_THE_BOUND, 'automation')]
  return steps.flatMap((step): readonly OutsideSend[] => {
    if (callsUnnamed(read, step)) return [unread(UNNAMED_CALL, 'call')]
    const way = wayOf(app, step)
    if (way === undefined || !fillsFromRun(step, way)) return []
    const places = placesOf(app, records.table, step, way)
    if (places.length === 0) return []
    const columns = [...new Set(quotedColumns(step, way))]
    return [
      {
        ...of,
        way,
        step: stepNameOf(step),
        places,
        details: columns.map((column) => detailLabelOf(app, records.table, column)),
      },
    ]
  })
}

/**
 * Every outside send the candidate adds: in an automation that is new, that
 * differs from the one of the same name in `before` (`undefined` when there
 * was no app), or that uses a reusable action that is new or differs. An
 * unchanged automation was already allowed.
 */
export const findOutsideSends = (inputs: {
  readonly before: unknown
  readonly candidate: unknown
}): readonly OutsideSend[] => {
  const read = appStepsOf(inputs.candidate)
  return changedAutomations(inputs).flatMap(([name, automation]) =>
    sendsOf(inputs.candidate, read, name, automation)
  )
}

/** A value with the keys of every object in order: the same thing written in another order reads the same. */
const ordered = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(ordered)
  if (!isNode(value)) return value
  return Object.fromEntries(
    Object.keys(value)
      .toSorted()
      .map((key) => [key, ordered(value[key])])
  )
}

/** The entries under `key` that are new in the candidate, or differ from the one of the same name before. */
const changedIn = (
  inputs: { readonly before: unknown; readonly candidate: unknown },
  key: 'automations' | 'actions'
): readonly (readonly [string, Node])[] => {
  const before = namedIn(inputs.before, key)
  return [...namedIn(inputs.candidate, key)].filter(([name, entry]) => {
    const earlier = before.get(name)
    return (
      earlier === undefined || JSON.stringify(ordered(earlier)) !== JSON.stringify(ordered(entry))
    )
  })
}

/**
 * The reusable actions (`actions`) of the candidate that are new, or differ
 * from the one of the same name in `before`, by stored name, each said new or not.
 */
export const changedReusableActions = (inputs: {
  readonly before: unknown
  readonly candidate: unknown
}): readonly { readonly name: string; readonly added: boolean }[] => {
  const before = namedIn(inputs.before, 'actions')
  return changedIn(inputs, 'actions').map(([name]) => ({ name, added: !before.has(name) }))
}

/**
 * The automations of the candidate that are new, differ from the one of the
 * same name in `before` (`undefined` when there was no app), or run a
 * reusable action that is new or differs, by stored name. Both are compared
 * as decoded: a key written in another order is no change. An unchanged
 * automation was already allowed.
 */
export const changedAutomations = (inputs: {
  readonly before: unknown
  readonly candidate: unknown
}): readonly (readonly [string, Node])[] => {
  const direct = new Set(changedIn(inputs, 'automations').map(([name]) => name))
  const templates = new Set(changedReusableActions(inputs).map(({ name }) => name))
  const walker = templates.size === 0 ? undefined : stepWalkerOf(inputs.candidate)
  const runsChanged = (automation: Node): boolean =>
    walker !== undefined &&
    walker
      .fromAutomation(automation)
      .some(({ through }) =>
        through.some((owner) => owner.kind === 'template' && templates.has(owner.name))
      )
  return [...namedIn(inputs.candidate, 'automations')].filter(
    ([name, automation]) => direct.has(name) || runsChanged(automation)
  )
}
