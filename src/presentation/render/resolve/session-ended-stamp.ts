/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A sign-in page opened by the redirect of a refused session — its address
 * carries `session=ended` (`session-ended-marker.ts`) — tells each of its
 * sign-in forms so (`action._sessionEnded`), and the form draws one sentence
 * saying the session ended above itself.
 *
 * A magic-link sign-in page opened by a refused link — its address carries
 * `error=INVALID_TOKEN` (`magic-link-refusal-service.ts`) — tells each of its
 * magic-link forms (`action._linkExpired`), and the form draws one fixed
 * sentence saying the link has expired. No other value of `error` stamps
 * anything, and the value itself never reaches the page.
 *
 * Runs on the tree with its references already inlined, so a sign-in form
 * placed through a template or a library block is reached like any other.
 */

import { isRefusedLinkQuery } from '@/domain/models/app/auth/magic-link-refusal-service'
import { isSessionEndedQuery } from '@/domain/models/app/auth/session-ended-marker'

type AuthAction = {
  readonly type?: unknown
  readonly method?: unknown
  readonly strategy?: unknown
}

/** The sign-in action of `node` (`login`, the default auth method), when it is a sign-in form. */
const signInActionOf = (node: object): AuthAction | undefined => {
  const { action } = node as { readonly action?: AuthAction }
  return action?.type === 'auth' && (action.method ?? 'login') === 'login' ? action : undefined
}

/** `tree` with `marker` set on the action of every sign-in form `stamps` accepts, at any depth. */
const withMarker = (
  tree: unknown,
  marker: string,
  stamps: (action: AuthAction) => boolean
): unknown => {
  if (Array.isArray(tree)) return tree.map((item) => withMarker(item, marker, stamps))
  if (typeof tree !== 'object' || tree === null) return tree
  const walked = Object.fromEntries(
    Object.entries(tree).map(([key, value]) => [
      key,
      key === 'action' ? value : withMarker(value, marker, stamps),
    ])
  )
  const action = signInActionOf(tree)
  if (action === undefined || !stamps(action)) return walked
  return { ...walked, action: { ...action, [marker]: true } }
}

/** Whether a sign-in action mails a link. */
const isMagicLink = (action: AuthAction): boolean => action.strategy === 'magicLink'

/** Stamp a page's sign-in forms when its address says the reader's session ended. */
export function stampSessionEnded<T extends { readonly components?: unknown }>(
  page: T,
  requestQuery: Readonly<Record<string, string>> | undefined
): T {
  if (!isSessionEndedQuery(requestQuery) || page.components === undefined) return page
  return { ...page, components: withMarker(page.components, '_sessionEnded', () => true) }
}

/** Stamp a page's magic-link sign-in forms when its address says a link was refused. */
export function stampLinkExpired<T extends { readonly components?: unknown }>(
  page: T,
  requestQuery: Readonly<Record<string, string>> | undefined
): T {
  if (!isRefusedLinkQuery(requestQuery) || page.components === undefined) return page
  return { ...page, components: withMarker(page.components, '_linkExpired', isMagicLink) }
}
