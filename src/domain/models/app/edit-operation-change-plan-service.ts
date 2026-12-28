/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `change`: set one setting of one part the app has, and of a detail first.
 *
 * The part is resolved by name; a setting that part does not take is refused
 * naming the ones it does, with a call that fits. A change no record could
 * survive is refused counted (a unique detail two records share, a required
 * one some lack, a dropped choice some hold), and one that would cost records a
 * value (a kind their values do not fit) is counted and asked first. The
 * settings of a page, an automation and the app are in the sibling
 * `edit-operation-change-part-plan-service.ts`.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { isBareMailbox } from '@/domain/kernel/sanitize/email-validation'
import { FIELD_KINDS, type ChangeArguments, type ChangeSetting } from '@/domain/models/api/config'
import {
  isChoiceKind,
  kindOfType,
  optionValuesOf,
  resolveEntity,
  resolveField,
  singularDisplayOf,
  typeOfKind,
  type EntityPart,
  type FieldPart,
} from './edit-operation-app-parts-service'
import { NOTHING_WRITTEN } from './edit-operation-consent-words-service'
import {
  alreadySo,
  cannotPlace,
  fitSummary,
  listWords,
  refuse,
  type CountRead,
  type CountTarget,
  type EditPlan,
  type PlanInput,
} from './edit-operation-plan-service'
import { replaceField, setFieldValue, setTableValue } from './edit-operation-yaml-service'

/** The settings each kind of part takes, in the order a refusal names them. */
export const SETTINGS_OF = {
  detail: ['required', 'unique', 'default', 'choices', 'kind'],
  page: ['title', 'details', 'sort', 'who'],
  automation: ['on', 'schedule', 'subject', 'message'],
  app: ['colour', 'add-role'],
} as const satisfies Readonly<Record<string, readonly ChangeSetting[]>>

export type PartKind = keyof typeof SETTINGS_OF

/** Which kind of part takes `setting`. */
export const partOfSetting = (setting: ChangeSetting): PartKind =>
  (Object.keys(SETTINGS_OF) as PartKind[]).find((kind) =>
    (SETTINGS_OF[kind] as readonly string[]).includes(setting)
  ) ?? 'detail'

/** A call shown in a summary, as a model copies it. */
export const callWords = (args: Readonly<Record<string, unknown>>): string =>
  `{${Object.entries(args)
    .map(([key, value]) => `"${key}": ${JSON.stringify(value)}`)
    .join(', ')}}`

const NOTHING = 'Nothing was changed.'

/** "A detail", "A page", … */
const PART_WORDS: Readonly<Record<PartKind, string>> = {
  detail: 'A detail',
  page: 'A page',
  automation: 'An automation',
  app: 'The app',
}

/** The refusal of a setting a part does not take: the ones it does, and a call that fits. */
export const settingRefused = (
  kind: PartKind,
  setting: ChangeSetting,
  example: Readonly<Record<string, unknown>>
): EditPlan =>
  refuse(
    'invalid-arguments',
    `${PART_WORDS[kind]} takes ${listWords([...SETTINGS_OF[kind]])}; "${setting}" is ${PART_WORDS[partOfSetting(setting)].toLowerCase()}'s. For example: ${callWords(example)}. ${NOTHING}`,
    [...SETTINGS_OF[kind]]
  )

/** "invoice" for one, "invoices" for any other number. */
const recordNoun = (count: number, entity: EntityPart): string =>
  (count === 1 ? singularDisplayOf(entity) : entity.display).toLowerCase()

/** "2 invoices", "1 invoice", "an unknown number of invoices". */
export const recordsWords = (count: CountRead, entity: EntityPart): string =>
  count === undefined
    ? `an unknown number of ${entity.display.toLowerCase()}`
    : `${count} ${recordNoun(count, entity)}`

/** The detail being changed: where it is, what it is called, and its stored form. */
interface Detail {
  readonly input: PlanInput
  readonly entity: EntityPart
  readonly field: FieldPart
}

const changedOf = ({ entity, field }: Detail) => [
  { kind: 'field' as const, name: field.display, entity: entity.display },
]

/** `entries` set on the detail, or the answer that it already is so. */
const setOnDetail = (
  detail: Detail,
  entries: Readonly<Record<string, unknown>>,
  summary: string
): EditPlan => {
  const { input, entity, field } = detail
  if (Object.entries(entries).every(([key, value]) => field.raw[key] === value))
    return alreadySo(`${summary.split(':')[0] ?? summary} already.`)
  const content = setFieldValue(input.text, entity.name, field.name, entries)
  if (content === undefined) return cannotPlace(`${field.display} of ${entity.display}`)
  return { kind: 'write', content, changed: changedOf(detail), summary }
}

/** Yes or no, as sent: a boolean, or the text "true" or "false"; nothing sent is yes. */
const yesNoOf = (value: ChangeArguments['value']): boolean | undefined => {
  if (value === undefined) return true
  if (typeof value === 'boolean') return value
  const said = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return said === 'true' ? true : said === 'false' ? false : undefined
}

const needsYesNo = (detail: Detail, setting: ChangeSetting): EditPlan =>
  refuse(
    'invalid-arguments',
    `"${setting}" takes true or false, as in ${callWords({ thing: detail.field.display, in: detail.entity.display, setting, value: true })}. ${NOTHING}`
  )

/** `required`: every record must have it; refused while some lack it. */
const planRequired = (detail: Detail, value: ChangeArguments['value']): EditPlan => {
  const { entity, field } = detail
  const required = yesNoOf(value)
  if (required === undefined) return needsYesNo(detail, 'required')
  if (!required)
    return setOnDetail(
      detail,
      { required: false },
      `${field.display} of ${entity.display} is now optional.`
    )
  return {
    kind: 'count',
    targets: [{ table: entity.name }, { table: entity.name, column: field.name }],
    then: ([total, filled]) => {
      const lacking = total === undefined || filled === undefined ? undefined : total - filled
      if (lacking !== 0)
        return refuse(
          'database-would-refuse',
          `${lacking === undefined ? 'Some' : String(lacking)} ${lacking === 1 ? singularDisplayOf(entity).toLowerCase() : entity.display.toLowerCase()} have no ${field.display}, so it cannot be required yet: fill it in on each first. ${NOTHING}`
        )
      return setOnDetail(
        detail,
        { required: true },
        `${field.display} of ${entity.display} is now required: a ${singularDisplayOf(entity).toLowerCase()} without one is refused.`
      )
    },
  }
}

/** `unique`: no two records share it; refused, counted, while some do. */
const planUnique = (detail: Detail, value: ChangeArguments['value']): EditPlan => {
  const { entity, field } = detail
  const unique = yesNoOf(value)
  if (unique === undefined) return needsYesNo(detail, 'unique')
  const one = singularDisplayOf(entity).toLowerCase()
  if (!unique)
    return setOnDetail(
      detail,
      { unique: false },
      `${field.display} of ${entity.display} may now be shared by several.`
    )
  return {
    kind: 'count',
    targets: [{ table: entity.name, column: field.name, duplicates: true }],
    then: ([sharing]) =>
      sharing === 0
        ? setOnDetail(
            detail,
            { unique: true },
            `${field.display} of ${entity.display} is now unique: a second ${one} with the same ${field.display.toLowerCase()} is refused.`
          )
        : refuse(
            'database-would-refuse',
            `${recordsWords(sharing, entity)} share their ${field.display.toLowerCase()} with another, so it cannot be unique yet: change those first. ${NOTHING}`
          ),
  }
}

/** An option of a choice detail, as the detail spells it. */
const optionAs = (field: FieldPart, said: string): string | undefined =>
  optionValuesOf(field).find((option) => option.toLowerCase() === said.trim().toLowerCase())

/** A default each kind with a shape of its own holds, with one it would take. */
const DEFAULT_SHAPES: Readonly<
  Partial<Record<string, { readonly holds: (value: unknown) => boolean; readonly as: unknown }>>
> = {
  email: {
    holds: (value) => typeof value === 'string' && isBareMailbox(value),
    as: 'team@example.com',
  },
  phone: {
    holds: (value) => typeof value === 'string' && /^\+?\d[\d\s().-]{4,}$/.test(value.trim()),
    as: '+33 1 23 45 67 89',
  },
  'web-address': {
    holds: (value) => typeof value === 'string' && /^https?:\/\/[^\s]+\.[^\s]+$/.test(value),
    as: 'https://example.com',
  },
  number: { holds: (value) => typeof value === 'number', as: 0 },
  money: { holds: (value) => typeof value === 'number', as: 0 },
  percent: { holds: (value) => typeof value === 'number', as: 0 },
  'yes-no': { holds: (value) => typeof value === 'boolean', as: false },
}

/** The refusal of a default `field`'s kind cannot hold, naming the kind; `undefined` when it can. */
const defaultKindProblem = (
  { entity, field }: Pick<Detail, 'entity' | 'field'>,
  value: unknown
): EditPlan | undefined => {
  const kind = kindOfType(field.type) ?? ''
  const shape = DEFAULT_SHAPES[kind]
  if (shape === undefined || shape.holds(value)) return undefined
  return refuse(
    'invalid-arguments',
    `${field.display} is ${kind === 'email' ? 'an' : 'a'} ${kind} detail: ${JSON.stringify(value)} is not a value it can hold, so it cannot start with it. A default it holds: ${callWords({ thing: field.display, in: entity.display, setting: 'default', value: shape.as })}. ${NOTHING}`
  )
}

/** `default`: what a new record starts with; a choice's default is one of its options. */
const planDefault = (detail: Detail, value: ChangeArguments['value']): EditPlan => {
  const { entity, field } = detail
  if (value === undefined || Array.isArray(value))
    return refuse(
      'invalid-arguments',
      `"default" takes one value, as in ${callWords({ thing: field.display, in: entity.display, setting: 'default', value: optionValuesOf(field)[0] ?? 'Draft' })}. ${NOTHING}`
    )
  const choice = isChoiceKind(kindOfType(field.type))
  const option = choice && typeof value === 'string' ? optionAs(field, value) : undefined
  if (choice && option === undefined)
    return refuse(
      'invalid-arguments',
      `"${String(value)}" is not a choice of ${field.display}: its choices are ${listWords(optionValuesOf(field))}. ${NOTHING}`,
      optionValuesOf(field)
    )
  const chosen = option ?? value
  const problem = defaultKindProblem(detail, chosen)
  if (problem !== undefined) return problem
  return setOnDetail(
    detail,
    { default: chosen },
    `Each new ${singularDisplayOf(entity).toLowerCase()} now starts with ${field.display} ${String(chosen)}; those recorded keep theirs.`
  )
}

/** The options a choice keeps: each one said, with the colour it had. */
const optionsOf = (field: FieldPart, said: readonly string[]): readonly unknown[] => {
  const raw = Array.isArray(field.raw['options']) ? (field.raw['options'] as unknown[]) : []
  return said.map((option) => {
    const kept = raw.find(
      (each) => isRecord(each) && String(each['value']).toLowerCase() === option.toLowerCase()
    )
    return isRecord(kept) ? { ...kept, value: option } : option
  })
}

/**
 * The refusal of `choices` on a detail that is not a choice. A detail cannot be
 * changed into a choice (see `planKind`), so the call handed over adds a choice
 * detail beside it with `add_field`, under another name, with the choices asked.
 */
const notAChoice = ({ entity, field }: Detail, value: ChangeArguments['value']): EditPlan => {
  const asked = Array.isArray(value)
    ? value.filter((each): each is string => typeof each === 'string' && each.trim() !== '')
    : []
  const choices = asked.length > 0 ? asked : ['To do', 'Done']
  const call = { entity: entity.display, name: `${field.display} choice`, kind: 'choice', choices }
  return refuse(
    'invalid-arguments',
    `${field.display} is not a choice, so it has no choices, and a detail cannot become one. Add a choice detail beside it with add_field, as in ${callWords(call)}, then remove ${field.display} if it is no longer needed. ${NOTHING}`
  )
}

/** The records holding a dropped choice, live and in the trash. */
interface Holders {
  readonly live: CountRead
  readonly trashed: CountRead
}

/** Whether a detail holds several choices at once. */
const holdsSeveral = (field: FieldPart): boolean => kindOfType(field.type) === 'choices'

/** The sum of `counts`, unknown when one of them is. */
const sumOf = (counts: readonly CountRead[]): CountRead =>
  counts.reduce<CountRead>(
    (sum, count) => (sum === undefined || count === undefined ? undefined : sum + count),
    0
  )

/**
 * What to count before dropping `dropped`: the live records then those in the
 * trash, for each choice; and, for a detail holding several, for all of them
 * together, since one record may hold two.
 */
const holdersTargets = (
  { entity, field }: Detail,
  dropped: readonly string[]
): readonly CountTarget[] => {
  const holding = (values: readonly string[]): CountTarget =>
    holdsSeveral(field)
      ? { table: entity.name, holdsAny: { column: field.name, values } }
      : { table: entity.name, where: values.map((value) => ({ column: field.name, value })) }
  const asked = dropped.map((option) => [option])
  return (holdsSeveral(field) ? [...asked, dropped] : asked).flatMap((values) => [
    holding(values),
    { ...holding(values), trashed: true },
  ])
}

/** The dropped choices some record holds, or may hold, and those records, each counted once. */
const holdersOf = (
  { field }: Detail,
  dropped: readonly string[],
  counts: readonly CountRead[]
): Holders & { readonly names: readonly string[] } => {
  const held = dropped
    .map((option, at) => ({ option, live: counts[2 * at], trashed: counts[2 * at + 1] }))
    .filter(({ live, trashed }) => live !== 0 || trashed !== 0)
  const names = held.map(({ option }) => option)
  if (counts.includes(undefined)) return { names, live: undefined, trashed: undefined }
  if (holdsSeveral(field)) {
    const [live, trashed] = counts.slice(2 * dropped.length)
    return { names, live, trashed }
  }
  return {
    names,
    live: sumOf(held.map(({ live }) => live)),
    trashed: sumOf(held.map(({ trashed }) => trashed)),
  }
}

/** Which records still hold a dropped choice, and what frees it: live ones, ones in the trash, or both. */
const holdersWords = (
  { entity, field }: Detail,
  names: readonly string[],
  live: number,
  trashed: number
): string => {
  const deleted = `${trashed} deleted ${recordNoun(trashed, entity)} in the trash`
  const which = names.length === 1 ? names[0] : 'these'
  const kept = `${names.join(' or ')}, so ${which} cannot leave the choices of ${field.display} yet`
  const manual = "the manual's Soft Delete and Restore page says how"
  const free = (whom: string): string =>
    holdsSeveral(field) ? `remove ${which} from ${whom}` : `give ${whom} another ${field.display}`
  if (live > 0 && trashed > 0)
    return `${recordsWords(live, entity)} and ${deleted} still hold ${kept}: first ${free('each of them')}. An admin can restore a deleted one to change it, or delete it for good; ${manual}.`
  const one = live + trashed === 1
  const them = one ? 'it' : 'them'
  const hold = one ? 'holds' : 'hold'
  return trashed === 0
    ? `${recordsWords(live, entity)} still ${hold} ${kept}: first ${free(them)}.`
    : `${deleted} still ${hold} ${kept}: an admin can restore ${them} and ${free(them)}, or delete ${them} for good; ${manual}.`
}

/** The refusal of dropping choices records hold, or may hold when they could not be counted. */
const choicesHeld = (
  detail: Detail,
  names: readonly string[],
  { live, trashed }: Holders
): EditPlan => {
  const { entity, field } = detail
  const things = entity.display.toLowerCase()
  if (live === undefined || trashed === undefined) {
    const [which, them] = names.length === 1 ? ['it', 'it'] : ['these', 'them']
    return refuse(
      'database-would-refuse',
      `An unknown number of ${things} may hold ${names.join(' or ')}, since they could not be counted, so ${which} cannot leave the choices of ${field.display} for now: check that the app's records can be read and that none holds ${them}, then ask again. ${NOTHING}`
    )
  }
  const said = holdersWords(detail, names, live, trashed)
  const whole = `${said} To rename a choice, add the new name beside the old one, move the ${things} to it, then drop the old one. ${NOTHING}`
  // How to rename is the first thing left out when long names leave no room.
  return refuse('database-would-refuse', fitSummary(whole) === whole ? whole : `${said} ${NOTHING}`)
}

/**
 * `choices`: a choice's options, in order. One whose exact spelling leaves the
 * list is dropped; while a record holds it, one in the trash included, the
 * change is refused, since the database holds every record to the list (SQLite
 * does not for several choices, and the same file must start on either).
 */
const planChoices = (detail: Detail, value: ChangeArguments['value']): EditPlan => {
  const { input, entity, field } = detail
  if (!isChoiceKind(kindOfType(field.type)) && !holdsSeveral(field))
    return notAChoice(detail, value)
  if (!Array.isArray(value))
    return refuse(
      'invalid-arguments',
      `"choices" takes the whole list, in order, as in ${callWords({ thing: field.display, in: entity.display, setting: 'choices', value: optionValuesOf(field) })}. ${NOTHING}`
    )
  const said = value as readonly string[]
  const dropped = optionValuesOf(field).filter((option) => !said.includes(option))
  const keptDefault =
    typeof field.raw['default'] === 'string' &&
    said.some((kept) => kept.toLowerCase() === String(field.raw['default']).toLowerCase())
  const { default: _dropped, ...rest } = field.raw
  const content = replaceField(input.text, entity.name, field.name, {
    ...(keptDefault ? field.raw : rest),
    options: optionsOf(field, said),
  })
  if (content === undefined) return cannotPlace(`${field.display} of ${entity.display}`)
  const summary = `${field.display} of ${entity.display} now offers ${listWords([...said])}.`
  const write = { kind: 'write' as const, content, changed: changedOf(detail), summary }
  if (dropped.length === 0) return write
  return {
    kind: 'count',
    targets: holdersTargets(detail, dropped),
    then: (counts) => {
      const { names, ...holders } = holdersOf(detail, dropped, counts)
      return names.length === 0 ? write : choicesHeld(detail, names, holders)
    },
  }
}

/** The kinds a detail can be changed into: never one that needs choices or a link. */
const NEEDS_MORE: ReadonlySet<string> = new Set(['choice', 'choices', 'status', 'link'])

/** `kind`: what a detail holds; records holding a value are counted and asked first. */
const planKind = (detail: Detail, value: ChangeArguments['value']): EditPlan => {
  const { input, entity, field } = detail
  const kind = FIELD_KINDS.find((each) => each === value)
  if (kind === undefined)
    return refuse(
      'invalid-arguments',
      `"kind" takes one kind of detail, such as ${listWords(['text', 'number', 'date', 'yes-no'])}. ${NOTHING}`,
      [...FIELD_KINDS]
    )
  if (kindOfType(field.type) === kind)
    return alreadySo(`${field.display} of ${entity.display} is already ${kind}.`)
  if (NEEDS_MORE.has(kind))
    return refuse(
      'invalid-arguments',
      `A ${kind} detail needs ${kind === 'link' ? 'what it links to' : 'its choices'}: add a new detail with add_field, then remove ${field.display}. ${NOTHING}`
    )
  const { id, name, label } = field.raw
  const stored = {
    id,
    name,
    label,
    type: typeOfKind(kind),
    ...(kind === 'money' ? { currency: field.raw['currency'] ?? 'EUR' } : {}),
  }
  const replaced = replaceField(input.text, entity.name, field.name, stored)
  if (replaced === undefined) return cannotPlace(`${field.display} of ${entity.display}`)
  const summary = `${field.display} of ${entity.display} is now ${kind}.`
  return {
    kind: 'count',
    targets: [{ table: entity.name, column: field.name }],
    then: ([held]) => {
      if (held === 0)
        return { kind: 'write', content: replaced, changed: changedOf(detail), summary }
      const content = setTableValue(replaced, entity.name, ['allowDestructive'], true)
      if (content === undefined) return cannotPlace(`${field.display} of ${entity.display}`)
      return {
        kind: 'write',
        content,
        changed: changedOf(detail),
        summary: `${summary} The values ${recordsWords(held, entity)} held were cleared.`,
        stakes: {
          losses: [{ what: `${field.display} of ${recordsWords(held, entity)}`, count: held }],
          summary: `Making ${field.display} ${kind} would clear the value ${recordsWords(held, entity)} hold. ${NOTHING_WRITTEN}`,
        },
      }
    },
  }
}

const DETAIL_PLANNERS: Readonly<
  Record<
    (typeof SETTINGS_OF)['detail'][number],
    (detail: Detail, value: ChangeArguments['value']) => EditPlan
  >
> = {
  required: planRequired,
  unique: planUnique,
  default: planDefault,
  choices: planChoices,
  kind: planKind,
}

/** One setting of a detail, once it is found. */
export const planDetailSetting = (
  input: PlanInput,
  entity: EntityPart,
  field: FieldPart,
  args: ChangeArguments
): EditPlan => {
  const planner = DETAIL_PLANNERS[args.setting as keyof typeof DETAIL_PLANNERS]
  if (planner === undefined)
    return settingRefused('detail', args.setting, {
      thing: field.display,
      in: entity.display,
      setting: 'required',
      value: true,
    })
  return planner({ input, entity, field }, args.value)
}

/** The detail named with `in`, or the one kind of thing that has a detail so named. */
/** The refusal of an "in" naming no kind of thing: the nearest, else the ones the app has. */
const unknownKindIn = (input: PlanInput, within: string, near: readonly string[]): EditPlan => {
  const known = input.parts.entities.map((entity) => entity.display)
  const hint =
    near.length > 0
      ? ` Did you mean ${near[0] ?? ''}?`
      : known.length > 0
        ? ` It has ${listWords(known.slice(0, 5))}: call again with one in "in".`
        : ''
  return refuse(
    'unknown-name',
    `This app has no kind of thing "${within}".${hint} ${NOTHING}`,
    near.length > 0 ? near : known
  )
}

export const findDetail = (
  input: PlanInput,
  thing: string,
  within: string | undefined
): { readonly entity: EntityPart; readonly field: FieldPart } | EditPlan | undefined => {
  if (within !== undefined) {
    const resolved = resolveEntity(input.parts, within)
    if (!('entity' in resolved)) return unknownKindIn(input, within, resolved.suggestions)
    const field = resolveField(resolved.entity, thing)
    if (field === undefined)
      return refuse(
        'unknown-name',
        `${resolved.entity.display} have no detail "${thing}". Their details are ${listWords(resolved.entity.fields.map((each) => each.display))}. ${NOTHING}`,
        resolved.entity.fields.map((each) => each.display)
      )
    return { entity: resolved.entity, field }
  }
  const holders = input.parts.entities.flatMap((entity) => {
    const field = resolveField(entity, thing)
    return field === undefined ? [] : [{ entity, field }]
  })
  if (holders.length > 1)
    return refuse(
      'ambiguous-name',
      `${listWords(holders.map(({ entity }) => entity.display))} each have ${thing}. Say which with "in", as in ${callWords({ thing, in: holders[0]?.entity.display ?? '' })}. ${NOTHING}`,
      holders.map(({ entity }) => entity.display)
    )
  return holders[0]
}
