/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `onSuccess` keys that no longer exist, and what replaces each.
 *
 * `refetch` named the components a successful write should read again. Every
 * write now refreshes every element of the page that reads what it changed,
 * and an element fed by a `system` endpoint is read again after any write of
 * the page, so the list has nothing left to say. It is refused under every
 * `onSuccess` that offered it (a fetch action's, an automation action's, an
 * endpoint form's, an upload's), an empty list included: the removal answers
 * before any rule on the list's shape could.
 */

/** Any `onSuccess`, wherever an action, a form endpoint or an upload declares it. */
const ON_SUCCESS = /(^|\.)onSuccess$/

/** Keys removed from an `onSuccess`. */
const REMOVED_ON_SUCCESS: ReadonlyMap<string, string> = new Map([
  [
    'refetch',
    '`onSuccess.refetch` has been removed: every write now refreshes every element of the page that reads what it changed, and an element fed by a `system` endpoint is read again after any write of the page. Delete the `refetch` line; to read the whole page again, use `reload: true`.',
  ],
])

/**
 * The migration message for a removed `onSuccess` key, or `undefined` when this
 * module has nothing to say about it.
 *
 * @param path - Dotted path of the node holding the key, e.g.
 *   `pages[0].components[1].action.onSuccess`.
 * @param key - The property name the author wrote.
 */
export const migrationHintForRemovedOnSuccessKey = (
  path: string,
  key: string
): string | undefined => (ON_SUCCESS.test(path) ? REMOVED_ON_SUCCESS.get(key) : undefined)

/** Every removed key, for the test that pins each message. @internal */
export const REMOVED_ON_SUCCESS_KEYS: readonly string[] = [...REMOVED_ON_SUCCESS.keys()]
