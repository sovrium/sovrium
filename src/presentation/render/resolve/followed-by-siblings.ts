/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Components a resolved node draws AFTER itself, as its siblings.
 *
 * A pass resolving one node returns one node, but a node can owe the page
 * something that is not its own: a list reading one record draws it by its row
 * or item template, and the favourite star for that record belongs beside the
 * list, never among its items (the template is copied per row, and the list's
 * text is its template's text). So the resolver carries those siblings on the
 * node under {@link FOLLOWED_BY}, and every list of resolved components spreads
 * them in right after the node ({@link spreadFollowers}), the marker removed.
 */

import { componentFields } from './component-rewrite'
import type { Component } from '@/domain/models/app/pages/components'

/** The key carrying a node's trailing siblings from the resolver to its parent list. */
const FOLLOWED_BY = '_followedBy'

/** The patch carrying `followers` on a node; empty when there are none. */
export const followedBy = (
  followers: readonly Component[]
): Readonly<Record<string, readonly Component[]>> =>
  followers.length === 0 ? {} : { [FOLLOWED_BY]: followers }

const followersOf = (entry: unknown): readonly Component[] | undefined => {
  if (typeof entry !== 'object' || entry === null || !(FOLLOWED_BY in entry)) return undefined
  const followers = entry[FOLLOWED_BY]
  return Array.isArray(followers) ? (followers as readonly Component[]) : undefined
}

/**
 * `entries` with each node's trailing siblings spread in right after it, and
 * the marker removed. A list holding none comes back by reference.
 */
export const spreadFollowers = <T>(entries: readonly T[]): readonly T[] => {
  if (!entries.some((entry) => followersOf(entry) !== undefined)) return entries
  return entries.flatMap((entry) => {
    const followers = followersOf(entry)
    if (followers === undefined || typeof entry !== 'object' || entry === null) return [entry]
    const { [FOLLOWED_BY]: _dropped, ...node } = componentFields(entry)
    return [node as T, ...(followers as readonly T[])]
  })
}
