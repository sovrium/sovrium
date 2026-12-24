/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { InProcessDepths } from '@/application/ports/services/app-self-dispatch'
import { isAutomationOperationallyEnabled } from '@/domain/models/app/automations/automation-operational-state'
import { triggerOfTypeOrFirst } from '@/domain/models/app/automations/trigger-entries-service'
import { dispatchAutomationOnce } from './dispatch-automation-trigger'
import { judgePress, type PressInput, type PressRefusal } from './judge-press'
import { loadPausedAutomationNames } from './paused-automation-names'
import { manualRevealOf, withCallerLedger } from './run/manual-reveal'
import { selfCallHandOver } from './run-manual-automation'
import type { TriggerData } from './resolve-trigger-data'
import type { SelfCallInheritance } from './run/step-context'
import type { ExecuteAutomationRunRequirements, RunAutomationResult } from './run-automation'
import type { AutomationPauseRepository } from '@/application/ports/repositories/automations/automation-pause-repository'
import type { PressReference } from '@/domain/models/api/automations/automations'
import type { App } from '@/domain/models/app'

type Automation = NonNullable<App['automations']>[number]

/** The one refusal: answered exactly as a name nobody declared. */
export interface PagePressedAutomationNotFound {
  readonly _tag: 'AutomationNotFound'
  readonly name: string
}

/** What a page press hands the dispatch: {@link dispatchAutomationOnce}'s input. */
export type PagePressDispatchInput = Parameters<typeof dispatchAutomationOnce>[0]

export interface RunPagePressedAutomationOptions {
  /** The automation the page gate admitted (manual, page-bound, role checked). */
  readonly automation: Automation
  readonly app: App
  readonly triggerData: TriggerData
  /** The presser's id, from the session the page gate judged; `undefined` for a visitor. */
  readonly userId: string | undefined
  /**
   * The record a row action or a record-bound button was pressed on: the
   * control's conditions are judged on it before anything runs. A press that
   * names no record is not judged by them.
   */
  readonly press?: PressReference
  /** Told the run's id once its row lands, so the press can answer with it. */
  readonly onPersisted?: (runId: string) => void
  /** Told once the run holds a slot and runs. */
  readonly onAdmitted?: (runId: string) => void
  /** Told instead of `onPersisted` when no row was recorded (`ExecuteAutomationRunInput`). */
  readonly onUnrecorded?: () => void
  /**
   * A press a request the app sent to itself asked for (`selfCallOf`): the
   * asking run as its relay, what it had read when it asked, its refs handed
   * back as this run ends, and the asking chain's write-only ledger, as the
   * trigger route hands them.
   */
  readonly selfCall?: SelfCallInheritance
}

/**
 * Who a press is started by: the signed-in presser, or a visitor who is not
 * signed in. An app without sign-in has no visitor to tell apart — its records
 * API serves every caller alike — so a press there runs as the system, and only
 * what its answer shows follows the rule of a run started by hand.
 */
const pressStarterOf = (
  app: App,
  userId: string | undefined
): Pick<PagePressDispatchInput, 'startedByHand' | 'startedAsGuest' | 'shownToPresser'> => {
  if (userId !== undefined) return { startedByHand: true }
  return app.auth === undefined
    ? { shownToPresser: true }
    : { startedByHand: true, startedAsGuest: true }
}

/** The hand-over a press a run asked for owes that run, or none. */
const handOverOf = (selfCall: SelfCallInheritance | undefined) => {
  const handOver = selfCallHandOver(selfCall)
  return Object.keys(handOver).length === 0 ? {} : { handOver }
}

/**
 * Run the automation a page button, an alert-dialog confirm or a data form
 * pressed, once the page gate admitted it.
 *
 * Three things the other roads already did, now on this one too:
 *
 *   1. the operational state is read here, once: an automation an operator
 *      paused, or one the config switches off (`enabled: false`), is refused
 *      as a name nobody declared, and nothing runs;
 *   2. a press is always started by hand. A signed-in presser is recorded as
 *      the run's hand-starter, as on the direct trigger route, so she reads her
 *      run and acts on it under the act gate. A press with no session runs as a
 *      guest: its record steps answer to the records API's rules for a visitor
 *      who is not signed in, and it records no starter (in an app without
 *      sign-in, the system's, as every caller there is alike).
 *   3. a press a request the app sent to itself asked for (an automation's
 *      HTTP step calling the app's own button address) counts its call depth
 *      from the asking run, records that run as its relay, is indexed against
 *      what that run had read, and hands it the refs of its answer, as on the
 *      trigger route: the erasure of a person reaches it.
 *
 * A press that names its record is judged first (`judge`, {@link judgePress}
 * on the real road): its control's conditions on that record decide whether it
 * runs.
 *
 * Answers `undefined` when the automation could not be seeded (see
 * {@link dispatchAutomationOnce}). Built over its dispatch so a unit test can
 * hand it a recording one; {@link runPagePressedAutomation} is the real road.
 */
export const runPagePressedAutomationWith =
  <R, J = never>(
    dispatch: (
      input: PagePressDispatchInput
    ) => Effect.Effect<RunAutomationResult | undefined, never, R>,
    judge: (
      input: Parameters<typeof judgePress>[0]
    ) => Effect.Effect<PressInput | void, PressRefusal, J> = () => Effect.void
  ) =>
  ({
    automation,
    app,
    triggerData,
    userId,
    press,
    onPersisted,
    onAdmitted,
    onUnrecorded,
    selfCall,
  }: RunPagePressedAutomationOptions): Effect.Effect<
    RunAutomationResult | undefined,
    PagePressedAutomationNotFound | PressRefusal,
    R | J | AutomationPauseRepository
  > =>
    Effect.gen(function* () {
      const pausedNames = yield* loadPausedAutomationNames
      if (!isAutomationOperationallyEnabled(automation, pausedNames)) {
        return yield* Effect.fail({ _tag: 'AutomationNotFound' as const, name: automation.name })
      }
      // A sheet footer action runs with the input the server read off the record.
      const judged =
        press === undefined
          ? undefined
          : yield* judge({ app, name: automation.name, press, userId })
      const data = judged === undefined ? triggerData : { body: judged, input: judged }
      // A press starts the manual entry; the gate admitted only an automation that has one.
      const trigger = triggerOfTypeOrFirst(automation, 'manual')
      return yield* dispatch({
        // A press a request the app sent to itself asked for is one call level deeper
        // than the asking run and keeps its place in the chain of record events.
        ...(yield* InProcessDepths),
        automation,
        trigger,
        app,
        triggerData: data,
        userId,
        ...pressStarterOf(app, userId),
        // The gate checked the declared role for this presser: she reads what the trigger
        // names; a press a run asked for shares that run's write-only ledger.
        ...withCallerLedger(manualRevealOf(trigger, userId), selfCall?.writeOnly),
        // Indexed against what the asking run had read, and handing it the refs of its answer.
        ...handOverOf(selfCall),
        ...(onPersisted === undefined ? {} : { onPersisted }),
        ...(onAdmitted === undefined ? {} : { onAdmitted }),
        ...(onUnrecorded === undefined ? {} : { onUnrecorded }),
      })
    })

/** A page press, dispatched through the shared engine loop. */
export const runPagePressedAutomation = (
  options: RunPagePressedAutomationOptions
): Effect.Effect<
  RunAutomationResult | undefined,
  PagePressedAutomationNotFound | PressRefusal,
  ExecuteAutomationRunRequirements | AutomationPauseRepository
> =>
  runPagePressedAutomationWith(
    dispatchAutomationOnce,
    judgePress
  )(options).pipe(Effect.withSpan('automations.run-page-pressed-automation'))
