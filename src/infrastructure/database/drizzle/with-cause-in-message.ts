/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Restore a driver's own words to an error whose wrapper hid them.
 *
 * Two callers share it: the Better Auth adapter and `sovrium migrate`, for the
 * same reason — every `catch:` in the migrator stringifies a `DrizzleQueryError`
 * whose text is `Failed query: …`, with the driver's message two `.cause` hops
 * away — and a database command reaching into the auth layer for a generic error
 * utility is a layering smell, not a dependency.
 */

/**
 * Fold a thrown error's `cause` chain into its own `message`.
 *
 * Drizzle raises `DrizzleQueryError`, whose message is only
 * `Failed query: <sql>\nparams: <params>` — the DRIVER's message
 * (`relation "auth.oauth_resource" does not exist`, `duplicate key value
 * violates unique constraint …`) lives exclusively on `.cause`.
 *
 * Better Auth tolerates several expected database conditions by matching a
 * REGEX against `err.message`. Two of those safety nets sit directly on the boot
 * path, both in `@better-auth/oauth-provider`'s `seedResources`:
 *
 *  - `MISSING_TABLE_PATTERN` (`/no such table|relation.*does not exist|…/i`) —
 *    "tables may not exist yet at plugin init; defer the seed to first access".
 *  - the unique-conflict net (`/unique|duplicate|UNIQUE/i`) — "another process
 *    inserted between our findOne and create; treat the conflict as a no-op",
 *    which is upstream's documented race-safety for concurrent seeding.
 *
 * The string they are handed on PostgreSQL never contains the driver's words, so
 * without this neither can match and the conditions they exist to absorb would
 * stop the boot. Restoring the message re-arms upstream's own handling rather
 * than reimplementing it here. `bun:sqlite` needs none of it: it raises
 * `SQLiteError` with `no such table: …` directly on `.message`.
 *
 * The boot queries `auth.oauth_resource` before the migration phase; the missing
 * table is tolerated, and the seed lands on first access as upstream intends.
 *
 * The error is augmented in place rather than replaced: `.cause`, the stack, and
 * the driver-specific fields Sovrium reads elsewhere (`errno` carries the
 * SQLSTATE on `bun:sql`) all stay exactly where the rest of the codebase expects
 * them. Appending is skipped when the message is already present, so this is
 * idempotent and never repeats a message two wrappers happen to share.
 *
 * The walk is UNBOUNDED, guarded by identity rather than by depth. With a
 * hardcoded depth, one extra wrapper between drizzle and the driver would drop
 * the driver's words, and nothing would say so. The `Set` makes a
 * self-referential or cyclic chain terminate.
 */
export const withCauseInMessage = (error: unknown): unknown => {
  if (!(error instanceof Error)) return error

  const seen = new Set<unknown>([error])
  const collect = (node: unknown, messages: readonly string[]): readonly string[] => {
    if (!(node instanceof Error) || seen.has(node)) return messages
    seen.add(node)
    const alreadyPresent =
      node.message.length === 0 ||
      error.message.includes(node.message) ||
      messages.includes(node.message)
    return collect(node.cause, alreadyPresent ? messages : [...messages, node.message])
  }

  const causes = collect(error.cause, [])

  if (causes.length > 0) {
    error.message = [error.message, ...causes].join('\n')
  }
  return error
}
