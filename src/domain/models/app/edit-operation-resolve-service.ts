/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A call the app leaves one reading, rewritten as that reading before it is
 * decoded, with a sentence saying what it was taken to mean.
 *
 * A reading is made only when the app itself makes it the only one: its own
 * details and their options, the person's own glossary, the engine's own
 * closed words. Never by a close spelling, never when two candidates exist,
 * never for `remove` beyond the kind of thing a group names (whose removal
 * still asks first), and never so that more people see records than the
 * written-out call would let see them. Anything else is returned as sent, for
 * the closed decode and the planners to answer as they always did. Pure.
 */

import { isSameBusinessName } from '@/domain/kernel/matching/business-name-match'
import { WHO } from '@/domain/models/api/config'
import {
  isChoiceKind,
  kindOfType,
  optionValuesOf,
  resolveEntity,
  resolveField,
  resolvePage,
  type EntityPart,
  type FieldPart,
} from './edit-operation-app-parts-service'
import { pageKindSaid } from './edit-operation-argument-repair-service'
import { conditionsOfText, testAndValueOf } from './edit-operation-condition-text-service'
import { findGlossaryEntry } from './glossary/glossary-service'
import type { PlanInput } from './edit-operation-plan-service'

type Args = Readonly<Record<string, unknown>>

/** A call made once the one before it is done. */
export interface FollowingCall {
  readonly operation: string
  readonly args: Args
}

/** The call as it is read, and what was assumed to read it so, one sentence each. */
export interface ResolvedCall {
  readonly args: unknown
  readonly assumed: readonly string[]
  /** The operation the call can only mean, when it is not the one called. */
  readonly operation?: string | undefined
  /** The calls the request also means, each made once the one before it is done. */
  readonly then?: readonly FollowingCall[] | undefined
}

/** One reading step: the arguments, and the sentence when it changed them. */
type Reading = (
  input: PlanInput,
  operation: string,
  args: Args
) => { readonly args: Args; readonly assumed?: string | undefined }

const isRecord = (value: unknown): value is Args =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined

/** The kind of thing a call names in `entity`, when the app has it. */
const entityNamed = (input: PlanInput, args: Args): EntityPart | undefined => {
  const said = textOf(args['entity'])
  const found = said === undefined ? undefined : resolveEntity(input.parts, said)
  return found !== undefined && 'entity' in found ? found.entity : undefined
}

/** Whether the app itself has `said` as a kind of thing or a detail of one. */
const appNames = (input: PlanInput, said: string): boolean =>
  'entity' in resolveEntity(input.parts, said) ||
  input.parts.entities.some((entity) => resolveField(entity, said) !== undefined)

/** The kind of thing, or the detail of one, the glossary holds `said` for; never when the app has it. */
const glossaryTarget = (
  input: PlanInput,
  said: string
): { readonly entity: EntityPart; readonly field?: FieldPart | undefined } | undefined => {
  if (appNames(input, said)) return undefined
  const entry = findGlossaryEntry(input.parts.glossary, said)?.entry
  const entity = input.parts.entities.find((candidate) => candidate.name === entry?.table)
  if (entry === undefined || entity === undefined) return undefined
  if (entry.field === undefined) return { entity }
  const field = entity.fields.find((candidate) => candidate.name === entry.field)
  return field === undefined ? undefined : { entity, field }
}

/**
 * The name, as the app shows it, of the kind of thing or detail the glossary
 * holds `said` for; `undefined` when it holds none, or the app has `said` itself.
 */
export const glossaryMeaningOf = (input: PlanInput, said: string): string | undefined => {
  const target = glossaryTarget(input, said)
  return target?.field?.display ?? target?.entity.display
}

/** The operations whose names are read through the glossary: every one that changes, but `remove`. */
const THROUGH_GLOSSARY = new Set([
  'add_field',
  'set_access',
  'add_page',
  'add_automation',
  'add_summary',
  'change',
])

/** The keys that name a kind of thing, never a detail. */
const KIND_KEYS: ReadonlySet<string> = new Set(['entity', 'in'])

/** The kind of thing a detail read through the glossary is in, when the call named none. */
const scopeOf = (
  key: string,
  field: FieldPart | undefined,
  entity: EntityPart,
  args: Args
): Args =>
  key === 'thing' && field !== undefined && args['in'] === undefined ? { in: entity.display } : {}

/** One name of a call read through the glossary: the arguments with it replaced, and how it was read. */
const glossaryWordOf = (
  input: PlanInput,
  args: Args,
  key: string
): { readonly args: Args; readonly word: string } | undefined => {
  const said = textOf(args[key])
  const target = said === undefined ? undefined : glossaryTarget(input, said)
  if (said === undefined || target === undefined) return undefined
  const { entity, field } = target
  // A kind of thing is asked for in `entity` and `in`: a detail cannot stand there.
  if (field !== undefined && KIND_KEYS.has(key)) return undefined
  const named = field?.display ?? entity.display
  return {
    args: { ...args, [key]: named, ...scopeOf(key, field, entity, args) },
    word: `"${said}" as ${named}`,
  }
}

/** A word the glossary holds for one kind of thing or detail, read as that thing in `entity`, `in`, `thing` and `field`. */
const readGlossaryWords: Reading = (input, operation, args) => {
  if (!THROUGH_GLOSSARY.has(operation)) return { args }
  const read = ['entity', 'in', 'thing', 'field'].reduce<{
    readonly args: Args
    readonly words: readonly string[]
  }>(
    (state, key) => {
      const one = glossaryWordOf(input, state.args, key)
      return one === undefined ? state : { args: one.args, words: [...state.words, one.word] }
    },
    { args, words: [] }
  )
  return read.words.length === 0
    ? { args }
    : { args: read.args, assumed: `Read ${read.words.join(' and ')}, from your glossary.` }
}

/** The one choice detail of `entity` whose options hold `value`. */
const onlyChoiceOffering = (entity: EntityPart, value: string): FieldPart | undefined => {
  const offering = entity.fields.filter(
    (field) =>
      isChoiceKind(kindOfType(field.type)) &&
      optionValuesOf(field).some((option) => option.toLowerCase() === value.trim().toLowerCase())
  )
  return offering.length === 1 ? offering[0] : undefined
}

/** `said` when it names a kind of thing and no detail of any. */
const namedKindOnly = (input: PlanInput, said: string | undefined): string | undefined =>
  said !== undefined &&
  'entity' in resolveEntity(input.parts, said) &&
  input.parts.entities.every((entity) => resolveField(entity, said) === undefined)
    ? said
    : undefined

/** Whether a call asks a default with no `in`: the only `change` a kind of thing may be named in. */
const asksDefaultAlone = (operation: string, args: Args): boolean =>
  operation === 'change' && args['setting'] === 'default' && args['in'] === undefined

/**
 * A default asked of a kind of thing, or of its new records (`"new projects"`),
 * set on its one choice detail offering the value. A detail of that name is
 * the detail itself, and stays as sent.
 */
const readNewRecordsDefault: Reading = (input, operation, args) => {
  const thing = textOf(args['thing'])
  const value = textOf(args['value'])
  const kind = thing?.trim().match(/^new\s+(.+)$/i)?.[1] ?? namedKindOnly(input, thing)
  if (!asksDefaultAlone(operation, args) || value === undefined || kind === undefined)
    return { args }
  const found = resolveEntity(input.parts, kind)
  const field = 'entity' in found ? onlyChoiceOffering(found.entity, value) : undefined
  if (field === undefined || !('entity' in found)) return { args }
  return {
    args: { ...args, thing: field.display, in: found.entity.display },
    assumed: `Read "${thing}" as the default of ${field.display} in ${found.entity.display}.`,
  }
}

/** `add_page` with no kind of page: a kind sent as `page` (in English or in French) is the kind, and none at all is a list. */
const readPageKind: Reading = (input, operation, args) => {
  if (operation !== 'add_page' || args['pattern'] !== undefined) return { args }
  const page = textOf(args['page'])
  const pattern = page === undefined ? undefined : pageKindSaid(page)
  if (page !== undefined && pattern !== undefined && resolvePage(input.parts, page) === undefined) {
    const { page: _sent, ...rest } = args
    return {
      args: { ...rest, pattern },
      assumed: `Read "${page}" as the kind of page, a new ${pattern}.`,
    }
  }
  return {
    args: { ...args, pattern: 'list' },
    assumed: 'No kind of page was given, so it is a list.',
  }
}

/** The one person detail of `entity`. */
const onlyPersonDetail = (entity: EntityPart): FieldPart | undefined => {
  const people = entity.fields.filter((field) => kindOfType(field.type) === 'person')
  return people.length === 1 ? people[0] : undefined
}

/**
 * A group of one key read as a condition: a detail and its value, a value
 * opening with a test ("before today") read as that test and the rest, or "me"
 * kept to the one person detail.
 */
const conditionOfGroup = (entity: EntityPart, group: Args): Args | undefined => {
  const entries = Object.entries(group)
  const [only] = entries
  if (entries.length !== 1 || only === undefined) return undefined
  const [key, value] = only
  if (typeof value !== 'string' && typeof value !== 'number') return undefined
  const field = resolveField(entity, key)
  if (field !== undefined)
    return {
      detail: field.display,
      ...(testAndValueOf(field, String(value)) ?? { is: 'equal-to', value: String(value) }),
    }
  const person = onlyPersonDetail(entity)
  return person !== undefined && typeof value === 'string' && value.trim().toLowerCase() === 'me'
    ? { detail: person.display, is: 'equal-to', value: 'me' }
    : undefined
}

/** Each test of a condition as a person reads it. */
const TEST_WORDS: Readonly<Record<string, string>> = {
  'equal-to': 'is',
  'not-equal-to': 'is not',
  before: 'is before',
  after: 'is after',
  empty: 'is empty',
  filled: 'is filled',
}

/** "Due on is before today": one condition as it is written. */
const conditionSentence = (condition: Args): string => {
  const test = typeof condition['is'] === 'string' ? condition['is'] : ''
  return [condition['detail'], TEST_WORDS[test] ?? test, condition['value']]
    .filter((word): word is string => typeof word === 'string' && word !== '')
    .join(' ')
}

/** The conditions an `if` is read as, said as they are written. */
const conditionsRead = (args: Args, conditions: readonly Args[]) => ({
  args: { ...args, if: conditions },
  assumed: `Read the condition as ${conditions.map(conditionSentence).join(' and ')}.`,
})

/**
 * An `if` sent as one condition, as a detail and its value (`{"Owner": "me"}`),
 * or as text whose every part names a detail, a test and a value
 * (`Status != Done and Due on < today`), read as the list of those.
 */
const readOneCondition: Reading = (input, _operation, args) => {
  const sent = args['if']
  const entity = entityNamed(input, args)
  if (entity === undefined) return { args }
  if (typeof sent === 'string') {
    const read = conditionsOfText(entity, sent)
    return read === undefined
      ? { args }
      : conditionsRead(
          args,
          read.map((condition): Args => ({ ...condition }))
        )
  }
  if (!isRecord(sent)) return { args }
  const condition = 'detail' in sent ? sent : conditionOfGroup(entity, sent)
  return condition === undefined ? { args } : conditionsRead(args, [condition])
}

/** Whether `who` names a role the app has, or one sign-in would bring. */
const namesRole = (input: PlanInput, who: string): boolean =>
  [...input.roles, 'admin', 'member', 'viewer'].some(
    (role) => isSameBusinessName(who, role) || isSameBusinessName(who, `${role}s`)
  )

/** Whether the conditions keep each person to the records a person detail holds them on. */
const keepsOwnRecords = (entity: EntityPart, conditions: unknown): boolean =>
  Array.isArray(conditions) &&
  conditions.some((condition) => {
    if (!isRecord(condition) || condition['is'] !== 'equal-to') return false
    const detail = textOf(condition['detail'])
    const field = detail === undefined ? undefined : resolveField(entity, detail)
    const value = textOf(condition['value'])
    return (
      field !== undefined &&
      kindOfType(field.type) === 'person' &&
      value?.trim().toLowerCase() === 'me'
    )
  })

/**
 * A `who` outside its words, sent with a condition keeping each person to
 * their own records, read as signed-in people kept to their own. Without that
 * condition it is left as sent: a guessed `who` alone could open records.
 */
const readOwnRecordsWho: Reading = (input, operation, args) => {
  const who = textOf(args['who'])
  const entity = entityNamed(input, args)
  if (operation !== 'set_access' || who === undefined || entity === undefined) return { args }
  if ((WHO as readonly string[]).includes(who) || namesRole(input, who)) return { args }
  if (!keepsOwnRecords(entity, args['if'])) return { args }
  const { roles: _roles, ...rest } = args
  return {
    args: { ...rest, who: 'signed-in' },
    assumed: `Read "${who}" as signed-in people, each kept to their own ${entity.display.toLowerCase()}.`,
  }
}

/**
 * `remove` with `thing` sent as a group naming a kind of thing alone
 * (`{"entity": "Clients"}`) is that kind, when the app has it: its removal
 * still asks the person first. A name that is no kind of thing is left as
 * sent, for the refusal to offer what it is.
 */
const readKindGroup: Reading = (input, operation, args) => {
  const { thing } = args
  if (operation !== 'remove' || !isRecord(thing) || Object.keys(thing).length !== 1) return { args }
  const entity = entityNamed(input, thing)
  return entity === undefined
    ? { args }
    : { args: { ...args, thing: entity.display }, assumed: `Read it as ${entity.display}.` }
}

/** The readings, in the order each one relies on the one before. */
const READINGS: readonly Reading[] = [
  readKindGroup,
  readGlossaryWords,
  readNewRecordsDefault,
  readPageKind,
  readOneCondition,
  readOwnRecordsWho,
]

/** The settings an `add_field` may carry that `change` sets on a detail that exists. */
const DETAIL_SETTINGS = ['default', 'required', 'unique'] as const

/** The keys an `add_field` naming a detail that exists may carry, to be read as setting it. */
const SETTING_KEYS: ReadonlySet<string> = new Set([
  'entity',
  'name',
  'kind',
  'choices',
  ...DETAIL_SETTINGS,
])

/** Whether `sent` holds the same options as `field`, in any order. */
const sameOptions = (field: FieldPart, sent: unknown): boolean => {
  const options = optionValuesOf(field).map((option) => option.toLowerCase())
  return (
    Array.isArray(sent) &&
    sent.length === options.length &&
    sent.every((each) => typeof each === 'string' && options.includes(each.toLowerCase()))
  )
}

/** The `kind` and `choices` sent, if any, are the ones the detail has. */
const sameDetail = (field: FieldPart, args: Args): boolean =>
  (args['kind'] === undefined || args['kind'] === kindOfType(field.type)) &&
  (args['choices'] === undefined || sameOptions(field, args['choices']))

/** One `change` call setting `setting` of `field` in `entity`. */
const changeCall = (
  entity: EntityPart,
  field: string,
  setting: string,
  value: unknown
): FollowingCall => ({
  operation: 'change',
  args: { thing: field, in: entity.display, setting, value },
})

/**
 * `add_field` naming a detail the kind of thing has, with a `default`, a
 * `required` or a `unique`, and nothing that would change the detail itself
 * (its kind and options, if sent, are the ones it has): it can only mean
 * setting those, each as `change` sets it.
 */
const existingDetailSettings = (
  input: PlanInput,
  args: Args,
  said: string
): ResolvedCall | undefined => {
  if (!Object.keys(args).every((key) => SETTING_KEYS.has(key))) return undefined
  const entity = entityNamed(input, args)
  const field = entity === undefined ? undefined : resolveField(entity, said)
  if (entity === undefined || field === undefined || !sameDetail(field, args)) return undefined
  const [first, ...rest] = DETAIL_SETTINGS.filter((setting) => args[setting] !== undefined).map(
    (setting) => changeCall(entity, field.display, setting, args[setting])
  )
  if (first === undefined) return undefined
  return {
    ...first,
    assumed: [`${entity.display} already has ${field.display}: read as setting it.`],
    ...(rest.length > 0 ? { then: rest } : {}),
  }
}

/**
 * `add_field` naming a detail the kind of thing has, read as setting it; a new
 * detail asked `unique`, added, then made unique as `change` makes it.
 */
const addFieldSettings = (
  input: PlanInput,
  operation: string,
  args: Args
): ResolvedCall | undefined => {
  const said = textOf(args['name'])
  if (operation !== 'add_field' || said === undefined) return undefined
  if (DETAIL_SETTINGS.every((setting) => args[setting] === undefined)) return undefined
  const existing = existingDetailSettings(input, args, said)
  const entity = entityNamed(input, args)
  if (existing !== undefined || entity === undefined || resolveField(entity, said) !== undefined)
    return existing
  const { unique, ...added } = args
  if (unique !== true) return undefined
  return { args: added, assumed: [], then: [changeCall(entity, said, 'unique', true)] }
}

/**
 * `sent` read the one way the app leaves it, with what was assumed; `sent`
 * itself, with nothing assumed, when it is not one object or nothing applies.
 * A call that can only mean another operation names it in `operation`.
 */
export const resolveCall = (input: PlanInput, operation: string, sent: unknown): ResolvedCall => {
  if (!isRecord(sent)) return { args: sent, assumed: [] }
  const settings = addFieldSettings(input, operation, sent)
  if (settings?.operation !== undefined) return settings
  const read = READINGS.reduce<{ readonly args: Args; readonly assumed: readonly string[] }>(
    (state, reading) => {
      const one = reading(input, operation, state.args)
      return {
        args: one.args,
        assumed: one.assumed === undefined ? state.assumed : [...state.assumed, one.assumed],
      }
    },
    { args: isRecord(settings?.args) ? settings.args : sent, assumed: [] }
  )
  return settings?.then === undefined ? read : { ...read, then: settings.then }
}
