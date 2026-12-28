/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The best-effort run policy for the AI agent-approval DB mirror.
 *
 * It owns that policy: `mirrorBestEffort` logs and DISCARDS any failure to write
 * what an approved call did once it ran, so a DB write error never breaks the agent
 * runtime. The decision itself is not written through here (`rowTakesDecision`).
 */

import { Effect } from 'effect'
import { mirrorRecordOf } from '@/application/use-cases/agents/approval'
import { logError } from '@/infrastructure/logging/logger'
import type {
  ApprovalMirrorRecord,
  ApprovalRepository,
} from '@/application/ports/repositories/ai/approval-repository'
import type { ApprovalRecord } from '@/domain/models/app/agents/approval-record-service'

/**
 * Map the presentation in-memory `ApprovalRecord` onto the port-level
 * `ApprovalMirrorRecord` — exactly the fields the DB write needs. Keeps the
 * application/port layer free of the presentation `ApprovalRecord` type.
 */
export const toMirrorRecord = (record: Readonly<ApprovalRecord>): ApprovalMirrorRecord =>
  mirrorRecordOf(record)

const logMirrorCause = (message: string) =>
  Effect.tapCause((cause) =>
    Effect.sync(() => {
      logError(message, cause)
    })
  )

/**
 * A mirror effect, best-effort: a DB failure is logged and discarded so the
 * agent runtime is never affected.
 */
export const mirrorBestEffort = (
  program: Effect.Effect<void, unknown, ApprovalRepository>
): Effect.Effect<void, never, ApprovalRepository> =>
  // effect-swallow: the in-memory store is authoritative; the mirror is only its readback.
  program.pipe(
    logMirrorCause('[agents] approval mirror write failed'),
    Effect.result,
    Effect.asVoid
  )
