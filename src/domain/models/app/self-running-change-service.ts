/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a whole file changes outside the places known only to describe the
 * app, compared on the decoded apps (a new order, a reformatting, or a value
 * decoding the same is no change). Deny by default: every place of the app is
 * classified below, and a place nobody classified (a key added later) asks.
 *
 * - The places that describe: the app's name, display name, version,
 *   description and badge, its design, palette, languages, glossary and
 *   decisions, its links, redirects and assets, and its pages, component
 *   templates, forms and tables, except the keys inside them that run or send by themselves (a
 *   table's webhooks, retention, legal keep and calendar feed, a page's scripts, a form's
 *   embedding and the mail it sends its respondent) and, at any depth, a value
 *   naming an automation, an agent or a connection, or a script or an origin.
 * - Every other place asks, whatever it holds; removing anything from a place
 *   that asks asks too. An item is known by its name (`name`, else `key`, else
 *   `id`), so a renamed one reads as one removed and one added.
 *
 * Each change carries what the card names: the item, the addresses its new
 * value holds that the old one did not (a host for a web address), and the
 * automations a starter in a describing place starts. Pure.
 */

import { canonicalJson } from '@/domain/kernel/format/canonical-json'
import { isBareMailbox } from '@/domain/kernel/sanitize/email-validation'

/** Whether a place only describes the app, or asks the person when it changes. */
export type Placing = 'describes' | 'asks'

/** Every top-level place of the app. */
export const APP_PLACES: Readonly<Record<string, Placing>> = {
  name: 'describes',
  displayName: 'describes',
  version: 'describes',
  description: 'describes',
  badge: 'describes',
  design: 'describes',
  palette: 'describes',
  languages: 'describes',
  glossary: 'describes',
  decisions: 'describes',
  links: 'describes',
  redirects: 'describes',
  assets: 'describes',
  pages: 'describes',
  forms: 'describes',
  tables: 'describes',
  components: 'describes',
  automations: 'asks',
  actions: 'asks',
  agents: 'asks',
  connections: 'asks',
  env: 'asks',
  notifications: 'asks',
  auth: 'asks',
  analytics: 'asks',
  consent: 'asks',
  signatures: 'asks',
  buckets: 'asks',
  admin: 'asks',
  postgres: 'asks',
  systemSources: 'asks',
  readModels: 'asks',
  install: 'asks',
  sharedFolders: 'asks',
  llms: 'asks',
}

/** Every key of a table. */
export const TABLE_PLACES: Readonly<Record<string, Placing>> = {
  ...Object.fromEntries(
    [
      'id',
      'name',
      'label',
      'labelPlural',
      'description',
      'fields',
      'primaryKey',
      'unique',
      'views',
      'foreignKeys',
      'constraints',
      'permissions',
      'rowLevelPermissions',
      'dataProtection',
      'rules',
      'allowDestructive',
      'import',
      'cellColors',
      'templates',
      'source',
      'dateDependencies',
      'readTracking',
      'comments',
    ].map((key) => [key, 'describes'])
  ),
  webhooks: 'asks',
  retention: 'asks',
  legalKeep: 'asks',
  calendarFeed: 'asks',
}

/** Every key of a page. */
export const PAGE_PLACES: Readonly<Record<string, Placing>> = {
  ...Object.fromEntries(
    [
      'id',
      'name',
      'path',
      'languages',
      'meta',
      'components',
      'access',
      'toasts',
      'vars',
      'collection',
      'sitemap',
      'rss',
      'layout',
      'markdown',
      'contentDir',
      'source',
      'presence',
      'dataSource',
      'allowedTables',
      'redirectToFirst',
      'query',
      'params',
      'window',
      'invitation',
      'requires',
    ].map((key) => [key, 'describes'])
  ),
  scripts: 'asks',
}

/** Every key of a form. */
export const FORM_PLACES: Readonly<Record<string, Placing>> = {
  ...Object.fromEntries(
    [
      'id',
      'name',
      'title',
      'description',
      'path',
      'submitTo',
      'fields',
      'layout',
      'steps',
      'review',
      'fieldGroups',
      'labelPlacement',
      'stickyActions',
      'display',
      'classes',
      'className',
      'design',
      'classification',
      'meta',
      'emailQuestion',
      'access',
      'availability',
      'analytics',
      'results',
      'prefill',
      'prefetch',
      'quiz',
      'onSuccess',
      'endings',
      'onError',
      'editAfterSubmit',
    ].map((key) => [key, 'describes'])
  ),
  embed: 'asks',
  answerCopy: 'asks',
  saveAndResume: 'asks',
}

/**
 * How each describing place's items place their keys. A component template is
 * a page component, whose keys are its type's own: every one describes, and
 * what runs is caught at any depth below them, as on a page.
 */
const ITEM_PLACES: Readonly<Record<string, (key: string) => Placing | undefined>> = {
  tables: (key) => TABLE_PLACES[key],
  pages: (key) => PAGE_PLACES[key],
  forms: (key) => FORM_PLACES[key],
  components: () => 'describes',
}

/** Keys that, at any depth inside a describing place, run, send or name what does. */
export const RUNNING_KEYS: ReadonlySet<string> = new Set([
  'automation',
  'agent',
  'connection',
  'webhooks',
  'scripts',
  'inlineScripts',
  'externalScripts',
  'initScript',
  'embed',
  'allowOrigins',
])

type Node = Readonly<Record<string, unknown>>

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** One change outside the places that describe. */
export interface SelfRunningChange {
  /** The top-level place: `agents`, `env`, `tables`… */
  readonly place: string
  /** The item's name; `undefined` for a place that is one whole value (`auth`). */
  readonly name: string | undefined
  readonly does: 'added' | 'changed' | 'removed'
  /** The item's own words, when it has a title or a label (a form's title). */
  readonly title: string | undefined
  /** Addresses (a host for a web address) its new value holds that its old one did not. */
  readonly addresses: readonly string[]
  /** The automations it starts that it did not start before (a starter in a describing place). */
  readonly starts: readonly string[]
}

/** How an item of a list is known: its `name`, else `key`, else `id`, else its whole value. */
const nameOf = (item: unknown): string => {
  if (!isNode(item)) return canonicalJson(item)
  const known = item['name'] ?? item['key'] ?? item['id']
  return typeof known === 'string' || typeof known === 'number'
    ? String(known)
    : canonicalJson(item)
}

/** A list's items by name; a value that is not a list is one item under no name. */
const itemsOf = (value: unknown): ReadonlyMap<string | undefined, unknown> =>
  Array.isArray(value)
    ? new Map(value.map((item) => [nameOf(item), item] as const))
    : new Map(value === undefined ? [] : [[undefined, value] as const])

/** Every string a value holds, at any depth, with the key it sits under. */
const stringsOf = (value: unknown, key = ''): readonly (readonly [string, string])[] => {
  if (typeof value === 'string') return [[key, value]]
  if (Array.isArray(value)) return value.flatMap((item) => stringsOf(item, key))
  if (isNode(value)) return Object.entries(value).flatMap(([inner, held]) => stringsOf(held, inner))
  return []
}

const hostOf = (text: string): string | undefined =>
  URL.canParse(text) ? new URL(text).host || undefined : undefined

/** The addresses a value holds: the host of a web address, a mailbox, a host. */
const addressesOf = (value: unknown): readonly string[] => [
  ...new Set(
    stringsOf(value).flatMap(([key, text]) => {
      const trimmed = text.trim()
      if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return [hostOf(trimmed) ?? trimmed]
      if (isBareMailbox(trimmed)) return [trimmed]
      return key === 'host' ? [trimmed] : []
    })
  ),
]

/** The automations a value names, at any depth. */
const startsOf = (value: unknown): readonly string[] => [
  ...new Set(stringsOf(value).flatMap(([key, text]) => (key === 'automation' ? [text] : []))),
]

/** Every running key at or below `key`, with what it holds. */
const runningBelow = (value: unknown, key: string): readonly unknown[] => {
  if (RUNNING_KEYS.has(key)) return [{ [key]: value }]
  if (Array.isArray(value)) return value.flatMap((each) => runningBelow(each, ''))
  if (isNode(value))
    return Object.entries(value).flatMap(([inner, held]) => runningBelow(held, inner))
  return []
}

/** What of a describing item runs or sends by itself: its asking keys, and every running key below. */
const runningPartsOf = (
  item: unknown,
  placeOf: (key: string) => Placing | undefined
): readonly unknown[] => {
  if (!isNode(item)) return []
  return Object.entries(item).flatMap(([key, value]) =>
    placeOf(key) === 'describes' ? runningBelow(value, key) : [{ [key]: value }]
  )
}

const titleOf = (item: unknown): string | undefined => {
  if (!isNode(item)) return undefined
  const said = item['title'] ?? item['label'] ?? item['displayName']
  return typeof said === 'string' ? said : undefined
}

/** One change of an item, from its old and new values. */
const changeOf = (
  place: string,
  name: string | undefined,
  sides: { readonly before: unknown; readonly after: unknown; readonly item: unknown }
): SelfRunningChange => {
  const earlier = new Set([...addressesOf(sides.before)])
  const started = new Set(startsOf(sides.before))
  return {
    place,
    name,
    does: sides.before === undefined ? 'added' : sides.after === undefined ? 'removed' : 'changed',
    title: titleOf(sides.item),
    addresses: addressesOf(sides.after).filter((address) => !earlier.has(address)),
    starts: startsOf(sides.after).filter((automation) => !started.has(automation)),
  }
}

/** Whether a side holds nothing that runs. */
const empty = (parts: unknown): boolean =>
  parts === undefined || (Array.isArray(parts) && parts.length === 0)

/** The changes of one place, item by item; a describing place compares only what runs in it. */
const changesIn = (
  place: string,
  before: unknown,
  after: unknown
): readonly SelfRunningChange[] => {
  const placing = APP_PLACES[place] ?? 'asks'
  if (placing === 'describes' && ITEM_PLACES[place] === undefined) return []
  const items = ITEM_PLACES[place]
  const partsOf = (item: unknown): unknown =>
    items === undefined ? item : runningPartsOf(item, items)
  const old = itemsOf(before)
  const now = itemsOf(after)
  const names = [...new Set([...old.keys(), ...now.keys()])]
  return names.flatMap((name) => {
    const was = old.has(name) ? partsOf(old.get(name)) : undefined
    const is = now.has(name) ? partsOf(now.get(name)) : undefined
    if (items !== undefined && empty(was) && empty(is)) return []
    if (canonicalJson(was) === canonicalJson(is)) return []
    const sides = {
      before: empty(was) ? undefined : was,
      after: empty(is) ? undefined : is,
      item: now.get(name) ?? old.get(name),
    }
    return [changeOf(place, name, sides)]
  })
}

/**
 * Every change a candidate makes outside the places that describe the app,
 * the candidate's places first, then those it no longer has. In a describing
 * place, `added` and `removed` speak of what runs in an item, not of the item. `before` is `undefined` for no app:
 * everything the candidate holds outside them is added.
 */
export const selfRunningChanges = (inputs: {
  readonly before: unknown
  readonly candidate: unknown
}): readonly SelfRunningChange[] => {
  const before = isNode(inputs.before) ? inputs.before : {}
  const candidate = isNode(inputs.candidate) ? inputs.candidate : {}
  const places = [...new Set([...Object.keys(candidate), ...Object.keys(before)])]
  return places.flatMap((place) => changesIn(place, before[place], candidate[place]))
}

/** A notification kind whose channel the candidate turns on. */
export interface ChannelTurnedOn {
  readonly kind: string
  readonly channel: string
}

/** An app's notification kinds by name. */
const kindsOf = (app: unknown): ReadonlyMap<string | undefined, unknown> => {
  const notifications = isNode(app) ? app['notifications'] : undefined
  return itemsOf(isNode(notifications) ? notifications['kinds'] : undefined)
}

/** The notification channels a candidate turns on, kind by kind. */
export const channelsTurnedOn = (inputs: {
  readonly before: unknown
  readonly candidate: unknown
}): readonly ChannelTurnedOn[] => {
  const old = kindsOf(inputs.before)
  return [...kindsOf(inputs.candidate)].flatMap(([name, kind]) => {
    const channels = isNode(kind) && isNode(kind['channels']) ? kind['channels'] : {}
    const was = old.get(name)
    const had = isNode(was) && isNode(was['channels']) ? was['channels'] : {}
    return Object.entries(channels)
      .filter(([channel, on]) => on === true && had[channel] !== true)
      .map(([channel]) => ({ kind: titleOf(kind) ?? name ?? '', channel }))
  })
}

/** An agent the candidate adds or changes that runs on a schedule or reaches past the app's records. */
export interface AgentReach {
  readonly name: string
  readonly scheduled: boolean
  /** Its tools that reach past the app's records. */
  readonly outside: readonly string[]
  /** The unchanged automations that hand their records to it. */
  readonly handedBy: readonly string[]
}

/** What an agent's tools reach past the app's records: every action but a record one, and every other tool. */
const outsideToolsOf = (agent: Node): readonly string[] => {
  const tools = isNode(agent['tools']) ? agent['tools'] : {}
  const actions = Array.isArray(tools['actions']) ? tools['actions'] : []
  const others = Object.keys(tools).filter((key) => key !== 'tables' && key !== 'actions')
  const reaching = actions.filter(
    (action): action is string => typeof action === 'string' && !action.startsWith('record.')
  )
  const extra = ['mcp', 'skills', 'embed'].filter((key) => agent[key] !== undefined)
  return [...reaching, ...others, ...extra]
}

/** The agents a candidate adds or changes that run by themselves or reach past the app's records. */
export const agentReaches = (inputs: {
  readonly before: unknown
  readonly candidate: unknown
}): readonly AgentReach[] => {
  const changed = selfRunningChanges(inputs).filter(
    (change) => change.place === 'agents' && change.does !== 'removed'
  )
  const agents = itemsOf(isNode(inputs.candidate) ? inputs.candidate['agents'] : undefined)
  const automations = isNode(inputs.candidate) ? inputs.candidate['automations'] : undefined
  const handing = (name: string): readonly string[] =>
    (Array.isArray(automations) ? automations : [])
      .filter((automation) =>
        stringsOf(automation).some(([key, text]) => key === 'agent' && text === name)
      )
      .map(nameOf)
  return changed.flatMap(({ name }) => {
    const agent = agents.get(name)
    if (!isNode(agent) || name === undefined) return []
    const scheduled = agent['schedule'] !== undefined
    const outside = outsideToolsOf(agent)
    const handedBy = handing(name)
    return scheduled || outside.length > 0 || handedBy.length > 0
      ? [{ name, scheduled, outside, handedBy }]
      : []
  })
}
