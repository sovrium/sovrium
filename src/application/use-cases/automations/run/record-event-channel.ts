/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The record-event channel of one run.
 *
 * A record an automation step writes is a record like any other: it starts
 * the record automations of its table, exactly as the same write through the
 * records API does, and a later run can read it. What keeps a chain of such
 * writes from running away is the record-event loop rule:
 *
 *   - a loop the config SHOWS — an automation whose write re-fires its own
 *     trigger — is refused at validation (`record-loop-validation.ts`);
 *   - a cycle it cannot show — two automations re-writing each other's
 *     tables — stops here, at `MAX_RECORD_EVENT_DEPTH` (`record-event-depth.ts`): the step that
 *     would start a run one level deeper fails, naming the limit, instead of
 *     writing. Its run is failed and says why in run history.
 *
 * The dispatch runs in the BACKGROUND, like an asynchronous `automation:call`:
 * a run waiting on its own children would hold its concurrency slot while a
 * child of the same automation waited for one, which deadlocks the moment an
 * automation declares `concurrency.limit: 1`. Background is not unowned: the
 * run is tracked (`background-runs.ts`), and a shutdown finishes it or records
 * it as stopped rather than exiting under it. It waits in its record's line
 * first, as a write through the records API does: one record's writes start
 * their automations in the order they were made.
 *
 * Built by the orchestrator (`run-automation.ts`) and handed to every step.
 */

import { Effect } from 'effect'
import { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import { KeyedTurns } from '@/application/ports/services/keyed-turns'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { SYSTEM_USER_ID } from '@/domain/models/app/auth/guest-session'
import { mailOriginForChild } from '@/domain/models/app/automations/mail-origin-service'
import { logError } from '@/infrastructure/logging/logger'
import { recordLineOf, triggerRecordEventAutomations } from '../trigger-record-event'
import { keepEventChainWrite } from './chain-writes-record'
import { isRecordEventWatched as isWatched, recordEventLoopRefusal } from './record-event-depth'
import type { CommentEventChannel } from './comment-event-channel'
import type { SignatureEventChannel } from './signature-event-channel'
import type { StepContext } from './types'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'

/** One write an automation step made, as the record triggers read it. */
export interface RecordWriteEvent {
  readonly tableName: string
  readonly event: 'create' | 'update' | 'delete' | 'restore'
  readonly record: Readonly<Record<string, unknown>>
  readonly previousRecord?: Readonly<Record<string, unknown>>
}

/**
 * How a step's writes reach the record triggers.
 *
 * `refusal` answers BEFORE a write: a chain of record events started by
 * automation writes stops at a depth limit, and the step that would pass it
 * fails with the reason instead of writing — the bound on a cycle the config
 * cannot show (a visible one is refused at validation). `dispatch` starts the
 * matching automations AFTER a write, in the background.
 */
export interface RecordEventChannel {
  /** True when some record automation fires on this event in this table. */
  readonly watches: (tableName: string, event: RecordWriteEvent['event']) => boolean
  /**
   * The refusal a write meets past the depth limit. `fields` are the fields an
   * update writes: a write no record automation watches starts nothing and is
   * never refused.
   */
  readonly refusal: (
    tableName: string,
    event: RecordWriteEvent['event'],
    fields?: readonly string[]
  ) => string | undefined
  readonly dispatch: (write: RecordWriteEvent) => void
  /** `dispatch` for a step working inside one organisation: what its writes start works there too. */
  readonly dispatchWithin?: (reach: OrganizationReach) => (write: RecordWriteEvent) => void
  readonly comments?: CommentEventChannel // the same depth, for the comments a step writes
  readonly signatures?: SignatureEventChannel // the same depth, for the signing requests a step moves
}

/** What the channel reads from the run it belongs to. */
type ChannelContext = Pick<StepContext, 'app' | 'automation' | 'recordEventDepth' | 'runProgram'>

/** The mail mark the runs a marked run's write starts carry; none for an unmarked run. */
const mailOriginOfEvent = (ctx: ChannelContext) => {
  const mailOrigin = mailOriginForChild(ctx.automation.mailOrigin, ctx.automation.runId)
  return mailOrigin === undefined ? {} : { mailOrigin }
}

/**
 * Start a write's automations in the background, in the reach of the run, or in
 * that of the step that made the write when it worked inside one organisation.
 */
const dispatchIn =
  (ctx: ChannelContext, reach?: OrganizationReach) =>
  (write: RecordWriteEvent): void => {
    if (!isWatched(ctx.app, write.tableName, write.event)) return
    const program = Effect.andThen(
      // The written record joins a mail chain's set before the automations it fires read it.
      keepEventChainWrite(ctx.automation, write.tableName, write.record),
      triggerRecordEventAutomations({
        app: ctx.app,
        tableName: write.tableName,
        event: write.event,
        record: { ...write.record },
        ...(write.previousRecord === undefined
          ? {}
          : { previousRecord: { ...write.previousRecord } }),
        // No person made this write: the run it starts names the system as its user.
        requester: { id: SYSTEM_USER_ID, role: SYSTEM_USER_ID },
        ...(ctx.automation.userId === undefined ? {} : { userId: ctx.automation.userId }),
        depth: ctx.recordEventDepth + 1,
        // The mark travels with the event, never with the record.
        ...mailOriginOfEvent(ctx),
      })
    )
    const line = recordLineOf(write)
    const inLine =
      line === undefined
        ? program
        : Effect.flatMap(
            Effect.flatMap(KeyedTurns, (turns) => turns.placesInLine([line])),
            ([place]) => place?.run(program) ?? program
          )
    // eslint-disable-next-line functional/no-expression-statements -- background dispatch; see the module doc for why the step does not wait
    ctx
      .runProgram(
        AutomationFiberBridge.use((bridge) =>
          bridge.trackBackground(
            'record-event',
            reach === undefined ? inLine : inLine.pipe(withinReach(reach))
          )
        )
      )
      .then(
        () => undefined,
        (error: unknown) => {
          logError('[automation:record-event] background dispatch from a step rejected', error)
        }
      )
  }

/** Build the record-event channel for one run. */
export const buildRecordEventChannel = (ctx: ChannelContext): RecordEventChannel => ({
  watches: (tableName, event) => isWatched(ctx.app, tableName, event),
  refusal: (tableName, event, fields) =>
    recordEventLoopRefusal(ctx.app, ctx.recordEventDepth, tableName, {
      event,
      ...(fields === undefined ? {} : { fields }),
    }),
  dispatch: dispatchIn(ctx),
  dispatchWithin: (reach) => dispatchIn(ctx, reach),
})
