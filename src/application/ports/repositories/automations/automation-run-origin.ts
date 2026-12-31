/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { KeptWriteMark } from '@/application/ports/services/write-context'

/**
 * The mutation id a run keeps while it may go on, with the session that sent
 * it (`write-context.ts`): a resumed segment marks its change events with it.
 * Cleared when the run ends; no read of a run shows it.
 */
interface RunWriteMark {
  readonly writeMark?: KeptWriteMark
}

/**
 * A run row's mail mark (`mail-origin-service.ts`): `origin` is `mail` for a
 * run received mail started, or one such a run started; `rootRunId` names the
 * run the message started, that run's own id on itself, which is minted before
 * its row is written (`id`). `messageRunId` names that run on every other run
 * the message led to, a replay and a failure handler's run included.
 */
export interface RunOriginColumns extends RunWriteMark {
  readonly origin?: 'mail'
  readonly rootRunId?: string
  readonly messageRunId?: string | undefined
  readonly id?: string
}

/** The mark as a stored run row reads back. */
export interface StoredRunOrigin extends RunWriteMark {
  readonly origin?: string | null
  readonly rootRunId?: string | null
  readonly messageRunId?: string | null
}
