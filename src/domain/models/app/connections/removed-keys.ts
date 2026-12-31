/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The keys removed from a connection (`connections[]` and every node under
 * it), and what replaces each.
 *
 * Each entry is the pattern of the node that held the key (`connections[N]`,
 * `connections[N].props`…) and, for each key removed there, the sentence that
 * names its replacement. The decoder refuses the key as excess; this module
 * only supplies the sentence appended to that refusal.
 *
 * `props._test` (`seedExpired`, `seedExpiredFor`) was a test-only switch the
 * running server never read; the test harness now seeds expired tokens from
 * its own boot option, so the config has nothing to carry.
 *
 * `props.pool` (`max`, `idleTimeoutSeconds`) on a `postgres` or `mysql`
 * connection tuned how many connections the engine holds to an outside
 * database; the engine now holds at most 5 and closes one idle for 30 s.
 *
 * `props.statementTimeoutMs` on the same connections bounded one statement;
 * the bound is now the operator's `SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS`.
 */

/** One node shape and the keys removed from it, each with its migration sentence. */
type RemovedOnNode = readonly [node: RegExp, removed: ReadonlyMap<string, string>]

/** The `props` node of one connection. */
const CONNECTION_PROPS_PATH = /^connections\[\d+\]\.props$/

/** Keys removed from `connections` or a node under it. */
const REMOVED_IN_CONNECTIONS: readonly RemovedOnNode[] = [
  [
    CONNECTION_PROPS_PATH,
    new Map([
      [
        '_test',
        '`_test` has been removed from connection `props`: it was a test-only switch with no effect on a running app. Delete the key; nothing replaces it in the config.',
      ],
      [
        'pool',
        '`pool` (`max`, `idleTimeoutSeconds`) has been removed from connection `props`: the engine sizes the pool itself, holding at most 5 connections to an outside database and closing one idle for 30 seconds. Delete the key.',
      ],
      [
        'statementTimeoutMs',
        '`statementTimeoutMs` has been removed from connection `props`: set `SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS` on the server, which bounds every statement on an outside database (10000 when unset, at most 60000). Delete the key.',
      ],
    ]),
  ],
]

/**
 * The migration message for a key removed from `connections`, or `undefined` when
 * this module has nothing to say about it.
 *
 * @param path - Dotted path of the NODE holding the key, e.g. `connections[0].props`.
 * @param key - The property name the author wrote.
 */
export const migrationHintForRemovedConnectionsKey = (
  path: string,
  key: string
): string | undefined =>
  REMOVED_IN_CONNECTIONS.find(([node, removed]) => node.test(path) && removed.has(key))?.[1].get(
    key
  )

/** Every removed key with its message, for the test that pins each message. @internal */
export const REMOVED_CONNECTIONS_HINTS: readonly (readonly [key: string, hint: string])[] =
  REMOVED_IN_CONNECTIONS.flatMap(([, removed]) => [...removed.entries()])
