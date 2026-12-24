/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `add_automation`: the app does one thing by itself, on one kind of thing, in
 * closed words: when a record is added, when it changes, or on a schedule, it
 * sends an email or sets a detail of the same record.
 *
 * The engine writes what a model would otherwise have to word: the trigger, the
 * template path of every detail quoted as `{Detail}`, the cron schedule read
 * from the person's own phrase (the grammar a cron trigger reads), and, on a
 * schedule, the list of the records `if` selects with one step per record. A
 * schedule without `if` is refused with a call that has one: an email to every
 * record every morning is never a guess. Every name is resolved against the
 * kind of thing and refused with the nearest ones when it names nothing. The
 * automation is stored under its name in lowercase with dashes; the same call
 * twice changes nothing, another automation under that name is refused. Pure.
 */

import { canonicalJson } from '@/domain/kernel/format/canonical-json'
import { storedNameOf } from '@/domain/kernel/matching/business-name-match'
import { isBareMailbox } from '@/domain/kernel/sanitize/email-validation'
import { translateSchedulePhrase } from './automations/trigger/schedule-phrase-service'
import {
  isChoiceKind,
  kindOfType,
  optionValuesOf,
  resolveEntity,
  resolveField,
  singularDisplayOf,
  type EntityPart,
  type FieldPart,
} from './edit-operation-app-parts-service'
import {
  conditionWords,
  isConditionWord,
  resolveConditions,
  unknownDetail,
  type ResolvedCondition,
} from './edit-operation-condition-service'
import {
  alreadySo,
  cannotPlace,
  listWords,
  refuse,
  unknownEntity,
  type EditPlan,
  type PlanInput,
} from './edit-operation-plan-service'
import { appendRootItems } from './edit-operation-yaml-service'
import type { AddAutomationArguments, ConditionTest } from '@/domain/models/api/config'

type Step = Readonly<Record<string, unknown>>

const isPlan = (value: unknown): value is EditPlan =>
  typeof value === 'object' && value !== null && 'kind' in value && 'result' in value

const NOTHING = 'Nothing was changed.'

/** How each test reads in an automation's conditions. */
const OPERATORS: Readonly<Record<ConditionTest, string>> = {
  'equal-to': 'equals',
  'not-equal-to': 'notEquals',
  before: 'lessThan',
  after: 'greaterThan',
  empty: 'isEmpty',
  filled: 'isNotEmpty',
}

/** A value as a template reads it: "today" is today's date. */
const templated = (value: string | number): string | number =>
  value === 'today' ? '{{today}}' : value

/** One condition on `field` (a template path or a stored name), as the engine reads it. */
const conditionOf = (condition: ResolvedCondition, field: string): Step => ({
  field,
  operator: OPERATORS[condition.is],
  ...(condition.value === undefined ? {} : { value: templated(condition.value) }),
})

/** Whether an automation acts on the records `if` selects, one by one: on a schedule or by hand. */
const actsOnList = (args: AddAutomationArguments): boolean =>
  args.when === 'schedule' || args.when === 'by-hand'

/** Where a step reads the record it acts on: the trigger's, or the current one of a loop. */
export type Scope = 'trigger.data.record' | 'loop.item'

/** "an order", "a task". */
const oneOf = (entity: EntityPart): string => {
  const word = singularDisplayOf(entity).toLowerCase()
  return `${/^[aeiou]/.test(word) ? 'an' : 'a'} ${word}`
}

/** `text` with every `{Detail}` written as that detail's template, or the refusal of the first unknown. */
export const fillDetails = (entity: EntityPart, text: string, scope: Scope): string | EditPlan => {
  const quoted = [...text.matchAll(/\{([^{}]+)\}/g)].map((match) => match[1] ?? '')
  const unknown = quoted.find((said) => resolveField(entity, said) === undefined)
  if (unknown !== undefined) return unknownDetail(entity, unknown, ' to quote')
  return text.replace(
    /\{([^{}]+)\}/g,
    (_, said: string) => `{{${scope}.${resolveField(entity, said)?.name ?? said}}}`
  )
}

/** One bare mailbox, with nothing in it filled in when the automation runs. */
const isOneAddress = (address: string): boolean =>
  !address.includes('{') && !address.includes('}') && isBareMailbox(address)

/** The email details of `entity`, by their names. */
const emailDetailsOf = (entity: EntityPart): readonly FieldPart[] =>
  entity.fields.filter((known) => kindOfType(known.type) === 'email')

/** The refusal of a `to` that holds an `@` but is not one bare mailbox. */
const notOneAddress = (entity: EntityPart): EditPlan => {
  const emails = emailDetailsOf(entity)
  const detail =
    emails.length > 0
      ? `, or an email detail of ${entity.display}: ${listWords(emails.map((known) => known.display))}`
      : ''
  return refuse(
    'invalid-arguments',
    `An email goes to one address, as in "accounts@studio.example"${detail}. An address built from the record is not one. ${NOTHING}`,
    emails.map((known) => known.display)
  )
}

/** Who an email goes to: one address as said, or an email detail of the record. */
const recipientOf = (
  entity: EntityPart,
  to: string,
  scope: Scope
): { readonly to: string; readonly words: string } | EditPlan => {
  if (to.includes('@') || to.includes('{') || to.includes('}')) {
    const address = to.trim()
    return isOneAddress(address) ? { to: address, words: address } : notOneAddress(entity)
  }
  const field = resolveField(entity, to)
  if (field === undefined) return unknownDetail(entity, to, ' to email')
  if (kindOfType(field.type) === 'email')
    return { to: `{{${scope}.${field.name}}}`, words: `the ${field.display.toLowerCase()}` }
  const emails = emailDetailsOf(entity)
  return refuse(
    'invalid-arguments',
    `${field.display} is not an email detail of ${entity.display}. ${emails.length > 0 ? `Send to ${listWords(emails.map((known) => known.display))}` : 'Add an email detail first, or give an address'}. ${NOTHING}`,
    emails.map((known) => known.display)
  )
}

/** What a step does, with its words: "it emails the client email". */
interface Act {
  readonly step: Step
  readonly words: string
  /** The detail a `set` writes, so a change it makes does not start it again. */
  readonly sets?: FieldPart
  /** A step run before the action: the wait. */
  readonly before?: Step
}

const emailAct = (
  entity: EntityPart,
  args: AddAutomationArguments,
  scope: Scope
): Act | EditPlan => {
  const missing = (['to', 'subject', 'message'] as const).filter((key) => args[key] === undefined)
  if (missing.length > 0)
    return refuse(
      'invalid-arguments',
      `An email needs ${listWords(missing.map((key) => `"${key}"`))}, as in {"do": "email", "to": "Client email", "subject": "Invoice {Number}", "message": "A word about your invoice."}. ${NOTHING}`
    )
  const recipient = recipientOf(entity, args.to ?? '', scope)
  if (isPlan(recipient)) return recipient
  const subject = fillDetails(entity, args.subject ?? '', scope)
  if (isPlan(subject)) return subject
  const body = fillDetails(entity, args.message ?? '', scope)
  if (isPlan(body)) return body
  return {
    step: {
      name: 'send_email',
      type: 'email',
      operator: 'send',
      props: { to: recipient.to, subject, body },
    },
    words: `it emails ${recipient.words}`,
  }
}

const setAct = (entity: EntityPart, args: AddAutomationArguments, scope: Scope): Act | EditPlan => {
  if (args.set === undefined)
    return refuse(
      'invalid-arguments',
      `Say which detail to set and to what, as in {"do": "set", "set": {"detail": "Done on", "value": "today"}}. ${NOTHING}`
    )
  const field = resolveField(entity, args.set.detail)
  if (field === undefined) return unknownDetail(entity, args.set.detail, ' to set')
  const conditions = resolveConditions(entity, [
    { detail: field.display, is: 'equal-to', value: args.set.value },
  ])
  const value = isPlan(conditions) ? args.set.value : (conditions[0]?.value ?? args.set.value)
  return {
    step: {
      name: 'set_detail',
      type: 'record',
      operator: 'update',
      props: {
        table: entity.name,
        id: `{{${scope}.id}}`,
        data: { [field.name]: templated(value) },
      },
    },
    words: `it sets ${field.display} to ${String(value)}`,
    sets: field,
  }
}

const actOf = (entity: EntityPart, args: AddAutomationArguments, scope: Scope): Act | EditPlan =>
  args.do === 'email' ? emailAct(entity, args, scope) : setAct(entity, args, scope)

/** The call that says which records a schedule acts on, built from the kind of thing's own details. */
const whichRecordsCall = (entity: EntityPart): string => {
  const choice = entity.fields.find((field) => isChoiceKind(kindOfType(field.type)))
  const options = choice === undefined ? [] : optionValuesOf(choice)
  const condition =
    choice !== undefined && typeof options[0] === 'string'
      ? { detail: choice.display, is: 'equal-to', value: options[0] }
      : { detail: entity.fields[0]?.display ?? 'Name', is: 'filled' }
  return JSON.stringify({ if: [condition] })
}

/** The units a wait is said in, and the one letter a delay is written with. */
const WAIT_UNITS: ReadonlyArray<readonly [RegExp, string, string]> = [
  [/^min(?:ute)?s?$/, 'm', 'minute'],
  [/^h(?:our)?s?$/, 'h', 'hour'],
  [/^d(?:ay)?s?$/, 'd', 'day'],
  [/^w(?:eek)?s?$/, 'w', 'week'],
]

/** A wait as a delay step writes it and as the person reads it, or why it cannot be one. */
const waitOf = (said: string): { readonly duration: string; readonly words: string } | EditPlan => {
  const match = /^(\d{1,3})\s*([a-z]+)$/.exec(said.trim().toLowerCase())
  const unit = WAIT_UNITS.find(([pattern]) => pattern.test(match?.[2] ?? ''))
  const count = Number(match?.[1] ?? Number.NaN)
  if (match === null || unit === undefined || count < 1)
    return refuse(
      'invalid-arguments',
      `"${said}" is not a wait: give a number and minutes, hours, days or weeks, as in {"wait": "2 days"}. ${NOTHING}`
    )
  const [, letter, word] = unit
  // A delay counts days at most; a week is seven of them.
  const duration = letter === 'w' ? `${count * 7}d` : `${count}${letter}`
  return { duration, words: `${count} ${word}${count === 1 ? '' : 's'}` }
}

/** The cron phrase of a schedule, or why the call cannot run on one. */
const scheduleProblem = (
  entity: EntityPart,
  args: AddAutomationArguments
): EditPlan | undefined => {
  if (args.when === 'by-hand')
    return args.if !== undefined
      ? undefined
      : refuse(
          'invalid-arguments',
          `By hand, say which ${entity.display.toLowerCase()} it acts on with "if", as in ${whichRecordsCall(entity)}: it never acts on every one. ${NOTHING}`
        )
  if (args.when !== 'schedule')
    return args.schedule === undefined
      ? undefined
      : refuse('invalid-arguments', `"schedule" is read only with "when": "schedule". ${NOTHING}`)
  if (args.schedule === undefined)
    return refuse(
      'invalid-arguments',
      `On a schedule, give its words, as in {"when": "schedule", "schedule": "every weekday at 9:00"}. ${NOTHING}`
    )
  const translated = translateSchedulePhrase(args.schedule)
  if (!translated.ok) return refuse('invalid-arguments', `${translated.reason} ${NOTHING}`)
  if (args.if !== undefined) return undefined
  return refuse(
    'invalid-arguments',
    `On a schedule, say which ${entity.display.toLowerCase()} it acts on with "if", as in ${whichRecordsCall(entity)}: it never acts on every one. ${NOTHING}`
  )
}

/** The trigger and steps of an automation started by a record being added or changed. */
const recordAutomation = (
  entity: EntityPart,
  args: AddAutomationArguments,
  conditions: readonly ResolvedCondition[],
  act: Act
): Step => {
  const tested = [...new Set(conditions.map((condition) => condition.field.name))]
  const watched =
    tested.length > 0
      ? tested
      : act.sets === undefined
        ? []
        : entity.fields.filter((field) => field !== act.sets).map((field) => field.name)
  const condition =
    conditions.length === 0
      ? {}
      : {
          condition: {
            conditions: conditions.map((each) =>
              conditionOf(each, `{{trigger.data.record.${each.field.name}}}`)
            ),
          },
        }
  return {
    trigger: {
      type: 'record',
      table: entity.name,
      events: [args.when === 'added' ? 'create' : 'update'],
      ...(args.when === 'changed' && watched.length > 0 ? { watchFields: watched } : {}),
      ...condition,
    },
    actions: [...(act.before === undefined ? [] : [act.before]), act.step],
  }
}

/** The trigger and steps of an automation that runs on a schedule, once per record selected. */
const listAutomation = (
  entity: EntityPart,
  trigger: Step,
  conditions: readonly ResolvedCondition[],
  act: Act
): Step => ({
  trigger,
  actions: [
    {
      name: 'records',
      type: 'record',
      operator: 'list',
      props: {
        table: entity.name,
        filter: { conditions: conditions.map((each) => conditionOf(each, each.field.name)) },
      },
    },
    {
      name: 'each_record',
      type: 'loop',
      operator: 'each',
      props: {
        items: '{{records.records}}',
        actions: [...(act.before === undefined ? [] : [act.before]), act.step],
      },
    },
  ],
})

/** When it runs, in plain words: "each time an order is added". */
const whenWords = (
  entity: EntityPart,
  args: AddAutomationArguments,
  conditions: readonly ResolvedCondition[]
): string => {
  const which = conditions.length === 0 ? '' : conditionWords(conditions)
  if (args.when === 'by-hand')
    return `run by hand from the console or the desktop app, for each ${singularDisplayOf(entity).toLowerCase()} whose ${which}`
  if (args.when === 'schedule')
    return `${args.schedule ?? ''}, for each ${singularDisplayOf(entity).toLowerCase()} whose ${which}`
  if (args.when === 'added')
    return `each time ${oneOf(entity)} is added${which === '' ? '' : ` with ${which}`}`
  return `each time ${oneOf(entity)} changes${which === '' ? '' : ` so that ${which}`}`
}

/** The conditions an automation can read: a value of the detail, or "today". */
const readableConditions = (
  conditions: readonly ResolvedCondition[]
): readonly ResolvedCondition[] | EditPlan => {
  const unread = conditions.find(
    (condition) => isConditionWord(condition.value) && condition.value !== 'today'
  )
  if (unread === undefined) return conditions
  return refuse(
    'invalid-arguments',
    `An automation reads "today" for a date, not "${String(unread.value)}": test ${unread.field.display} against a value, or use add_page or add_summary to show those records. ${NOTHING}`
  )
}

/** The steps the automation runs: its action, after its wait when it has one. */
const stepsOf = (act: Act, wait: { readonly duration: string } | undefined): Act =>
  wait === undefined
    ? act
    : {
        ...act,
        before: {
          name: 'wait',
          type: 'delay',
          operator: 'wait',
          props: { duration: wait.duration },
        },
      }

/** The trigger an automation acting on a list of records starts from. */
const listTrigger = (args: AddAutomationArguments, schedule: string): Step =>
  args.when === 'by-hand'
    ? { type: 'manual', label: args.name }
    : { type: 'cron', expression: schedule }

/** What the automation does, in one sentence: when, how long it waits, then what. */
const automationWords = (
  when: string,
  wait: { readonly words: string } | undefined,
  act: Act
): string => {
  const opening = `${when.charAt(0).toUpperCase()}${when.slice(1)}`
  return wait === undefined
    ? `${opening}, ${act.words}`
    : `${opening}, waits ${wait.words}, then ${act.words}`
}

/** The conditions of the call, as an automation reads them, or why it cannot. */
const conditionsOf = (
  entity: EntityPart,
  args: AddAutomationArguments
): readonly ResolvedCondition[] | EditPlan => {
  const resolved = resolveConditions(entity, args.if ?? [])
  return isPlan(resolved) ? resolved : readableConditions(resolved)
}

/** The automation the call describes, or why it cannot be one. */
const buildAutomation = (
  entity: EntityPart,
  stored: string,
  args: AddAutomationArguments
): { readonly automation: Step; readonly words: string } | EditPlan => {
  const scheduled = scheduleProblem(entity, args)
  if (scheduled !== undefined) return scheduled
  const conditions = conditionsOf(entity, args)
  if (isPlan(conditions)) return conditions
  const wait = args.wait === undefined ? undefined : waitOf(args.wait)
  if (wait !== undefined && isPlan(wait)) return wait
  const scope: Scope = actsOnList(args) ? 'loop.item' : 'trigger.data.record'
  const acted = actOf(entity, args, scope)
  if (isPlan(acted)) return acted
  const act = stepsOf(acted, wait)
  const shape = actsOnList(args)
    ? listAutomation(entity, listTrigger(args, args.schedule ?? ''), conditions, act)
    : recordAutomation(entity, args, conditions, act)
  return {
    automation: { name: stored, ...shape },
    words: automationWords(whenWords(entity, args, conditions), wait, act),
  }
}

/** `add_automation`: one thing the app does by itself on one kind of thing. */
export const planAddAutomation = (input: PlanInput, args: AddAutomationArguments): EditPlan => {
  const resolved = resolveEntity(input.parts, args.entity)
  if (!('entity' in resolved)) return unknownEntity(input.parts, args.entity, resolved.suggestions)
  const stored = storedNameOf(args.name)?.replaceAll('_', '-')
  if (stored === undefined)
    return refuse(
      'invalid-arguments',
      `"${args.name}" needs a letter first to be an automation's name.`
    )
  const built = buildAutomation(resolved.entity, stored, args)
  if (isPlan(built)) return built
  const existing = input.parts.automations.find((automation) => automation.name === stored)
  if (existing !== undefined)
    return canonicalJson(existing.raw) === canonicalJson(built.automation)
      ? alreadySo(`The automation ${args.name} is already there.`)
      : refuse(
          'already-exists',
          `This app already has an automation called "${args.name}" that does something else. ${NOTHING} Give the new one another name.`,
          [args.name]
        )
  const content = appendRootItems(input.text, 'automations', [built.automation])
  if (content === undefined) return cannotPlace('The automations of this app')
  return {
    kind: 'write',
    content,
    changed: [{ kind: 'automation', name: args.name }],
    summary: `Added the automation ${args.name}. ${built.words}.`,
  }
}
