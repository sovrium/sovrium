/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `change` of a page, an automation or the app: the settings beside a detail's.
 *
 * A page takes its title, the details it shows in order, its sort and who
 * opens it; an automation whether it is on, its schedule, and its email's
 * subject and message; the app its main colour and a new role. Only the one
 * setting moves. A setting the part does not take is refused by the caller.
 */

import { nearestBusinessNames } from '@/domain/kernel/matching/business-name-match'
import { readSchedule } from './automations/trigger/schedule-phrase-service'
import { atAddress, opensAsIs, showMeFor, shownAt } from './edit-operation-address-service'
import {
  automationTableOf,
  isChoiceKind,
  kindOfType,
  optionValuesOf,
  resolveAutomation,
  resolveEntity,
  resolveField,
  resolvePage,
  type AutomationPart,
  type EntityPart,
  type FieldPart,
} from './edit-operation-app-parts-service'
import { humanize } from './edit-operation-app-words-service'
import { fillDetails } from './edit-operation-automation-plan-service'
import { scheduleWords } from './edit-operation-automation-words-service'
import {
  findDetail,
  partOfSetting,
  planDetailSetting,
  settingRefused,
} from './edit-operation-change-plan-service'
import { detailChoicesOf, planWithChoices } from './edit-operation-choice-service'
import { callWords, NOTHING } from './edit-operation-detail-words-service'
import { appDetailsOf } from './edit-operation-next-call-service'
import {
  alreadySo,
  cannotPlace,
  listWords,
  refuse,
  type CountRead,
  type EditPlan,
  type PlanInput,
} from './edit-operation-plan-service'
import { severalKinds } from './edit-operation-several-kinds-service'
import { appendNestedItem, replaceRootItem, setRootValue } from './edit-operation-yaml-service'
import type { ScreenPart } from './edit-operation-screen-parts-service'
import type { ChangeArguments } from '@/domain/models/api/config'

type Node = Readonly<Record<string, unknown>>

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const PLAN_KINDS: ReadonlySet<unknown> = new Set(['answer', 'write', 'count', 'owner'])

const isPlan = (value: unknown): value is EditPlan => isNode(value) && PLAN_KINDS.has(value['kind'])

/** The words a text setting needs, or the refusal saying so. */
const textOf = (
  setting: string,
  value: ChangeArguments['value'],
  example: Node
): string | EditPlan =>
  typeof value === 'string' && value.trim() !== ''
    ? value.trim()
    : refuse(
        'invalid-arguments',
        `"${setting}" takes words, as in ${callWords(example)}. ${NOTHING}`
      )

// ---------------------------------------------------------------------------
// A page
// ---------------------------------------------------------------------------

/** A tree with its first component reading a table edited: whether one was, and why it failed. */
interface Edited {
  readonly tree: unknown
  readonly found: boolean
  readonly failed?: EditPlan | undefined
}

/** The tree with the first component reading `table` replaced by `edit`, or why `edit` refused it. */
const editSource = (
  node: unknown,
  table: string,
  edit: (component: Node) => Node | EditPlan
): Edited => {
  if (Array.isArray(node))
    return node.reduce<Edited & { readonly tree: readonly unknown[] }>(
      (done, item) => {
        if (done.found) return { ...done, tree: [...done.tree, item] }
        const next = editSource(item, table, edit)
        return { tree: [...done.tree, next.tree], found: next.found, failed: next.failed }
      },
      { tree: [], found: false }
    )
  if (!isNode(node)) return { tree: node, found: false }
  const source = node['dataSource']
  if (isNode(source) && source['table'] === table) {
    const edited = edit(node)
    return isPlan(edited)
      ? { tree: node, found: true, failed: edited }
      : { tree: edited, found: true }
  }
  const children = editSource(node['children'], table, edit)
  return children.found
    ? { ...children, tree: { ...node, children: children.tree } }
    : { tree: node, found: false }
}

/** The one kind of thing a page shows, or the refusal saying it shows several or none. */
const entityShown = (input: PlanInput, page: ScreenPart): EntityPart | EditPlan => {
  const tables = [...page.shows.keys()]
  const entity = input.parts.entities.find((each) => each.name === tables[0])
  if (tables.length === 1 && entity !== undefined) return entity
  return refuse(
    'not-allowed-here',
    `The page ${page.display} shows ${tables.length === 0 ? 'no kind of thing' : 'several kinds of thing'}, so its details cannot be set from here. ${NOTHING}`
  )
}

/** The page's components with the one reading `entity` edited, or why it cannot be. */
const withSource = (
  input: PlanInput,
  page: ScreenPart,
  edit: (component: Node, entity: EntityPart) => Node | EditPlan
): Node | EditPlan => {
  const entity = entityShown(input, page)
  if (isPlan(entity)) return entity
  const edited = editSource(page.raw['components'], entity.name, (component) =>
    edit(component, entity)
  )
  if (edited.failed !== undefined) return edited.failed
  return edited.found
    ? { ...page.raw, components: edited.tree }
    : cannotPlace(`The page ${page.display}`)
}

/** `details`: the details a page shows, in that order, each keeping the heading it had. */
const detailsEdit =
  (value: ChangeArguments['value'], page: ScreenPart) =>
  (component: Node, entity: EntityPart): Node | EditPlan => {
    if (!Array.isArray(value))
      return refuse(
        'invalid-arguments',
        `"details" takes the details in order, as in ${callWords({ thing: page.display, setting: 'details', value: entity.fields.slice(0, 2).map((field) => field.display) })}. ${NOTHING}`
      )
    const fields = (value as readonly string[]).map((said) => ({
      said,
      field: resolveField(entity, said),
    }))
    const unknown = fields.find(({ field }) => field === undefined)
    if (unknown !== undefined)
      return refuse(
        'unknown-name',
        `${entity.display} have no detail "${unknown.said}". Their details are ${listWords(entity.fields.map((field) => field.display))}. ${NOTHING}`,
        entity.fields.map((field) => field.display)
      )
    const had = Array.isArray(component['columns']) ? (component['columns'] as unknown[]) : []
    const columns = fields.flatMap(({ field }) => {
      if (field === undefined) return []
      const kept = had.find((column) => isNode(column) && column['field'] === field.name)
      return [kept ?? { field: field.name, label: field.written }]
    })
    return { ...component, columns }
  }

const DESCENDING = /\s*,?\s*(?:newest first|latest first|highest first|descending|desc|z to a)\s*$/i

/** `sort`: the order a page lists its records in, by one detail. */
const sortEdit =
  (value: ChangeArguments['value'], page: ScreenPart) =>
  (component: Node, entity: EntityPart): Node | EditPlan => {
    const said = typeof value === 'string' ? value : ''
    const field = resolveField(entity, said.replace(DESCENDING, ''))
    if (field === undefined)
      return refuse(
        'invalid-arguments',
        `"sort" takes a detail of ${entity.display}, and "newest first" to reverse it, as in ${callWords({ thing: page.display, setting: 'sort', value: `${entity.fields[0]?.display ?? 'Name'}, newest first` })}. ${NOTHING}`,
        entity.fields.map((each) => each.display)
      )
    const direction = DESCENDING.test(said) ? 'desc' : 'asc'
    const source = isNode(component['dataSource']) ? component['dataSource'] : {}
    return { ...component, dataSource: { ...source, sort: [{ field: field.name, direction }] } }
  }

/** `who`: who opens a page: anyone, signed-in people, or the people of one role. */
const whoOf = (
  input: PlanInput,
  page: ScreenPart,
  value: ChangeArguments['value']
): Node | EditPlan => {
  const said = typeof value === 'string' ? value.trim().toLowerCase() : ''
  const { access: _access, ...open } = page.raw
  if (said === 'anyone') return open
  if (!input.signIn)
    return refuse(
      'missing-prerequisite',
      `Nobody signs in to this app yet, so the page is for anyone. To keep it for signed-in people, call set_access on what it shows. ${NOTHING}`
    )
  const redirectTo = input.loginPage ?? '/login'
  if (said === 'signed-in') return { ...page.raw, access: { require: 'authenticated', redirectTo } }
  const role = input.roles.find((known) => known === said || `${known}s` === said)
  if (role !== undefined) return { ...page.raw, access: { require: [role], redirectTo } }
  return refuse(
    'invalid-arguments',
    `"who" takes "anyone", "signed-in" or a role: ${listWords(input.roles)}. ${NOTHING}`,
    ['anyone', 'signed-in', ...input.roles]
  )
}

/** The page rewritten with one setting, or why it cannot be. */
const pageWith = (input: PlanInput, page: ScreenPart, args: ChangeArguments): Node | EditPlan => {
  if (args.setting === 'title') {
    const title = textOf('title', args.value, {
      thing: page.display,
      setting: 'title',
      value: 'Unpaid invoices',
    })
    if (isPlan(title)) return title
    const meta = isNode(page.raw['meta']) ? page.raw['meta'] : {}
    return { ...page.raw, meta: { ...meta, title } }
  }
  if (args.setting === 'details') return withSource(input, page, detailsEdit(args.value, page))
  if (args.setting === 'sort') return withSource(input, page, sortEdit(args.value, page))
  return whoOf(input, page, args.value)
}

/** One setting of a page. */
export const planPageSetting = (
  input: PlanInput,
  page: ScreenPart,
  args: ChangeArguments
): EditPlan => {
  if (!['title', 'details', 'sort', 'who'].includes(args.setting))
    return settingRefused('page', args.setting, {
      thing: page.display,
      setting: 'title',
      value: 'Unpaid invoices',
    })
  const raw = pageWith(input, page, args)
  if (isPlan(raw)) return raw
  const content = replaceRootItem(input.text, 'pages', page.name, raw)
  if (content === undefined) return cannotPlace(`The page ${page.display}`)
  return {
    kind: 'write',
    content,
    changed: [{ kind: 'page', name: page.display, ...shownAt(input.parts, page) }],
    summary: `The page ${page.display}${atAddress(page)} now has its ${args.setting === 'who' ? 'access' : args.setting} set to ${JSON.stringify(args.value)}.`,
    ...shownAt(input.parts, page),
  }
}

// ---------------------------------------------------------------------------
// An automation
// ---------------------------------------------------------------------------

/** Every email step of an automation rewritten by `edit`, with the scope it reads records in. */
const editEmails = (
  steps: unknown,
  edit: (props: Node, scope: 'trigger.data.record' | 'loop.item') => Node | EditPlan,
  scope: 'trigger.data.record' | 'loop.item'
): { readonly steps: unknown; readonly count: number; readonly failed?: EditPlan } => {
  if (!Array.isArray(steps)) return { steps, count: 0 }
  return steps.reduce<{
    readonly steps: readonly unknown[]
    readonly count: number
    readonly failed?: EditPlan
  }>(
    (done, step) => {
      if (done.failed !== undefined || !isNode(step))
        return { ...done, steps: [...done.steps, step] }
      const props = isNode(step['props']) ? step['props'] : {}
      if (step['type'] === 'email') {
        const next = edit(props, scope)
        if (isPlan(next)) return { ...done, failed: next }
        return { steps: [...done.steps, { ...step, props: next }], count: done.count + 1 }
      }
      if (step['type'] === 'loop') {
        const inner = editEmails(props['actions'], edit, 'loop.item')
        if (inner.failed !== undefined) return { ...done, failed: inner.failed }
        return {
          steps: [...done.steps, { ...step, props: { ...props, actions: inner.steps } }],
          count: done.count + inner.count,
        }
      }
      return { ...done, steps: [...done.steps, step] }
    },
    { steps: [], count: 0 }
  )
}

/** An automation rewritten with one setting, with its words, or why it cannot be. */
type AutomationChange = { readonly raw: Node; readonly words: string } | EditPlan

/** `on`: whether an automation acts; one turned off stays, unrun. */
const onWith = (raw: Node, name: string, value: ChangeArguments['value']): AutomationChange => {
  const on = value ?? true
  if (typeof on !== 'boolean')
    return refuse(
      'invalid-arguments',
      `"on" takes true or false, as in ${callWords({ thing: name, setting: 'on', value: false })}. ${NOTHING}`
    )
  if ((raw['enabled'] !== false) === on)
    return alreadySo(`The automation ${name} is already ${on ? 'on' : 'off'}.`)
  const { enabled: _enabled, ...rest } = raw
  return on
    ? { raw: rest, words: `The automation ${name} is on again.` }
    : {
        raw: { ...rest, enabled: false },
        words: `The automation ${name} is now off: it no longer acts until turned on again.`,
      }
}

/** `schedule`: when an automation acting on a schedule runs, in words. */
const scheduleWith = (
  raw: Node,
  name: string,
  value: ChangeArguments['value']
): AutomationChange => {
  const said = textOf('schedule', value, {
    thing: name,
    setting: 'schedule',
    value: 'every weekday at 9:00',
  })
  if (isPlan(said)) return said
  const trigger = isNode(raw['trigger']) ? raw['trigger'] : {}
  if (trigger['type'] !== 'cron')
    return refuse(
      'invalid-arguments',
      `The automation ${name} runs when a record changes, not on a schedule. ${NOTHING}`
    )
  const read = readSchedule(said)
  if (!read.ok) return refuse('invalid-arguments', `${read.reason} ${NOTHING}`)
  return {
    raw: { ...raw, trigger: { ...trigger, expression: read.cron } },
    words: `The automation ${name} now runs ${scheduleWords(said)}.`,
  }
}

/** `subject` or `message`: the words of every email an automation sends, details in braces. */
const emailWith = (
  input: PlanInput,
  raw: Node,
  name: string,
  args: ChangeArguments
): AutomationChange => {
  const key = args.setting === 'subject' ? 'subject' : 'body'
  const said = textOf(args.setting, args.value, {
    thing: name,
    setting: args.setting,
    value: 'Invoice {Number}',
  })
  if (isPlan(said)) return said
  const entity = input.parts.entities.find((each) => each.name === automationTableOf(raw))
  if (entity === undefined) return cannotPlace(`The automation ${name}`)
  const edited = editEmails(
    raw['actions'],
    (props, scope) => {
      const filled = fillDetails(entity, said, scope)
      return isPlan(filled) ? filled : { ...props, [key]: filled }
    },
    'trigger.data.record'
  )
  if (edited.failed !== undefined) return edited.failed
  if (edited.count === 0)
    return refuse(
      'invalid-arguments',
      `The automation ${name} sends no email, so it has no ${args.setting}. ${NOTHING}`
    )
  return {
    raw: { ...raw, actions: edited.steps },
    words: `The automation ${name} now emails with the ${args.setting} "${said}".`,
  }
}

/** The automation rewritten with one setting, with its words, or why it cannot be. */
const automationWith = (
  input: PlanInput,
  automation: AutomationPart,
  args: ChangeArguments
): AutomationChange => {
  const { raw } = automation
  const name = humanize(automation.name)
  if (args.setting === 'on') return onWith(raw, name, args.value)
  if (args.setting === 'schedule') return scheduleWith(raw, name, args.value)
  return emailWith(input, raw, name, args)
}

/** One setting of an automation. */
export const planAutomationSetting = (
  input: PlanInput,
  automation: AutomationPart,
  args: ChangeArguments
): EditPlan => {
  const name = humanize(automation.name)
  if (!['on', 'schedule', 'subject', 'message'].includes(args.setting))
    return settingRefused('automation', args.setting, { thing: name, setting: 'on', value: false })
  const changed = automationWith(input, automation, args)
  if (isPlan(changed)) return changed
  const content = replaceRootItem(input.text, 'automations', automation.name, changed.raw)
  if (content === undefined) return cannotPlace(`The automation ${name}`)
  return { kind: 'write', content, changed: [{ kind: 'automation', name }], summary: changed.words }
}

// ---------------------------------------------------------------------------
// The app
// ---------------------------------------------------------------------------

const HEX = /^#[0-9a-f]{6}$/i

/** The stored name of a role a person named: "Project managers" → "project-managers". */
const roleNameOf = (said: string): string =>
  said
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

/**
 * The colour words `colour` takes, each with the one shade the engine draws:
 * dark enough that white text on it stays readable (contrast 4.5:1 or more).
 */
export const COLOUR_WORDS: Readonly<Record<string, string>> = {
  red: '#b91c1c',
  orange: '#c2410c',
  yellow: '#a16207',
  green: '#15803d',
  teal: '#0f766e',
  blue: '#1d4ed8',
  indigo: '#4338ca',
  purple: '#7e22ce',
  pink: '#be185d',
  brown: '#78350f',
  grey: '#4b5563',
  black: '#171717',
}

/**
 * The same twelve words in French, each the English word whose shade it takes:
 * the engine's own closed list in the product's second language.
 */
export const FRENCH_COLOUR_WORDS: Readonly<Record<string, string>> = {
  rouge: 'red',
  orange: 'orange',
  jaune: 'yellow',
  vert: 'green',
  sarcelle: 'teal',
  bleu: 'blue',
  indigo: 'indigo',
  violet: 'purple',
  rose: 'pink',
  marron: 'brown',
  gris: 'grey',
  noir: 'black',
}

/** `colour`: the app's main colour, on its buttons, links and highlights. */
const planColour = (input: PlanInput, value: ChangeArguments['value']): EditPlan => {
  const sent = typeof value === 'string' ? value.trim().toLowerCase() : ''
  const said = Object.hasOwn(FRENCH_COLOUR_WORDS, sent) ? (FRENCH_COLOUR_WORDS[sent] ?? sent) : sent
  const word = Object.hasOwn(COLOUR_WORDS, said) ? said : undefined
  const colour = word === undefined ? said : (COLOUR_WORDS[word] ?? said)
  if (!HEX.test(colour))
    return refuse(
      'invalid-arguments',
      `"colour" takes one of the words ${listWords(Object.keys(COLOUR_WORDS))}, or a shade written #rrggbb, as in ${callWords({ thing: 'app', setting: 'colour', value: '#1f6f50' })}; #fff is written #ffffff. ${NOTHING}`,
      Object.keys(COLOUR_WORDS)
    )
  const content = setRootValue(input.text, ['design', 'colors', 'primary'], colour)
  if (content === undefined) return cannotPlace("The app's colours")
  return {
    kind: 'write',
    content,
    changed: [{ kind: 'label', name: 'Main colour' }],
    summary: `The app's main colour is now ${word === undefined ? colour : `${word} (${colour})`}, on its buttons, links and highlights.`,
  }
}

/** `add-role`: a role the app's rules can name, stored in lowercase. */
const planAddRole = (input: PlanInput, value: ChangeArguments['value']): EditPlan => {
  const role = roleNameOf(typeof value === 'string' ? value : '')
  if (!/^[a-z][a-z0-9-]*$/.test(role))
    return refuse(
      'invalid-arguments',
      `"add-role" takes the role's name, as in ${callWords({ thing: 'app', setting: 'add-role', value: 'Managers' })}. ${NOTHING}`
    )
  if (input.roles.includes(role)) return alreadySo(`The app already has the role ${role}.`)
  if (!input.signIn)
    return refuse(
      'missing-prerequisite',
      `Nobody signs in to this app yet, so it has no roles. Give a page to signed-in people first with add_page, then add the role. ${NOTHING}`
    )
  const content = appendNestedItem(input.text, ['auth'], 'roles', { name: role })
  if (content === undefined) return cannotPlace("The app's roles")
  const entity = input.parts.entities[0]?.display ?? 'Invoices'
  return {
    kind: 'write',
    content,
    changed: [{ kind: 'access', name: role }],
    summary: `Added the role ${role}. Give it to people from the console; set_access can now name it, as in ${callWords({ entity, can: 'see', who: 'roles', roles: [role] })}.`,
  }
}

/** One setting of the app: its main colour, or a new role. */
export const planAppSetting = (input: PlanInput, args: ChangeArguments): EditPlan => {
  if (args.setting === 'colour') return planColour(input, args.value)
  if (args.setting === 'add-role') return planAddRole(input, args.value)
  return settingRefused('app', args.setting, { thing: 'app', setting: 'colour', value: '#1f6f50' })
}

// ---------------------------------------------------------------------------
// Which part
// ---------------------------------------------------------------------------

/**
 * The refusal of a name the app has nowhere: the nearest names it has, else
 * every detail by its kind of thing, since the name may be one in other words.
 */
const unknownThing = (input: PlanInput, thing: string): EditPlan => {
  const named = [
    ...input.parts.entities.flatMap((entity) => entity.fields.map((field) => field.display)),
    ...input.parts.pages.map((page) => page.display),
    ...input.parts.automations.map((automation) => humanize(automation.name)),
  ]
  const near = nearestBusinessNames(thing, named)
  const opening = `This app has no detail, page or automation called "${thing}". ${NOTHING}`
  if (near.length > 0)
    return refuse('unknown-name', `${opening} Did you mean ${near[0] ?? ''}?`, near)
  const details = appDetailsOf(input.parts.entities)
  return refuse(
    'unknown-name',
    `${opening} ${details.words} Call again with the one meant, and "in".`,
    details.latestFirst
  )
}

/** The kinds a detail kept unique fits: what tells one record from another. */
const UNIQUE_KINDS: ReadonlySet<string> = new Set(['email', 'phone', 'url', 'text'])

/** The choice details of `entity`, a status or a choice of one or several. */
const choiceDetailsOf = (entity: EntityPart): readonly FieldPart[] =>
  entity.fields.filter((field) => {
    const kind = kindOfType(field.type)
    return isChoiceKind(kind) || kind === 'choices'
  })

/** The detail a setting's example is shown on: `choice` for a default or choices, a telling detail for unique. */
const exampleFieldOf = (
  entity: EntityPart,
  setting: ChangeArguments['setting'],
  choice: FieldPart | undefined
): FieldPart | undefined => {
  if (setting === 'default' || setting === 'choices') return choice ?? entity.fields[0]
  if (setting === 'unique')
    return (
      entity.fields.find((each) => UNIQUE_KINDS.has(kindOfType(each.type) ?? '')) ??
      entity.fields[0]
    )
  return entity.fields[0]
}

/** The value a setting's example carries: the options for choices, an offered option for a default. */
const exampleValueOf = (
  args: ChangeArguments,
  options: readonly string[],
  offered: boolean
): unknown => {
  if (args.setting === 'choices') return Array.isArray(args.value) ? args.value : options
  if (args.setting === 'default' && !offered && options.length > 0) return options[0]
  return args.value ?? true
}

/**
 * The call a detail setting asked of a kind of thing is shown with, built for
 * that setting so a model copying it lands right: a default or choices on a
 * choice detail (the one offering the value sent, else the first), unique on a
 * detail that tells records apart, anything else on the first detail.
 */
const detailExampleOf = (entity: EntityPart, args: ChangeArguments): Node => {
  const said = typeof args.value === 'string' ? args.value.trim().toLowerCase() : undefined
  const choices = choiceDetailsOf(entity)
  const offering = choices.find((field) =>
    optionValuesOf(field).some((option) => option.toLowerCase() === said)
  )
  const field = exampleFieldOf(entity, args.setting, offering ?? choices[0])
  const options = field === undefined ? [] : optionValuesOf(field)
  const value = exampleValueOf(args, options, offering !== undefined)
  return { thing: field?.display ?? 'Name', in: entity.display, setting: args.setting, value }
}

/** A setting asked of a kind of thing itself: its details and its page take settings. */
const entityRefused = (input: PlanInput, entity: EntityPart, args: ChangeArguments): EditPlan => {
  if (partOfSetting(args.setting) === 'detail')
    return planWithChoices(
      refuse(
        'invalid-arguments',
        `${entity.display} is a kind of thing: "${args.setting}" is set on one of its details, as in ${callWords(detailExampleOf(entity, args))}. ${NOTHING}`
      ),
      detailChoicesOf(entity, args.setting, args.value)
    )
  const page = input.parts.pages.find((each) => each.shows.has(entity.name) && opensAsIs(each.path))
  const field = entity.fields[0]?.display ?? 'Name'
  return refuse(
    'invalid-arguments',
    `${entity.display} is a kind of thing: change one of its details, as in ${callWords({ thing: field, in: entity.display, setting: 'required', value: true })}${page === undefined ? '' : `, or its page, as in ${callWords({ thing: page.path, setting: args.setting === 'details' ? 'details' : 'title', value: args.value ?? entity.display })}`}. ${NOTHING}`
  )
}

/**
 * The page or automation a name means, the setting choosing between two that
 * share it; a detail's setting on a name a kind of thing also has is the kind's.
 */
const planNamedPart = (input: PlanInput, args: ChangeArguments): EditPlan => {
  const entity = resolveEntity(input.parts, args.thing)
  if ('entity' in entity && partOfSetting(args.setting) === 'detail')
    return entityRefused(input, entity.entity, args)
  const page = resolvePage(input.parts, args.thing)
  const automation = resolveAutomation(input.parts, args.thing)
  if (page !== undefined && (partOfSetting(args.setting) === 'page' || automation === undefined))
    return planPageSetting(input, page, args)
  if (automation !== undefined) return planAutomationSetting(input, automation, args)
  return 'entity' in entity
    ? entityRefused(input, entity.entity, args)
    : (severalKinds(input.parts, args.thing) ?? unknownThing(input, args.thing))
}

/** `plan`, its change offered to be seen on the page at `showMe` when it names none itself. */
const seenOn = (showMe: string | undefined, plan: EditPlan): EditPlan => {
  if (showMe === undefined) return plan
  if (plan.kind === 'count')
    return { ...plan, then: (counts: readonly CountRead[]) => seenOn(showMe, plan.then(counts)) }
  return plan.kind === 'write' ? { ...plan, showMe: plan.showMe ?? showMe } : plan
}

/** `change`: one setting of a detail, a page, an automation or the app. */
export const planChange = (input: PlanInput, args: ChangeArguments): EditPlan => {
  const part = partOfSetting(args.setting)
  if (args.in === undefined && args.thing.trim().toLowerCase() === 'app')
    return planAppSetting(input, args)
  if (part === 'app')
    return refuse(
      'invalid-arguments',
      `"${args.setting}" is the app's: ${callWords({ thing: 'app', setting: args.setting, value: args.value ?? '' })}. ${NOTHING}`
    )
  const detail =
    args.in !== undefined || part === 'detail' ? findDetail(input, args.thing, args.in) : undefined
  if (detail === undefined) return planNamedPart(input, args)
  if (isPlan(detail)) return detail
  const { entity, field } = detail
  return seenOn(
    showMeFor(input.parts, entity.name, field.name),
    planDetailSetting(input, entity, field, args)
  )
}
