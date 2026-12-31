/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isLinkCapacityRefusal } from './link-capacity-error'

/**
 * The refusal a record frozen by a waiting approval raises from the database,
 * when a write would change or delete it.
 *
 * The check runs in a trigger on the record's table, inside the write's own
 * statement, so every write road is held to it (the records API, batches,
 * upserts, imports, a restore, forms, automation steps, agent and MCP tools).
 * The trigger raises with this module's vocabulary and the driver classifier
 * (`driver-failure.ts`) reads it back as the `approval-lock` constraint class:
 * PostgreSQL by the SQLSTATE below, SQLite by the message its `RAISE(ABORT, …)`
 * carries, since every trigger abort there shares one code.
 */

/** The SQLSTATE the PostgreSQL trigger raises with: a code of Sovrium's own, never a built-in one. */
export const APPROVAL_LOCK_SQLSTATE = 'SV423'

/** The message every approval-lock refusal carries, on both engines. Names no value. */
export const APPROVAL_LOCK_REFUSAL =
  'record awaiting approval: it is locked until the request is decided'

/** True when `message` is an approval-lock refusal a trigger raised. */
export const isApprovalLockRefusal = (message: unknown): boolean =>
  typeof message === 'string' && message.includes(APPROVAL_LOCK_REFUSAL)

/**
 * The class of a SQLite trigger abort, read off its message (every trigger
 * abort there shares one result code): an approval lock, a link capacity, or
 * `undefined` for a trigger that is not Sovrium's.
 */
export const triggerAbortClassOf = (
  message: unknown
): 'approval-lock' | 'link-capacity' | undefined => {
  if (isApprovalLockRefusal(message)) return 'approval-lock'
  return isLinkCapacityRefusal(message) ? 'link-capacity' : undefined
}
