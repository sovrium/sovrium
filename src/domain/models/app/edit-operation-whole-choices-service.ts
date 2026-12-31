/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The whole list a call adding a choice has to send, and the refusal that hands
 * it over.
 *
 * `choices` takes every choice, in order, so a call sending only the new one
 * reads as taking the others out. When records hold one of those, nothing is
 * written and nobody is asked: adding a choice is no reason to empty a record.
 * The call shown keeps every choice, so it is made as it is; one that does not
 * fit in an answer is never shown cut.
 */

import { Schema } from 'effect'
import { ChangeArgumentsSchema, FIELD_CHOICES_MAX } from '@/domain/models/api/config'
import { optionValuesOf } from './edit-operation-app-parts-service'
import { anyOf, type Loss } from './edit-operation-choices-words-service'
import {
  callWords,
  heldBackWords,
  NOTHING,
  opening,
  type Detail,
} from './edit-operation-detail-words-service'
import {
  fitSummary,
  listWords,
  refuse,
  type CountRead,
  type CountTarget,
  type EditPlan,
} from './edit-operation-plan-service'
import { sameChoice } from './tables/value-change-service'

/** `choices` without those `known` has, nor a second spelling of one already there. */
const newTo = (known: readonly string[], choices: readonly string[]): readonly string[] =>
  choices.reduce<readonly string[]>(
    (kept, choice) =>
      sameChoice([...known, ...kept], choice) === undefined ? [...kept, choice] : kept,
    []
  )

/**
 * Every choice of `offered`, in its order and as `said` spells it, with the new
 * ones of `said` where they were sent: after the known choice before them,
 * before the first known one when they open the list, last when they came alone.
 */
export const wholeChoices = (
  offered: readonly string[],
  said: readonly string[]
): readonly string[] => {
  const added = newTo(offered, said)
  const known = (choices: readonly string[]): readonly string[] =>
    choices.flatMap((choice) => sameChoice(offered, choice) ?? [])
  const [first] = known(said)
  const sentAfter = (neighbour: string | undefined): readonly string[] =>
    added.filter((choice) => known(said.slice(0, said.indexOf(choice))).at(-1) === neighbour)
  const kept = offered.flatMap((choice) => [
    ...(choice === first ? sentAfter(undefined) : []),
    sameChoice(said, choice) ?? choice,
    ...sentAfter(choice),
  ])
  return [...new Set(first === undefined ? [...kept, ...added] : kept)]
}

/** A call that would take choices from records while adding one, its records counted. */
interface AddingAndDropping {
  /** The detail the call names. */
  readonly detail: Detail
  readonly said: readonly string[]
  /** The details losing a choice records hold: that one, or those the app fills from it. */
  readonly losses: readonly Loss[]
  /** How many records of each are out of the trash. */
  readonly live: readonly CountRead[]
}

/** The first of `answers` that fits whole, or the last one. */
const firstWhole = (answers: readonly string[]): string =>
  answers.find((answer) => fitSummary(answer) === answer) ?? answers.at(-1) ?? NOTHING

/** What to send when no answer can show it: how many choices, or why there is no such list. */
const uncalledWords = (field: string, choices: readonly string[], added: string): string =>
  choices.length > FIELD_CHOICES_MAX
    ? `A list holds ${FIELD_CHOICES_MAX} choices at most, and ${field} would have ${choices.length}: take one out first, in a call of its own.`
    : `To add ${added}, send ${choices.length} choices in one list: every one ${field} offers now, and what is new.`

/** The refusal of a list that adds a choice and leaves out one that records hold. */
const refusalOf = ({ detail, said, losses, live }: AddingAndDropping): EditPlan => {
  const { entity, field } = detail
  const own = optionValuesOf(field)
  const dropped = newTo(
    [],
    losses.flatMap((loss) => loss.dropped)
  )
  // What only a filled detail offers has to be in the list too, or its records hold it back again.
  const choices = [...wholeChoices(own, said), ...newTo([...own, ...said], dropped)]
  const added = listWords(newTo(own, said))
  const holders = listWords(
    losses.map(({ detail: { entity: holder }, lost }, index) => {
      const trashed = lost === undefined ? 0 : Math.max(0, lost - (live[index] ?? lost))
      return heldBackWords({ count: lost, trashed }, holder)
    })
  )
  const holding = `${opening(holders)} ${losses.length === 1 && losses[0]?.lost === 1 ? 'holds' : 'hold'}`
  const held = `${holding} ${anyOf(dropped)}, which this list leaves out.`
  const heldShort = `${holding} choices this list leaves out.`
  const call = { thing: field.display, in: entity.display, setting: 'choices', value: choices }
  const whole = `send the whole list: ${callWords(call)}.`
  const uncalled = uncalledWords(field.display, choices, added)
  const called = Schema.is(ChangeArgumentsSchema)(call)
    ? [
        `${held} To add ${added}, ${whole} To take a choice out, send a list that only leaves it out.`,
        `${held} To add ${added}, ${whole}`,
        `${heldShort} ${opening(whole)}`,
        opening(whole),
      ]
    : []
  return refuse(
    'invalid-arguments',
    firstWhole(
      [
        ...called,
        `${held} ${uncalled}`,
        `${heldShort} ${uncalled}`,
        `${heldShort} ${uncalledWords(field.display, choices, 'a choice')}`,
      ].map((words) => `${words} ${NOTHING}`)
    )
  )
}

/**
 * The answer to such a call. Its records are counted again out of the trash
 * (`targets`, one for each loss), so the answer says which are in it.
 */
export const wholeListFirst = (
  call: Omit<AddingAndDropping, 'live'>,
  targets: readonly CountTarget[]
): EditPlan => ({
  kind: 'count',
  targets: targets.map(({ trashed: _trashed, ...live }) => live),
  then: (live) => refusalOf({ ...call, live }),
})
