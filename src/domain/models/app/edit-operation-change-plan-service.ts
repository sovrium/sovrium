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
 * one some lack), and one that would cost records a value (a choice they hold
 * dropped, a kind their values do not fit) is counted and asked first. The
 * settings of a page, an automation and the app are in the sibling
 * `edit-operation-change-part-plan-service.ts`, the choices of a detail and its
 * kind in `edit-operation-choices-plan-service.ts` and
 * `edit-operation-kind-plan-service.ts`.
 */

import { canonicalJson } from '@/domain/kernel/format/canonical-json'
import {
  optionValuesOf,
  resolveEntity,
  resolveField,
  singularDisplayOf,
  type EntityPart,
  type FieldPart,
} from './edit-operation-app-parts-service'
import { planChoices } from './edit-operation-choices-plan-service'
import {
  callWords,
  changedOf,
  heldBackWords,
  NOTHING,
  opening,
  recordsWords,
  refusedByRecords,
  trashWayOn,
  type Detail,
  type HeldBack,
} from './edit-operation-detail-words-service'
import {
  detailWords,
  exampleHeld,
  filledWithoutAnyone,
  mayStartWithValue,
  startingValue,
  type SaidValue,
} from './edit-operation-held-value-service'
import { planKind } from './edit-operation-kind-plan-service'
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
import { setFieldValue } from './edit-operation-yaml-service'
import type { ChangeArguments, ChangeSetting } from '@/domain/models/api/config'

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

/** What a setting answers: once it is made, or when the detail is so already. */
interface SettingWords {
  readonly made: string
  readonly already: string
}

/** `entries` set on the detail, or the answer that it already is so. */
const setOnDetail = (
  detail: Detail,
  entries: Readonly<Record<string, unknown>>,
  { made, already }: SettingWords
): EditPlan => {
  const { input, entity, field } = detail
  const isSo = ([key, value]: readonly [string, unknown]): boolean =>
    field.raw[key] !== undefined && canonicalJson(field.raw[key]) === canonicalJson(value)
  if (Object.entries(entries).every(isSo)) return alreadySo(already)
  const content = setFieldValue(input.text, entity.name, field.name, entries)
  if (content === undefined) return cannotPlace(`${field.display} of ${entity.display}`)
  return { kind: 'write', content, changed: changedOf(detail), summary: made }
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

/** The records lacking a value, out of how many there are and how many hold one. */
const lackingOf = ([total, filled]: readonly CountRead[]): CountRead =>
  total === undefined || filled === undefined ? undefined : total - filled

/** Why a detail cannot be required while records lack it: how many, and what to do first. */
const lackedBy = ({ entity, field }: Detail, held: HeldBack): string => {
  const who =
    held.count === undefined ? `some ${entity.display.toLowerCase()}` : heldBackWords(held, entity)
  const fill = held.trashed === held.count ? '' : ': fill it in on each first'
  const freed = trashWayOn(held, () => `fill in ${field.display}`)
  return `${opening(who)} ${held.count === 1 ? 'has' : 'have'} no ${field.display}, so it cannot be required yet${fill}.${freed}`
}

/** `required`: every record must have it; refused while some lack it. */
const planRequired = (detail: Detail, value: ChangeArguments['value']): EditPlan => {
  const { entity, field } = detail
  const required = yesNoOf(value)
  if (required === undefined) return needsYesNo(detail, 'required')
  if (!required)
    return setOnDetail(
      detail,
      { required: false },
      {
        made: `${field.display} of ${entity.display} is now optional.`,
        already: `${field.display} of ${entity.display} is already optional.`,
      }
    )
  const targets = [
    { table: entity.name, trashed: true as const },
    { table: entity.name, column: field.name, trashed: true as const },
  ]
  return {
    kind: 'count',
    targets,
    then: (counts) => {
      const count = lackingOf(counts)
      if (count !== 0)
        return refusedByRecords({ count, targets, countOf: lackingOf }, (held) =>
          lackedBy(detail, held)
        )
      return setOnDetail(
        detail,
        { required: true },
        {
          made: `${field.display} of ${entity.display} is now required: a ${singularDisplayOf(entity).toLowerCase()} without one is refused.`,
          already: `${field.display} of ${entity.display} is already required.`,
        }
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
      {
        made: `${field.display} of ${entity.display} may now be shared by several.`,
        already: `${field.display} of ${entity.display} may already be shared by several.`,
      }
    )
  return {
    kind: 'count',
    targets: [{ table: entity.name, column: field.name, duplicates: true }],
    then: ([sharing]) =>
      sharing === 0
        ? setOnDetail(
            detail,
            { unique: true },
            {
              made: `${field.display} of ${entity.display} is now unique: a second ${one} with the same ${field.display.toLowerCase()} is refused.`,
              already: `${field.display} of ${entity.display} is already unique.`,
            }
          )
        : refuse(
            'database-would-refuse',
            `${recordsWords(sharing, entity)} share their ${field.display.toLowerCase()} with another, so it cannot be unique yet: change those first. ${NOTHING}`
          ),
  }
}

/** The refusal of a starting value `field` cannot hold, saying how to write one it can. */
const cannotStartWith = ({ entity, field }: Detail, said: SaidValue): EditPlan => {
  const choices = optionValuesOf(field)
  if (choices.length > 0)
    return refuse(
      'invalid-arguments',
      `"${String(said)}" is not a choice of ${field.display}: its choices are ${listWords(choices)}. ${NOTHING}`,
      choices
    )
  const held = exampleHeld(field)
  const next =
    held === undefined
      ? ''
      : 'days' in held
        ? ` Write ${held.days}.`
        : ` A default it holds: ${callWords({ thing: field.display, in: entity.display, setting: 'default', value: held.value })}.`
  return refuse(
    'invalid-arguments',
    `${field.display} is ${detailWords(field) ?? 'another kind of detail'}: ${JSON.stringify(said)} is not a value it can hold, so it cannot start with it.${next} ${NOTHING}`
  )
}

/** The refusal of a default on a detail that takes none; `undefined` for one that takes a value. */
const noStartingValue = ({ field }: Detail): EditPlan | undefined => {
  const why = filledWithoutAnyone(field)
  if (why === undefined && mayStartWithValue(field)) return undefined
  const words = detailWords(field)
  const is =
    why !== undefined ? ` is ${why}, so it` : words === undefined ? '' : ` is ${words}, which`
  return refuse('invalid-arguments', `${field.display}${is} takes no starting value. ${NOTHING}`)
}

/** A value a new record may start with in `field`. */
const aStartFor = (field: FieldPart): SaidValue => {
  const held = exampleHeld(field)
  return optionValuesOf(field)[0] ?? (held === undefined || 'days' in held ? 'today' : held.value)
}

/** `default`: what a new record starts with, once the detail is known to hold it. */
const planDefault = (detail: Detail, sent: ChangeArguments['value']): EditPlan => {
  const { entity, field } = detail
  if (sent === undefined || typeof sent === 'object')
    return refuse(
      'invalid-arguments',
      `"default" takes one value, as in ${callWords({ thing: field.display, in: entity.display, setting: 'default', value: aStartFor(field) })}. ${NOTHING}`
    )
  const chosen = startingValue(field, sent)
  if (chosen === undefined) return cannotStartWith(detail, sent)
  const one = singularDisplayOf(entity).toLowerCase()
  const said = chosen === '$currentUser' ? 'the person who adds it' : String(chosen)
  return setOnDetail(
    detail,
    { default: chosen },
    {
      made: `Each new ${one} now starts with ${field.display} ${said}; those recorded keep theirs.`,
      already: `Each new ${one} already starts with ${field.display} ${said}.`,
    }
  )
}

const DETAIL_PLANNERS: Readonly<
  Record<
    (typeof SETTINGS_OF)['detail'][number],
    (detail: Detail, value: ChangeArguments['value']) => EditPlan
  >
> = {
  required: planRequired,
  unique: planUnique,
  default: (detail, value) => noStartingValue(detail) ?? planDefault(detail, value),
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

/** The refusal of an "in" naming no kind of thing: the nearest, else the ones the app has. */
const unknownKindIn = (input: PlanInput, within: string, near: readonly string[]): EditPlan => {
  const several = severalKinds(input.parts, within)
  if (several !== undefined) return several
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

/** The detail named with `in`, or the one kind of thing that has a detail so named. */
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
