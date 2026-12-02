/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `comments` keys that no longer exist, and what replaces each.
 *
 * `refreshMode` asked an open thread to follow its record, which every thread
 * now does for every signed-in reader: on an event the thread re-reads its
 * list, so a comment pending moderation still reaches only moderators and its
 * author. Every value is refused, `none` included, and the sentence ends with
 * the line to delete.
 */

/** Keys removed from a `type: comments` component. */
const REMOVED_ON_COMMENTS: ReadonlyMap<string, string> = new Map([
  [
    'refreshMode',
    '`refreshMode` has been removed from `comments`: an open thread now follows its record live for every signed-in reader. Delete the `refreshMode` line.',
  ],
])

/**
 * The migration message for a removed `comments` key, or `undefined` when this
 * module has nothing to say about it.
 *
 * @param discriminant - The node's `type` literal when it has one (`comments`).
 * @param key - The property name the author wrote.
 */
export const migrationHintForRemovedCommentsKey = (
  discriminant: string | undefined,
  key: string
): string | undefined => (discriminant === 'comments' ? REMOVED_ON_COMMENTS.get(key) : undefined)

/** Every removed key, for the test that pins each message. @internal */
export const REMOVED_COMMENTS_KEYS: readonly string[] = [...REMOVED_ON_COMMENTS.keys()]
