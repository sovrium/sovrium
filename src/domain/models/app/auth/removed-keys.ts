/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The keys removed from `auth` (its strategies, sessions and every node under
 * it), and what replaces each.
 *
 * Each entry is the pattern of the node that held the key (`auth.strategies[N]`,
 * `auth.sessions`…) and, for each key removed there, the sentence that names
 * its replacement. The decoder refuses the key as excess; this module only
 * supplies the sentence appended to that refusal.
 *
 * The three strategy keys moved a security bound and nothing else: the most
 * characters a password may have, how long a mailed sign-in link lives and how
 * long a texted code lives. Each is now one figure on every app.
 */

/** One node shape and the keys removed from it, each with its migration sentence. */
type RemovedOnNode = readonly [node: RegExp, removed: ReadonlyMap<string, string>]

/** Keys removed from `auth` or a node under it. */
const REMOVED_IN_AUTH: readonly RemovedOnNode[] = [
  [
    /^auth\.strategies\[\d+\]$/,
    new Map([
      [
        'maxPasswordLength',
        '`maxPasswordLength` has been removed from the sign-in strategies: a password may have at most 128 characters on every app. Delete the key; `minPasswordLength` still sets the fewest characters (8 or more).',
      ],
      [
        'expirationMinutes',
        '`expirationMinutes` has been removed from the sign-in strategies: a sign-in link always lives 15 minutes and is used once. Delete the key.',
      ],
      [
        'codeMinutes',
        '`codeMinutes` has been removed from the sign-in strategies: a texted code always lives 5 minutes and three tries. Delete the key.',
      ],
    ]),
  ],
]

/**
 * The migration message for a key removed from `auth`, or `undefined` when
 * this module has nothing to say about it.
 *
 * @param path - Dotted path of the NODE holding the key, e.g. `auth.strategies[0]`.
 * @param key - The property name the author wrote.
 */
export const migrationHintForRemovedAuthKey = (path: string, key: string): string | undefined =>
  REMOVED_IN_AUTH.find(([node, removed]) => node.test(path) && removed.has(key))?.[1].get(key)

/** Every removed key with its message, for the test that pins each message. @internal */
export const REMOVED_AUTH_HINTS: readonly (readonly [key: string, hint: string])[] =
  REMOVED_IN_AUTH.flatMap(([, removed]) => [...removed.entries()])
