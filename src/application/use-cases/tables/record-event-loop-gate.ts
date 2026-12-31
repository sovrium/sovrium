/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A write an automation sent to the app's own address is an automation write.
 *
 * A request an automation run sent to the app's own origin is answered in
 * process, carrying the asking run's record-event depth on its mark; the
 * server hands it to the request's program as `InProcessDepths`. Every write
 * road reads it while the request is handled: past the limit a write some
 * record automation would answer is refused BEFORE it is written (the sentence
 * a `record` step gets), and below it the automations the write starts run one
 * level deeper than the run that asked. A request from outside the process has
 * no depths, whatever it sends: it is a person's write, at depth 0.
 */

import { Effect } from 'effect'
import { InProcessDepths } from '@/application/ports/services/app-self-dispatch'
import {
  commentLoopRefusal,
  multiEventLoopRefusal,
  type RecordEventCandidate,
} from '@/application/use-cases/automations/run/record-event-depth'
import { RecordEventDepthLimitError } from '@/domain/errors'
import type { App } from '@/domain/models/app'

/** Fail with the refusal, when there is one. */
const refuseWith = (refusal: string | undefined) =>
  refusal === undefined ? Effect.void : Effect.fail(new RecordEventDepthLimitError(refusal))

/**
 * Refuse, before it is written, a write into `tableName` that would start a
 * record automation past the depth limit. A multi-row write names its
 * candidate events and is refused whole. Succeeds for an outside request and
 * for a write nothing watches.
 */
export const refuseRecordEventLoop = (
  app: App,
  tableName: string,
  candidates: readonly RecordEventCandidate[]
): Effect.Effect<void, RecordEventDepthLimitError> =>
  Effect.gen(function* () {
    const depths = yield* InProcessDepths
    if (depths === undefined) return
    yield* refuseWith(multiEventLoopRefusal(app, depths.recordEventDepth, tableName, candidates))
  }).pipe(Effect.withSpan('tables.refuse-record-event-loop', { attributes: { tableName } }))

/**
 * Refuse, before it is posted, a comment on `tableName` that would start a
 * comment automation past the depth limit.
 */
export const refuseCommentLoop = (
  app: App,
  tableName: string
): Effect.Effect<void, RecordEventDepthLimitError> =>
  Effect.gen(function* () {
    const depths = yield* InProcessDepths
    if (depths === undefined) return
    yield* refuseWith(commentLoopRefusal(app, depths.recordEventDepth, tableName))
  }).pipe(Effect.withSpan('tables.refuse-comment-loop', { attributes: { tableName } }))

/** The update fields of every row, once each: an update is watched when one of them may be. */
export const fieldsOfRows = (
  rows: readonly Readonly<Record<string, unknown>>[]
): readonly string[] => [...new Set(rows.flatMap((row) => Object.keys(row)))]
