/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** `where_is`: what a name of the app is, and the page that shows it. It changes nothing. */

import { nearestBusinessNames } from '@/domain/kernel/matching/business-name-match'
import { PLACES_MAX, type WhereIsArguments } from '@/domain/models/api/config'
import { placesCalled, placesHolding, type FoundPlace } from './edit-operation-found-places-service'
import { foundPlaces, notYetWords } from './edit-operation-found-words-service'
import { fitSummary, refuse, type EditPlan, type PlanInput } from './edit-operation-plan-service'
import { namesSaid } from './edit-operation-said-name-service'
import {
  DEFAULT_LOGIN_PAGE,
  isSignInWord,
  signedInPageWords,
} from './edit-operation-sign-in-service'
import { glossaryPlacesFor } from './glossary/glossary-service'
import type { AppParts } from './edit-operation-app-parts-service'

/** Every name a search can offer as "did you mean". */
const allNames = (parts: AppParts): readonly string[] => [
  ...parts.entities.map((entity) => entity.display),
  ...parts.entities.flatMap((entity) => entity.fields.map((field) => field.display)),
  ...[...parts.pages, ...parts.forms].map((screen) => screen.display),
]

/**
 * A search for where people sign in ("login", "connexion", "password"…): the
 * sign-in page with sign-in; without, no place, and the call that turns it on.
 */
const signInAnswer = (input: PlanInput): EditPlan => {
  if (!input.signIn)
    return {
      kind: 'answer',
      result: {
        status: 'found',
        summary: fitSummary(
          `Nobody signs in to this app yet, so it has no sign-in page. A page for signed-in people turns sign-in on (email and password, no sign-up): ${signedInPageWords(input.parts)}. Nothing was changed.`
        ),
        places: [],
      },
    }
  const showMe = input.loginPage ?? DEFAULT_LOGIN_PAGE
  return {
    kind: 'answer',
    result: {
      status: 'found',
      summary: `People sign in to this app on its sign-in page, ${showMe}, with the accounts the app holds; they are built in, not a kind of thing.`,
      places: [{ kind: 'page', name: 'Sign-in page', showMe }],
      showMe,
    },
  }
}

/**
 * The places a search names: as the person said it, then as the business's own
 * word, then without the small words beside the name, then by a name that holds
 * its words.
 */
const placesSaid = (
  parts: AppParts,
  query: string
): { readonly places: readonly FoundPlace[]; readonly lead?: string | undefined } => {
  const names = namesSaid(query)
  const exact = placesCalled(parts, query)
  if (exact.length > 0) return { places: exact }
  const byWord = glossaryPlacesFor(parts, parts.glossary, query)
  if (byWord !== undefined) return byWord
  const places = [placesCalled, placesHolding]
    .flatMap((find) =>
      names.map(
        ({ name, part }) =>
          () =>
            find(parts, name, part)
      )
    )
    .reduce<readonly FoundPlace[]>((found, find) => (found.length > 0 ? found : find()), [])
  return { places }
}

/** `where_is`: where something is, and the page that shows it. Changes nothing. */
export const planWhereIs = (input: PlanInput, args: WhereIsArguments): EditPlan => {
  if (isSignInWord(args.query) && placesCalled(input.parts, args.query).length === 0)
    return signInAnswer(input)
  const { places, lead } = placesSaid(input.parts, args.query)
  if (places.length > 0 || lead !== undefined)
    return { kind: 'answer', result: foundPlaces(places.slice(0, PLACES_MAX), lead) }
  const near = nearestBusinessNames(args.query, allNames(input.parts))
  // A name close to one the app has is a mistake to correct; a new name is
  // not a mistake, so it is an empty search that says how it is added.
  if (near.length > 0)
    return refuse(
      'unknown-name',
      `Nothing in this app is called "${args.query}". Did you mean ${near[0] ?? ''}?`,
      near
    )
  return {
    kind: 'answer',
    result: { status: 'found', summary: notYetWords(input.parts, args.query), places: [] },
  }
}
