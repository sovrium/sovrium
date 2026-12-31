/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a change says when the files of the app do not let it be made: a part
 * several pages share that the change would alter for one of them, a file that
 * is not this app's to write, one written in a way no line can be changed in.
 *
 * Each one says that nothing changed, names what stands in the way, and ends
 * with what the person can still ask for. None asks them to open a file.
 */

import { valueAt, type Pointer } from '@/domain/kernel/config-parsing/ref-tree-compare'
import { opensAsIs } from './edit-operation-address-service'
import { readAppParts } from './edit-operation-app-parts-service'
import { listWords } from './edit-operation-plan-service'

/** How many places a refusal names before it counts the rest. */
const NAMED_PLACES = 3

/** What a part of the app lies on: a page by its name and address, a form by its name. */
const placeOf = (
  tree: unknown,
  parts: ReturnType<typeof readAppParts>,
  position: Pointer
): string | undefined => {
  const [root, index] = position
  if (root !== 'pages' && root !== 'forms') return undefined
  if (index === undefined) return undefined
  const raw = valueAt(tree, [root, index])
  const screen = parts[root].find((each) => each.raw === raw)
  if (screen === undefined) return undefined
  return opensAsIs(screen.path) ? `${screen.display} (${screen.path})` : screen.display
}

/** The first places by name, then how many more there are. */
const namedPlaces = (places: readonly string[]): string =>
  places.length <= NAMED_PLACES
    ? listWords(places)
    : `${places.slice(0, NAMED_PLACES).join(', ')} and ${String(places.length - NAMED_PLACES)} more`

/**
 * The refusal of a change to a part other places show too, which it would
 * change for them as well.
 *
 * @param tree - the whole app as it reads now.
 * @param others - where else the part shows, as positions in `tree`.
 */
export const sharedPartWords = (tree: unknown, others: readonly Pointer[]): string => {
  const parts = readAppParts(tree)
  const named = [...new Set(others.flatMap((position) => placeOf(tree, parts, position) ?? []))]
  const where = named.length === 0 ? 'other parts of the app' : namedPlaces(named)
  return `What this would change is shared with ${where}, which would change too. Nothing was changed. Ask for a new page showing it instead, or for a change to something only this page shows.`
}

const STILL = 'Nothing was changed. Any change that does not reach it can still be asked for.'

/** The refusal of a change to a file this app may read and not write, named by the person's own file name. */
export const fileNotOursWords = (file: string): string =>
  `This change reaches ${file}, which is not this app's own to change: it is kept outside its folder, shared with other apps or owned by someone else. ${STILL}`

/** The refusal of a change to a file written in a way no line of it can be changed with certainty. */
export const fileUnwritableWords = (file: string): string =>
  `This change reaches ${file}, which is written in a way no change can be made in safely. ${STILL}`
