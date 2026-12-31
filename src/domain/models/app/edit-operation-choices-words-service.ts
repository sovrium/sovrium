/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the answer to a change of choices says: the choices offered now, every
 * one that left, held by a record or not, what a new record starts with once
 * its starting choice left, and what the records that held one hold now.
 */

import { singularDisplayOf, type FieldPart } from './edit-operation-app-parts-service'
import {
  changedOf,
  opening,
  recordsWords,
  type Detail,
} from './edit-operation-detail-words-service'
import { firstNamed } from './edit-operation-new-detail-service'
import { listWords, type CountRead } from './edit-operation-plan-service'
import { sameChoice } from './tables/value-change-service'
import type { AppPart } from '@/domain/models/api/config'

/** The starting choice once the choices are `said`, in their spelling; none when it goes. */
export const startOf = (field: FieldPart, said: readonly string[]): unknown => {
  const start = field.raw['default']
  if (typeof start === 'string') return sameChoice(said, start)
  if (!Array.isArray(start)) return undefined
  const kept = start.flatMap((each) => sameChoice(said, String(each)) ?? [])
  return kept.length === 0 ? undefined : kept
}

/** "Call or Visit": the choices that go, as a record holds one of them. */
export const anyOf = (choices: readonly string[]): string =>
  [choices.slice(0, -1).join(', '), ...choices.slice(-1)]
    .filter((words) => words !== '')
    .join(' or ')

/** A detail offering the choices asked: the one named, or one the app fills from it. */
export interface Offering {
  readonly detail: Detail
  readonly after: Readonly<Record<string, unknown>>
  /** Its choices that go. */
  readonly dropped: readonly string[]
}

/** The records of one of the details that lose their choice. */
export interface Loss extends Offering {
  readonly lost: CountRead
}

/** "2 steps held Call, and have nothing there now." */
export const lossWords = (
  { detail: { entity, field }, dropped, lost }: Loss,
  said: readonly string[]
) => {
  const start = startOf(field, said)
  const instead =
    field.raw['required'] === true && start !== undefined
      ? `${listWords([start].flat().map(String))} instead`
      : 'nothing there now'
  return ` ${opening(recordsWords(lost, entity))} held ${anyOf(dropped)}, and ${lost === 1 ? 'has' : 'have'} ${instead}.`
}

/** " How of Messages offers the same, as the app copies one from the other." */
export const copiesWords = (copies: readonly Detail[]): string =>
  copies.length === 0
    ? ''
    : ` ${firstNamed(copies.map(({ entity, field }) => `${field.display} of ${entity.display}`))} ${copies.length === 1 ? 'offers' : 'offer'} the same, as the app copies one from the other.`

/** Whether a new record had a starting choice that left, with none in its place. */
const startsWithNone = ({ detail: { field }, after }: Offering): boolean =>
  field.raw['default'] !== undefined && after['default'] === undefined

/** " A new step now starts with no Stage.", of each detail whose starting choice left. */
const startWords = (offering: readonly Offering[]): string =>
  offering
    .filter(startsWithNone)
    .map(
      ({ detail: { entity, field } }) =>
        ` A new ${singularDisplayOf(entity).toLowerCase()} now starts with no ${field.display}.`
    )
    .join('')

/** " Kind of Messages no longer offers Letter.": what a copy loses that the detail named did not have. */
const copyGoneWords = ([own, ...copies]: readonly Offering[]): string =>
  copies
    .flatMap(({ detail: { entity, field }, dropped }) => {
      const only = dropped.filter((choice) => sameChoice(own?.dropped ?? [], choice) === undefined)
      return only.length === 0
        ? []
        : [` ${field.display} of ${entity.display} no longer offers ${anyOf(only)}.`]
    })
    .join('')

/**
 * "Stage of Steps now offers Won and On hold, and no longer New or Lost. A new
 * step now starts with no Stage.": the detail named first, then its copies.
 */
export const offeredWords = (offering: readonly Offering[], said: readonly string[]): string => {
  const [own] = offering
  if (own === undefined) return ''
  const { entity, field } = own.detail
  const gone = own.dropped.length === 0 ? '' : `, and no longer ${anyOf(own.dropped)}`
  return `${field.display} of ${entity.display} now offers ${listWords(said)}${gone}.${copyGoneWords(offering)}${startWords(offering)}`
}

/** The part an answer says it changed: the detail, the choices that left it, and a start that is gone. */
export const offeringChanged = (offering: Offering): readonly AppPart[] =>
  changedOf(offering.detail).map((part) => ({
    ...part,
    ...(offering.dropped.length === 0 ? {} : { gone: offering.dropped }),
    ...(startsWithNone(offering) ? { startsWithNone: true as const } : {}),
  }))
