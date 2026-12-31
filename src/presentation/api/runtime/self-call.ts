/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a run started by a request the app made to its own origin, in process,
 * inherits from the run that asked, read off the mark on the handler's `env`:
 * shared by every road that starts a run (the automation routes and the MCP
 * automation tools).
 */

import {
  selfDispatchMark,
  type SelfDispatchMark,
} from '@/application/ports/services/app-self-dispatch'
import { relayFrom } from '@/domain/models/app/automations/run-relay-service'
import type { Context } from 'hono'

/**
 * The write-only inheritance of a run started in process: the asking chain's
 * ledger, shared, and the values the asking run handed it, masked in its records.
 */
const inheritedWriteOnly = (
  ledger: NonNullable<SelfDispatchMark['ledger']>,
  mark: SelfDispatchMark
) => ({
  blind: false,
  called: ledger,
  ...(mark.handed === undefined ? {} : { handed: mark.handed }),
})

/**
 * What the run a request the app made to its own origin starts inherits from
 * the mark on the handler's `env` (never a header an outside caller could
 * forge): the call depth, the calling run's record-event depth, the calling
 * run as its parent, the calling chain's write-only ledger, shared as an
 * `automation:call` callee shares it, and the values the calling run handed
 * it, masked in its records. Nothing for an outside request. Read by every
 * in-process road that starts a run: a webhook, a manual start, a schedule run
 * on demand, a replay.
 */
export const selfCallOf = (c: Context, options?: { readonly answered: true }) => {
  const mark = selfDispatchMark(c.env)
  if (mark === undefined) return {}
  const runId = mark.caller?.runId
  return {
    selfCall: {
      callDepth: mark.callDepth,
      // The asking run's place in its chain of record events, kept: a record
      // this run writes counts from there (no road ever lowers it).
      recordEventDepth: mark.recordEventDepth ?? 0,
      ...(runId === undefined ? {} : { relay: relayFrom(runId, mark.caller?.through ?? 0) }),
      ...(mark.ledger === undefined ? {} : { writeOnly: inheritedWriteOnly(mark.ledger, mark) }),
      ...refsHandOverOf(mark, options !== undefined),
    },
  }
}

/**
 * What a run a request the app made to its own origin starts owes the erasure
 * index: it holds what the asking run had read when it asked; and, when the
 * asking run waits for its answer, it hands that run its refs as it ends.
 */
const refsHandOverOf = (mark: SelfDispatchMark, answered: boolean) => {
  const runId = mark.caller?.runId
  return {
    ...(mark.fedReads === undefined ? {} : { fedReads: mark.fedReads }),
    ...(runId === undefined || !answered
      ? {}
      : { handRefsTo: runId, handsRefsBack: true as const }),
  }
}
