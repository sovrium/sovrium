/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { InProcessDepths } from '@/application/ports/services/app-self-dispatch'
import { organizationRolesHeldBy } from '@/application/use-cases/tables/caller-reach'
import { isAutomationOperationallyEnabled } from '@/domain/models/app/automations/automation-operational-state'
import {
  mayRunManualAutomation,
  mayStartAutomationByName,
  requiredManualTriggerRole,
} from '@/domain/models/app/automations/manual-trigger-role-service'
import { triggerOfType } from '@/domain/models/app/automations/trigger-entries-service'
import { defaultActionHandlers, type ActionHandler, type ActionKey } from './action-handlers'
import { judgePress } from './judge-press'
import { loadPausedAutomationNames } from './paused-automation-names'
import { handedSignals } from './run/follower-signals'
import { startedWithKey } from './run/key-started-run'
import { manualRevealOf, withCallerLedger } from './run/manual-reveal'
import {
  executeAutomationRun,
  resolveAutomationId,
  type ExecuteAutomationRunRequirements,
  type RunAutomationError,
  type RunAutomationResult,
} from './run-automation'
import type { TriggerData } from './resolve-trigger-data'
import type { SelfCallInheritance } from './run/step-context'
import type { AutomationPauseRepository } from '@/application/ports/repositories/automations/automation-pause-repository'
import type { PressReference } from '@/domain/models/api/automations/automations'
import type { App } from '@/domain/models/app'
import type { Trigger } from '@/domain/models/app/automations/trigger'

/**
 * Locate a manual-triggered automation by name and reject states that
 * should not produce a run (missing, operationally OFF, or non-manual trigger).
 *
 * Off (config-disabled OR operationally paused) and non-existent automations
 * all 404 to prevent enumeration, matching the convention
 * `resolveWebhookAutomation` already established.
 */
const resolveManualAutomation = (
  app: App,
  name: string,
  pausedNames: ReadonlySet<string>
): Effect.Effect<
  { readonly automation: NonNullable<App['automations']>[number]; readonly trigger: Trigger },
  RunAutomationError
> => {
  const automation = app.automations?.find((a) => a.name === name)
  if (!automation) return Effect.fail({ _tag: 'AutomationNotFound' as const, name })
  if (!isAutomationOperationallyEnabled(automation, pausedNames))
    return Effect.fail({ _tag: 'AutomationNotFound' as const, name })
  // The manual ENTRY: its own `requiredRole` gates the start, whatever the others allow.
  const trigger = triggerOfType(automation, 'manual')
  if (trigger === undefined) {
    return Effect.fail({ _tag: 'AutomationNotManualTriggered' as const, name })
  }
  return Effect.succeed({ automation, trigger })
}

/** Whether a value is a JSON object: not null, not an array. */
const isJsonObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The input a run started by name reads at `trigger.input`: the posted body
 * object — or, when the body's only key is an `input` object, that object.
 * The body itself stays at `trigger.data.body`, as posted. A trigger data that
 * already carries an input keeps it.
 */
const withInputFromBody = (triggerData: TriggerData): TriggerData => {
  const { body } = triggerData
  if (triggerData.input !== undefined || !isJsonObject(body)) return triggerData
  const keys = Object.keys(body)
  const wrapped = keys.length === 1 && keys[0] === 'input' && isJsonObject(body['input'])
  return { ...triggerData, input: wrapped ? body['input'] : body }
}

/**
 * What a hand start inherits past its role check: its starter reads the fields
 * the trigger names as stored, and a start a request the app sent to itself
 * asked for records the asking run as its relay and shares its chain's ledger.
 */
const handStartInheritance = (
  trigger: Trigger,
  start: {
    readonly userId: string | undefined
    readonly overMcp: boolean
    readonly selfCall: SelfCallInheritance | undefined
  }
) => ({
  ...selfCallHandOver(start.selfCall),
  ...withCallerLedger(
    manualRevealOf(trigger, start.userId, start.overMcp ? 'mcp' : undefined),
    start.selfCall?.writeOnly
  ),
})

/**
 * What a hand start a run asked for owes the asking run and the erasure index,
 * as a webhook started so owes it: the asking run as its relay, what it had
 * read when it asked, and its refs handed back when it waits for the answer.
 * Read by every hand start: the trigger route, the MCP tool and a page press.
 */
export const selfCallHandOver = (selfCall: SelfCallInheritance | undefined) => ({
  ...(selfCall?.relay === undefined ? {} : { relay: selfCall.relay }),
  ...(selfCall?.fedReads === undefined ? {} : { fedReads: selfCall.fedReads }),
  ...(selfCall?.handRefsTo === undefined ? {} : { handRefsTo: selfCall.handRefsTo }),
  ...(selfCall?.handsRefsBack === undefined ? {} : { handsRefsBack: selfCall.handsRefsBack }),
})

/**
 * Options bag for {@link runManualAutomation}. Mirrors the webhook entry
 * point but adds `userRole` for permission gating against the trigger's
 * `requiredRole` (default `'admin'`).
 */
export interface RunManualAutomationOptions {
  readonly name: string
  readonly app: App
  /**
   * Caller's role from the auth.users table — used to enforce the manual
   * trigger's `requiredRole` constraint. The route must call
   * `getUserRole(session.userId)` BEFORE invoking this program; passing
   * undefined means the caller is anonymous and the request will be
   * rejected unless the trigger explicitly allows that role.
   */
  readonly userRole: string | undefined
  /** Optional input payload from the manual-trigger request body. */
  readonly triggerData?: TriggerData
  readonly handlers?: ReadonlyMap<ActionKey, ActionHandler>
  readonly userId?: string
  /**
   * The caller names the automation — the direct trigger route, the MCP tool,
   * the AI chat — rather than pressing a control bound to it. A declared
   * `permissions.trigger` then narrows who may start it, on top of the role rule.
   */
  readonly byName?: boolean
  /**
   * The record a page control was pressed on (a button field): its
   * `visibleWhen` and `disabledWhen` are judged on that record after the role
   * gate, and a run that names no record — the trigger route, the MCP tool, the
   * agent chat — is not judged by them.
   */
  readonly press?: PressReference
  /** The start came from an MCP tool: a reveal's audit entry says `mcp` (else `api`). */
  readonly overMcp?: boolean
  /** Told the run's id once its `'queued'` row lands (`ExecuteAutomationRunInput.onPersisted`). */
  readonly onPersisted?: (runId: string) => void
  /** Told the run's id once it holds a slot and runs (`ExecuteAutomationRunInput.onAdmitted`). */
  readonly onAdmitted?: (runId: string) => void
  /** Told instead of `onPersisted` when no row was recorded (`ExecuteAutomationRunInput`). */
  readonly onUnrecorded?: () => void
  /**
   * A start a request the app sent to itself asked for: the asking run's
   * depths, the asking run as its relay, and the asking chain's write-only
   * ledger, as a webhook started that way inherits them.
   */
  readonly selfCall?: SelfCallInheritance
}

/**
 * Execute a manual-triggered automation by name. Distinct from the webhook
 * entry point because:
 *
 *  1. Trigger type must be `'manual'` — webhook-only automations cannot be
 *     invoked through this route (and vice versa).
 *  2. Caller must satisfy the trigger's `requiredRole` (default: `'admin'`).
 *
 * Same persistence + run-history contract as the webhook variant — both
 * funnel through `executeAutomationRun`.
 */
export const runManualAutomation = ({
  name,
  app,
  userRole,
  triggerData = {},
  handlers = defaultActionHandlers,
  userId,
  byName = false,
  press,
  overMcp = false,
  onPersisted,
  onAdmitted,
  onUnrecorded,
  selfCall,
}: RunManualAutomationOptions): Effect.Effect<
  RunAutomationResult,
  RunAutomationError,
  ExecuteAutomationRunRequirements | AutomationPauseRepository
> =>
  Effect.gen(function* () {
    // Entry point: one read of the operational pauses, threaded into the gate.
    const pausedNames = yield* loadPausedAutomationNames
    const { automation, trigger } = yield* resolveManualAutomation(app, name, pausedNames)

    // The role decision is the one `tools/list` uses to decide which manual
    // automations an MCP caller is offered, so what is listed is what runs.
    const held = yield* organizationRolesHeldBy(userId)
    const admitted = byName
      ? mayStartAutomationByName(automation, app, userRole, held)
      : mayRunManualAutomation(automation, app, userRole, held)
    if (!admitted) {
      return yield* Effect.fail({
        _tag: 'AutomationManualRoleRequired' as const,
        name,
        required: requiredManualTriggerRole(automation, app),
      } satisfies RunAutomationError)
    }

    if (press !== undefined) yield* judgePress({ app, name, press, userId })

    const automationId = yield* resolveAutomationId(name, automation)
    return yield* executeAutomationRun({
      // A start a request the app sent to itself asked for is one call level deeper
      // than the asking run and keeps its place in the chain of record events.
      ...(yield* InProcessDepths),
      name,
      automation,
      trigger,
      automationId,
      app,
      handlers,
      userId,
      ...(yield* startedWithKey(byName ? withInputFromBody(triggerData) : triggerData)),
      // A manual trigger is always a person's gesture: its record actions write as them.
      startedByHand: true,
      ...handStartInheritance(trigger, { userId, overMcp, selfCall }),
      ...handedSignals({ onPersisted, onAdmitted, onUnrecorded }),
    })
  }).pipe(Effect.withSpan('automations.run-manual-automation'))
