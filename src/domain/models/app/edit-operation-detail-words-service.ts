/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How the answers about one detail are worded and marked: the records counted
 * in the app's own words, a call shown as a model copies it, and the part an
 * answer says it changed. Shared by the planners of `change` and `remove`.
 *
 * A record in the trash counts like any other, and the person looking for it
 * does not see it: a refusal it causes says that it is there, and how to go on.
 */

import {
  singularDisplayOf,
  type EntityPart,
  type FieldPart,
} from './edit-operation-app-parts-service'
import { inBoth, type LossWords } from './edit-operation-loss-words-service'
import {
  fitSummary,
  refuse,
  type CountRead,
  type CountTarget,
  type EditPlan,
  type PlanInput,
} from './edit-operation-plan-service'
import type { AppPart } from '@/domain/models/api/config'

/** The detail being changed: where it is, what it is called, and its stored form. */
export interface Detail {
  readonly input: PlanInput
  readonly entity: EntityPart
  readonly field: FieldPart
}

/** The last sentence of an answer that wrote nothing and asks nothing. */
export const NOTHING = 'Nothing was changed.'

/** A call shown in a summary, as a model copies it. */
export const callWords = (args: Readonly<Record<string, unknown>>): string =>
  `{${Object.entries(args)
    .map(([key, value]) => `"${key}": ${JSON.stringify(value)}`)
    .join(', ')}}`

/** "2 invoices", "1 invoice", "an unknown number of invoices". */
export const recordsWords = (count: CountRead, entity: EntityPart): string => {
  if (count === undefined) return `an unknown number of ${entity.display.toLowerCase()}`
  return `${count} ${(count === 1 ? singularDisplayOf(entity) : entity.display).toLowerCase()}`
}

/** The same records in French, after what they lose: "de 3 clients". */
export const ofThoseInFrench = (count: CountRead, entity: EntityPart): string =>
  count === undefined
    ? `d’un nombre inconnu de ${entity.display.toLowerCase()}`
    : `de ${recordsWords(count, entity)}`

/** The values a detail loses, by the records that hold them: "Phone of 3 clients". */
export const valuesHeld = (field: FieldPart, count: CountRead, entity: EntityPart): LossWords =>
  inBoth(
    `${field.display} of ${recordsWords(count, entity)}`,
    `${field.display} ${ofThoseInFrench(count, entity)}`
  )

/** The records that hold a change back, and how many of them are in the trash. */
export interface HeldBack {
  readonly count: CountRead
  readonly trashed: number
}

/** "2 steps", "1 step in the trash", "1 step and 1 more in the trash". */
export const heldBackWords = ({ count, trashed }: HeldBack, entity: EntityPart): string => {
  if (count === undefined || trashed === 0) return recordsWords(count, entity)
  return trashed === count
    ? `${recordsWords(count, entity)} in the trash`
    : `${recordsWords(count - trashed, entity)} and ${trashed} more in the trash`
}

/** Where the manual says how to restore a record and how to delete it for good. */
export const TRASH_MANUAL = "; the manual's Soft Delete and Restore page says how"

/**
 * What an admin can do with the records in the trash: restore them and make the
 * `change` that frees them, or delete them for good. Nothing when none is there.
 */
export const trashWayOn = (
  { count, trashed }: HeldBack,
  change: (them: string) => string
): string => {
  if (trashed === 0) return ''
  const [which, them] =
    trashed !== count ? ['one in the trash', 'it'] : count === 1 ? ['it', 'it'] : ['them', 'them']
  return ` An admin can restore ${which} and ${change(them)}, or delete ${them} for good${TRASH_MANUAL}.`
}

/** The refusal in `words`; the page of the manual is left out when long names leave no room for it. */
const refusedInWords = (words: string): EditPlan => {
  const whole = `${words} ${NOTHING}`
  return refuse(
    'database-would-refuse',
    fitSummary(whole) === whole ? whole : whole.replace(TRASH_MANUAL, '')
  )
}

/**
 * The refusal `count` records cause, in the words `saying` gives once it is
 * known how many of them are in the trash: `targets` are counted again without
 * it, and only for a refusal, so a change that is made reads the records once.
 */
export const refusedByRecords = (
  {
    count,
    targets,
    countOf = ([first]) => first,
  }: {
    readonly count: CountRead
    readonly targets: readonly CountTarget[]
    /** The records concerned, out of the counts of `targets`; the first count when absent. */
    readonly countOf?: ((counts: readonly CountRead[]) => CountRead) | undefined
  },
  saying: (held: HeldBack) => string
): EditPlan => {
  if (count === undefined) return refusedInWords(saying({ count, trashed: 0 }))
  return {
    kind: 'count',
    targets: targets.map(({ trashed: _trashed, ...live }) => live),
    then: (counts) =>
      refusedInWords(saying({ count, trashed: Math.max(0, count - (countOf(counts) ?? count)) })),
  }
}

/** `text` with its first letter up, to open a sentence. */
export const opening = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

/** The part an answer about `detail` says it changed. */
export const changedOf = ({ entity, field }: Detail): readonly AppPart[] => [
  { kind: 'field', name: field.display, entity: entity.display },
]
