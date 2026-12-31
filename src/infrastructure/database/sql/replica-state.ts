/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { logWarning } from '@/infrastructure/logging/logger'
import { forgetCheckConnection, type ReplicaClient } from './replica-health-check'
import type { ReaderSetting } from './replica-health'
import type { SQL } from 'bun'

/**
 * What the replica routing (`replica-pool.ts`) knows of one read replica, and
 * how a replica is left out: marked down until a probe finds it answering,
 * and its pool closed when that pool went unanswered.
 */

/** One read replica, as the routing knows it. */
export interface ReplicaState {
  /** 1-based position in `DATABASE_READ_REPLICA_URLS`, the only way a log names it. */
  readonly position: number
  readonly url: string
  /** `DATABASE_REPLICA_MAX_LAG_SECONDS`, which a health check applies (its default when absent). */
  readonly maxLagSeconds?: number
  /** Built by the first probe, once the replica was seen to accept startup parameters or not. */
  client: SQL | undefined
  /** Left out: until its first probe, and after a failure until a probe finds it answering. */
  down: boolean
  probed: boolean
  checkedAt: number
  probing: boolean
  /** The setting its last health check found otherwise than the replica rule reads under, said once. */
  refusedSetting?: ReaderSetting
}

/** Leave the replica out until a probe finds it answering, warning once. */
export const markDown = (replica: ReplicaState, cause: unknown): void => {
  if (!replica.down || !replica.probed) {
    logWarning(
      `[database] read replica ${String(replica.position)} does not answer; its reads go to the primary until it answers again`,
      { reason: String(cause) }
    )
  }
  replica.down = true
  replica.probed = true
  replica.checkedAt = Date.now()
}

/**
 * Close `client`, a pool of the replica, at once: every read still waiting on
 * it is released (its connections are dropped, not drained). The replica's
 * current pool is cleared only when it is that pool, so a newer one a probe
 * opened since stays open and in use; the next probe opens a new one. Never
 * rejects.
 */
const closePool = (replica: ReplicaState, client: ReplicaClient | undefined): void => {
  if (client === undefined) return
  if (replica.client === client) replica.client = undefined
  forgetCheckConnection(client)
  client.close({ timeout: 0 }).catch((cause: unknown) =>
    logWarning(`[database] read replica ${String(replica.position)} did not close cleanly`, {
      reason: String(cause),
    })
  )
}

/**
 * Whether `client`, a pool a read or a probe used, is still the replica's
 * current one (or no pool has replaced it since): only then does what
 * happened on it say anything of the replica. A newer pool a probe opened
 * since was found answering after it.
 */
export const isCurrentPool = (replica: ReplicaState, client: ReplicaClient | undefined): boolean =>
  client === undefined || replica.client === undefined || replica.client === client

/**
 * Close the pool that went unanswered, and leave the replica out when that
 * pool is still its current one: a late read on a pool already replaced
 * leaves the replica in rotation on its new pool.
 */
export const leaveOutSilent = (
  replica: ReplicaState,
  client: ReplicaClient | undefined,
  cause: string
): void => {
  if (isCurrentPool(replica, client)) markDown(replica, cause)
  closePool(replica, client)
}
