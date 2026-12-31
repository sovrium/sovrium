/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `change` … `kind`: what a detail holds.
 *
 * A value the new kind can hold is kept, in the form that kind stores it; the
 * others are counted, asked about, and cleared after the person's yes, or kept in
 * part where the new kind holds a part of them: a price as a rating, a moment as
 * a day. The count, the question, the answer and the migration read one rule
 * (`tables/value-change-service.ts`), so the answer never says that a value was
 * cleared when it was kept.
 */

import { FIELD_KINDS, type ChangeArguments, type FieldKind } from '@/domain/models/api/config'
import { kindOfType, typeOfKind } from './edit-operation-app-parts-service'
import { NOTHING_WRITTEN } from './edit-operation-consent-words-service'
import {
  callWords,
  changedOf,
  heldBackWords,
  NOTHING,
  recordsWords,
  refusedByRecords,
  valuesHeld,
  type Detail,
  type HeldBack,
} from './edit-operation-detail-words-service'
import { lostInPart } from './edit-operation-loss-words-service'
import {
  alreadySo,
  cannotPlace,
  listWords,
  refuse,
  type CountRead,
  type EditPlan,
} from './edit-operation-plan-service'
import { replaceField, setTableValue } from './edit-operation-yaml-service'
import { lossesToCount, valueFamilyOf, type FieldShape } from './tables/value-change-service'

/** The kinds a detail cannot be changed into, since each needs more than its name. */
const NEEDS_MORE: ReadonlySet<string> = new Set(['choice', 'choices', 'status', 'link'])

/** The refusal of a kind that needs its choices, or what it links to. */
const needsMore = ({ field }: Detail, kind: FieldKind): EditPlan =>
  refuse(
    'invalid-arguments',
    `A ${kind} detail needs ${kind === 'link' ? 'what it links to' : 'its choices'}: add a new detail with add_field, then remove ${field.display}. ${NOTHING}`
  )

/** Why nothing recorded would survive the change: a new detail beside it keeps both. */
const beside = ({ entity, field }: Detail, kind: FieldKind, held: HeldBack): string =>
  `${field.display} cannot become ${kind}: what ${heldBackWords(held, entity)} ${held.count === 1 ? 'holds' : 'hold'} there cannot be read as one. Add a ${kind} detail beside it with add_field, as in ${callWords({ entity: entity.display, name: `${field.display} ${kind}`, kind })}, then remove ${field.display} once it is no longer needed.`

/** What the change does to the values lost, as it is asked and as it is told once made. */
const lossWords = (
  { entity }: Detail,
  kind: FieldKind,
  { lost, inPart }: { readonly lost: CountRead; readonly inPart: CountRead }
): { readonly asked: string; readonly told: string } => {
  const holding = (count: CountRead): string =>
    `what ${recordsWords(count, entity)} ${count === 1 ? 'holds' : 'hold'} there`
  const nearest = `the nearest a ${kind} can hold`
  const clears = lost !== 0 || inPart === 0
  const asked = [
    ...(!clears ? [] : [`clear ${holding(lost)}, which does not fit`]),
    ...(inPart === 0 ? [] : [`keep only part of ${holding(inPart)}, ${nearest}`]),
  ].join(', and ')
  const told = [
    ...(!clears
      ? []
      : [`What ${recordsWords(lost, entity)} held there does not fit and was cleared`]),
    ...(inPart === 0
      ? []
      : [`Only part of what ${recordsWords(inPart, entity)} held there is kept, ${nearest}`]),
  ].join('. ')
  return { asked, told: `${told}; the rest is kept.` }
}

/**
 * The write once the values are counted: those that do not fit, or not whole, are
 * asked about first.
 */
const decided =
  (
    detail: Detail,
    kind: FieldKind,
    write: Extract<EditPlan, { kind: 'write' }>
  ): ((counts: readonly CountRead[]) => EditPlan) =>
  (counts) => {
    const [lost, emptied] = counts
    // Counted only where the new kind may hold a part of a value.
    const inPart = counts.length > 2 ? counts[2] : 0
    const { entity, field } = detail
    const kept = `${write.summary} What was recorded is kept.`
    if (emptied === 0 && inPart === 0) return { ...write, summary: kept }
    const content = setTableValue(write.content, entity.name, ['allowDestructive'], true)
    if (content === undefined) return cannotPlace(`${field.display} of ${entity.display}`)
    const losses = [
      ...(lost === 0 && inPart !== 0 ? [] : [{ ...valuesHeld(field, lost, entity), count: lost }]),
      ...(inPart === 0
        ? []
        : [{ ...lostInPart(valuesHeld(field, inPart, entity)), count: inPart }]),
    ]
    const { asked, told } = lossWords(detail, kind, { lost, inPart })
    return {
      ...write,
      content,
      summary: lost === 0 && inPart === 0 ? kept : `${write.summary} ${told}`,
      stakes: {
        losses,
        summary: `Making ${field.display} ${kind} would ${asked}; the rest is kept. ${NOTHING_WRITTEN}`,
      },
    }
  }

/** The detail as it is stored once it is of `kind`. */
const storedAs = ({ field }: Detail, kind: FieldKind): FieldShape => {
  const { id, name, label, currency } = field.raw
  return {
    id,
    name,
    label,
    type: typeOfKind(kind),
    ...(kind === 'money' ? { currency: currency ?? 'EUR' } : {}),
  }
}

/** The plan of a kind that is known, that the detail is not yet, and that needs nothing more. */
const planKnownKind = (detail: Detail, kind: FieldKind): EditPlan => {
  const { input, entity, field } = detail
  const after = storedAs(detail, kind)
  const content = replaceField(input.text, entity.name, field.name, after)
  if (content === undefined) return cannotPlace(`${field.display} of ${entity.display}`)
  const summary = `${field.display} of ${entity.display} is now ${kind}.`
  const write = { kind: 'write' as const, content, changed: changedOf(detail), summary }
  const target = { table: entity.name, column: field.name, trashed: true as const }
  const [lost, ...inPart] = lossesToCount(field.raw, after)
  // A link, a person, a file or a stamp is not a value another kind reads.
  if (valueFamilyOf(field.raw) === undefined || valueFamilyOf(after) === undefined)
    return {
      kind: 'count',
      targets: [target],
      then: ([count]) =>
        count === 0
          ? write
          : refusedByRecords({ count, targets: [target] }, (held) => beside(detail, kind, held)),
    }
  return {
    kind: 'count',
    targets: ([lost, 'emptied', ...inPart] as const).map((that) => ({
      ...target,
      changing: { before: field.raw, after, that },
    })),
    then: decided(detail, kind, write),
  }
}

/** `kind`: what a detail holds; the values the new kind cannot hold are counted and asked first. */
export const planKind = (detail: Detail, value: ChangeArguments['value']): EditPlan => {
  const { entity, field } = detail
  const kind = FIELD_KINDS.find((each) => each === value)
  if (kind === undefined)
    return refuse(
      'invalid-arguments',
      `"kind" takes one kind of detail, such as ${listWords(['text', 'number', 'date', 'yes-no'])}. ${NOTHING}`,
      [...FIELD_KINDS]
    )
  if (kindOfType(field.type) === kind)
    return alreadySo(`${field.display} of ${entity.display} is already ${kind}.`)
  return NEEDS_MORE.has(kind) ? needsMore(detail, kind) : planKnownKind(detail, kind)
}
