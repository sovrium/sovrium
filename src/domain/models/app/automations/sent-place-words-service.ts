/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How the card of a held write names a place that has no address of its own,
 * in the two languages of the desktop window: the AI agent a step hands records
 * to, the person a detail names, what cannot be read from here. Pure.
 */

/** A place an answer describes, for want of an address: it is never an account of the app. */
export interface DescribedPlace {
  readonly name: string
  readonly french: string
  readonly mayBeAccount: false
}

const described = (name: string, french: string): DescribedPlace => ({
  name,
  french,
  mayBeAccount: false,
})

/** An AI agent, by its stored name. */
export const agentPlace = (agent: string): DescribedPlace =>
  described(`the AI agent ${agent}`.trim(), `l’agent IA ${agent}`.trim())

/** The people a notification finds in what each run carries. */
export const NAMED_PEOPLE = described(
  'the people each run names, where anyone can sign up',
  'les personnes que chaque passage nomme, alors que n’importe qui peut s’inscrire'
)

/** The person a detail holds, by the detail's own label. */
export const personPlace = (detail: string): DescribedPlace =>
  described(`the person in ${detail}`, `la personne indiquée dans ${detail}`)

/** Where a step whose address cannot be read sends. */
export const stepPlace = (type: string): DescribedPlace =>
  described(`where its ${type} step sends`, `là où envoie son étape ${type}`)

/** What a call reaches when the app does not name the automation. */
export const UNNAMED_CALL = described(
  'an automation that cannot be named from here',
  'une automatisation qui ne peut pas être nommée d’ici'
)

/** The steps of an automation expanding past the bound. */
export const PAST_THE_BOUND = described(
  'more steps than can be read from here',
  'plus d’étapes qu’on ne peut en lire d’ici'
)

/** What an automation sends when no kind of thing can be read. */
export const WHAT_EACH_RUN_CARRIES = {
  name: 'what each run carries',
  french: 'ce que porte chaque passage',
} as const
