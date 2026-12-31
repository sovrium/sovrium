/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `change` … `choices`: the options of a choice detail, in order.
 *
 * A choice written with other capitals or accents is the same choice: its
 * records follow, with the lists, the menus, the buttons and the formulas that
 * name it, and nothing is asked. A choice that goes leaves the records
 * that held it in the same act, after the person's yes: they hold nothing
 * there, or the starting choice when the detail must be filled. When it must be
 * filled and nothing can stand in, the change is refused before any question,
 * saying which records to change first. A list that adds a choice takes none
 * away: when records hold one it leaves out, the answer is the whole list to send.
 *
 * What repeats the choices follows: the menus, the questions and the pickers of
 * the pages, and a detail the app fills from this one, whose records are
 * counted too. When no page lets anyone choose a new one, the answer says so.
 */

import { arrayOf, isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { readYaml } from '@/domain/kernel/config-parsing/yaml-open-path'
import { editToTree } from '@/domain/kernel/config-parsing/yaml-tree-edit'
import { toPermissionValue } from './auth/permission-evaluation'
import {
  isChoiceKind,
  kindOfType,
  optionValuesOf,
  singularDisplayOf,
  type FieldPart,
} from './edit-operation-app-parts-service'
import { copiesOf } from './edit-operation-choice-copies-service'
import { followChoices, isChosenOnAPage } from './edit-operation-choice-places-service'
import { followRespelled, type Respelled } from './edit-operation-choice-spelling-service'
import {
  anyOf,
  copiesWords,
  lossWords,
  offeredWords,
  offeringChanged,
  startOf,
  type Loss,
  type Offering,
} from './edit-operation-choices-words-service'
import { NOTHING_WRITTEN } from './edit-operation-consent-words-service'
import {
  callWords,
  heldBackWords,
  NOTHING,
  ofThoseInFrench,
  opening,
  recordsWords,
  refusedByRecords,
  trashWayOn,
  type Detail,
  type HeldBack,
} from './edit-operation-detail-words-service'
import { inBoth } from './edit-operation-loss-words-service'
import {
  isWrittenByKey,
  untranslatedWords,
  withKeyBeside,
} from './edit-operation-new-words-service'
import {
  cannotPlace,
  listWords,
  refuse,
  type CountTarget,
  type EditPlan,
} from './edit-operation-plan-service'
import { wholeListFirst } from './edit-operation-whole-choices-service'
import { replaceField, setTableValue } from './edit-operation-yaml-service'
import { sameChoice } from './tables/value-change-service'
import type { ChangeArguments } from '@/domain/models/api/config'

type Node = Readonly<Record<string, unknown>>

/** A choice added, by what the app shows for it where its choices are named by a key. */
type Labels = ReadonlyMap<string, string>

/** The options a choice keeps: each one said, with the colour it had. */
const optionsOf = (
  field: FieldPart,
  said: readonly string[],
  labels: Labels
): readonly unknown[] => {
  const raw = Array.isArray(field.raw['options']) ? (field.raw['options'] as unknown[]) : []
  return said.map((option) => {
    const kept = raw.find(
      (each) => isRecord(each) && sameChoice([option], String(each['value'])) !== undefined
    )
    if (isRecord(kept)) return { ...kept, value: option }
    const label = labels.get(option)
    return label === undefined ? option : { value: option, label }
  })
}

/** The detail as it is stored once its choices are `said`. */
const storedWith = (
  field: FieldPart,
  said: readonly string[],
  labels: Labels
): Readonly<Record<string, unknown>> => {
  const start = startOf(field, said)
  const { default: _start, ...rest } = field.raw
  return {
    ...rest,
    ...(start === undefined ? {} : { default: start }),
    options: optionsOf(field, said, labels),
  }
}

/**
 * The refusal of `choices` on a detail that is not a choice. A detail cannot be
 * changed into a choice, so the call handed over adds a choice detail beside it
 * with `add_field`, under another name, with the choices asked.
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

/** Why a choice records must keep cannot go: how many hold it, where, and the ways out. */
const mustBeFilled = (
  { entity, field }: Detail,
  dropped: readonly string[],
  said: readonly string[],
  held: HeldBack
): string => {
  const one = singularDisplayOf(entity).toLowerCase()
  const start = callWords({
    thing: field.display,
    in: entity.display,
    setting: 'default',
    value: said[0] ?? '',
  })
  const [holds, them, they, those] =
    held.count === 1
      ? ['holds', 'it', 'it', `the ${one}`]
      : ['hold', 'them', 'they', `the ${entity.display.toLowerCase()}`]
  const freed = trashWayOn(held, (which) => `give ${which} another ${field.display}`)
  const wayOn =
    held.trashed === held.count
      ? `${freed} Or give ${field.display} a choice to start with, which ${those} would take: ${start}.`
      : ` Give ${them} another ${field.display} first, or a choice to start with, which ${they} would take: ${start}.${freed}`
  return `${opening(heldBackWords(held, entity))} ${holds} ${anyOf(dropped)}, and each ${one} must have ${field.display}.${wayOn}`
}

const holding = ({ lost }: Loss): string => (lost === 1 ? 'holds' : 'hold')

/** The write once the records are counted: asked about when one loses a choice. */
const decided = (
  losses: readonly Loss[],
  said: readonly string[],
  write: Extract<EditPlan, { kind: 'write' }>
): EditPlan => {
  const [first] = losses
  if (first === undefined) return write
  const { entity, field } = first.detail
  const content = losses.reduce<string | undefined>(
    (text, { detail }) =>
      text === undefined
        ? undefined
        : setTableValue(text, detail.entity.name, ['allowDestructive'], true),
    write.content
  )
  if (content === undefined) return cannotPlace(`${field.display} of ${entity.display}`)
  const which = listWords(first.dropped)
  const from = losses.map(
    (loss) => `${recordsWords(loss.lost, loss.detail.entity)} that ${holding(loss)} it`
  )
  return {
    ...write,
    content,
    summary: `${write.summary}${losses.map((loss) => lossWords(loss, said)).join('')}`,
    stakes: {
      losses: losses.map(({ detail, dropped, lost }) => ({
        ...inBoth(
          `${detail.field.display} ${listWords(dropped)} of ${recordsWords(lost, detail.entity)}`,
          `${detail.field.display} ${dropped.join(', ')} ${ofThoseInFrench(lost, detail.entity)}`
        ),
        count: lost,
      })),
      summary: `Dropping ${which} from ${field.display} would take it from ${listWords(from)}. ${NOTHING_WRITTEN}`,
    },
  }
}

/** The choices of `field` that `said` writes otherwise, by the spelling they had. */
const respelledBy = (field: FieldPart, said: readonly string[]): Respelled =>
  new Map(
    optionValuesOf(field).flatMap((option) => {
      const now = sameChoice(said, option)
      return now === undefined || now === option ? [] : [[option, now] as const]
    })
  )

/** The choices `said` adds. */
const addedBy = (field: FieldPart, said: readonly string[]): readonly string[] =>
  said.filter((choice) => sameChoice(optionValuesOf(field), choice) === undefined)

/** `doc` with the places naming the choices of a detail as they now are. */
const placesFollowing =
  (said: readonly string[], labels: Labels) =>
  (doc: unknown, { detail: { entity, field } }: Offering): unknown => {
    const name = { table: entity.name, field: field.name }
    const words = respelledBy(field, said)
    return followChoices(followRespelled(doc, name, words), name, {
      before: optionValuesOf(field).map((option) => words.get(option) ?? option),
      said,
      labelOf: (choice) => labels.get(choice) ?? choice,
    })
  }

/** The app with the choices of each detail stored, its words added, and the places naming them. */
const writtenWith = (
  text: string,
  offering: readonly Offering[],
  said: readonly string[],
  words: { readonly labels: Labels; readonly languages: unknown }
): { readonly content: string; readonly doc: unknown } | undefined => {
  const stored = offering.reduce<string | undefined>(
    (content, { detail: { entity, field }, after }) =>
      content === undefined ? undefined : replaceField(content, entity.name, field.name, after),
    text
  )
  if (stored === undefined) return undefined
  const read = readYaml(stored)
  const worded =
    isRecord(read) && words.languages !== undefined ? { ...read, languages: words.languages } : read
  const doc = offering.reduce(placesFollowing(said, words.labels), worded)
  const content = editToTree(stored, doc)
  return content === undefined ? undefined : { content, doc }
}

/** What the choices added are called, in an app that names its choices by a key. */
const labelsOf = (doc: unknown, field: FieldPart, added: readonly string[]) => {
  const beside = arrayOf(field.raw['options'])
    .filter(isRecord)
    .map((option) => option['label'])
  if (!isRecord(doc) || !isWrittenByKey(doc, beside))
    return { labels: new Map<string, string>(), languages: undefined, untranslated: '' }
  const named = added.reduce<{ readonly doc: Node; readonly labels: Labels }>(
    (known, choice) => {
      const { doc: next, written } = withKeyBeside(known.doc, beside, choice)
      return { doc: next, labels: new Map([...known.labels, [choice, written]]) }
    },
    { doc, labels: new Map() }
  )
  const isNew = named.doc !== doc
  return {
    labels: named.labels,
    languages: isNew ? named.doc['languages'] : undefined,
    untranslated: isNew ? untranslatedWords(doc) : '',
  }
}

/** The details the app fills from this one, or this one from them, each as it is in the app. */
const copiesFor = (doc: unknown, { input, entity, field }: Detail): readonly Detail[] =>
  copiesOf(doc, { table: entity.name, field: field.name }).flatMap((copy) => {
    const other = input.parts.entities.find(({ name }) => name === copy.table)
    const its = other?.fields.find(({ name }) => name === copy.field)
    return other === undefined || its === undefined ? [] : [{ input, entity: other, field: its }]
  })

/** " No page lets anyone choose On hold yet: a form for Deals would.", of the choices added. */
const unreachableWords = (
  doc: unknown,
  details: readonly Detail[],
  added: readonly string[]
): string => {
  const [own] = details
  const unreachable = added.filter(
    (choice) =>
      !details.some(({ input, entity, field }) =>
        isChosenOnAPage(
          doc,
          { table: entity.name, field: field.name },
          choice,
          input.signIn && toPermissionValue(entity.permissions['update']) !== undefined
        )
      )
  )
  return own === undefined || unreachable.length === 0
    ? ''
    : ` No page lets anyone choose ${anyOf(unreachable)} yet: a form for ${own.entity.display} would.`
}

const counting = (
  { detail: { entity, field }, after }: Offering,
  that: 'lost' | 'blocked'
): CountTarget => ({
  table: entity.name,
  column: field.name,
  changing: { before: field.raw, after, that },
  trashed: true as const,
})

/**
 * The write that drops choices, once the records of each detail holding one are
 * counted; a list that also adds one is refused when records hold what it drops.
 */
const counted = (
  offering: readonly Offering[],
  said: readonly string[],
  write: Extract<EditPlan, { kind: 'write' }>
): EditPlan => ({
  kind: 'count',
  targets: offering.flatMap((each) => [counting(each, 'lost'), counting(each, 'blocked')]),
  then: (counts) => {
    const read = offering.map((each, index) => ({
      ...each,
      lost: counts[index * 2],
      blocked: counts[index * 2 + 1] ?? 0,
    }))
    const losses = read.filter(({ lost }) => lost !== 0)
    const [named] = offering
    if (named !== undefined && losses.length > 0 && addedBy(named.detail.field, said).length > 0)
      return wholeListFirst(
        { detail: named.detail, said, losses },
        losses.map((loss) => counting(loss, 'lost'))
      )
    const held = read.find(({ blocked }) => blocked > 0)
    return held === undefined
      ? decided(losses, said, write)
      : refusedByRecords({ count: held.blocked, targets: [counting(held, 'blocked')] }, (records) =>
          mustBeFilled(held.detail, held.dropped, said, records)
        )
  },
})

/** `choices`: a choice's options, in order; dropping one records hold is counted and asked first. */
export const planChoices = (detail: Detail, value: ChangeArguments['value']): EditPlan => {
  const { input, entity, field } = detail
  const kind = kindOfType(field.type)
  if (!isChoiceKind(kind) && kind !== 'choices') return notAChoice(detail, value)
  if (!Array.isArray(value))
    return refuse(
      'invalid-arguments',
      `"choices" takes the whole list, in order, as in ${callWords({ thing: field.display, in: entity.display, setting: 'choices', value: optionValuesOf(field) })}. ${NOTHING}`
    )
  const said = value as readonly string[]
  const doc = readYaml(input.text)
  const added = addedBy(field, said)
  const words = labelsOf(doc, field, added)
  const copies = copiesFor(doc, detail)
  const offering = [detail, ...copies].map((each) => ({
    detail: each,
    after: storedWith(each.field, said, words.labels),
    dropped: optionValuesOf(each.field).filter((option) => sameChoice(said, option) === undefined),
  }))
  const written = writtenWith(input.text, offering, said, words)
  if (written === undefined) return cannotPlace(`${field.display} of ${entity.display}`)
  const unreachable = unreachableWords(written.doc, [detail, ...copies], added)
  const write = {
    kind: 'write' as const,
    content: written.content,
    changed: offering.flatMap(offeringChanged),
    summary: `${offeredWords(offering, said)}${unreachable}${copiesWords(copies)}${words.untranslated}`,
  }
  return offering.every(({ dropped }) => dropped.length === 0)
    ? write
    : counted(offering, said, write)
}
