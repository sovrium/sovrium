/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * MCP `tools/call` dispatcher for manual-trigger automations (M-8).
 *
 * Translates a JSON-RPC `tools/call` invocation of a tool whose name matches
 * `{appName}_automation_{automationName}` into a `runManualAutomation` Effect
 * program, then converts the result into the canonical MCP success / error
 * envelope.
 *
 * Sibling of `mcp-tool-call.ts` — split out to keep both files under the
 * project-wide 400-line `max-lines` rule and to mirror the conceptual
 * separation between table-record tools (CRUD against `app.tables[]`) and
 * automation tools (running a manual workflow defined in
 * `app.automations[]`).
 *
 * Error mapping mirrors the manual-trigger HTTP route in
 * `presentation/api/routes/automations/index.ts`:
 *   - `AutomationManualRoleRequired` → -32603 (operation not permitted)
 *   - `AutomationNotFound` / `AutomationNotManualTriggered` → -32601
 *   - Anything else (RegistrySeedError, runtime fault) → -32603
 *
 * The role required by the trigger is resolved by `runManualAutomation`
 * itself; we just pass the caller's account role through. Every credential
 * `/mcp` accepts names a Better Auth user, whose stored role is the one
 * matched.
 */

import { Effect } from 'effect'
import { loadPausedAutomationNames } from '@/application/use-cases/automations/paused-automation-names'
import { writeOnlyValuesOfRun } from '@/application/use-cases/automations/run/write-only-values'
import { runErrorAsSeenBy } from '@/application/use-cases/automations/run-admin-only-output'
import {
  type RunAutomationError,
  type RunAutomationResult,
} from '@/application/use-cases/automations/run-automation'
import { runManualAutomation } from '@/application/use-cases/automations/run-manual-automation'
import { lastOutputAsSeenBy } from '@/application/use-cases/automations/run-person-address-mask'
import { isAiAccessEnabled } from '@/domain/models/app/auth/ai-access'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { instanceStepReachedBy } from '@/domain/models/app/automations/ai-instance-reach-service'
import { isAutomationOperationallyEnabled } from '@/domain/models/app/automations/automation-operational-state'
import { mayStartAutomationByName } from '@/domain/models/app/automations/manual-trigger-role-service'
import { hasTriggerOfType } from '@/domain/models/app/automations/trigger-entries-service'
import { runOnDomain } from '@/infrastructure/logging/request-effect'
import {
  runWithinAnswerBudget,
  type AcceptedRun,
} from '@/presentation/api/runtime/run-within-answer-budget'
import { toolFailure, toolSuccess, type McpToolResult } from './tool-call-helpers'
import type { McpCaller } from './auth'
import type { SelfCallInheritance } from '@/application/use-cases/automations/run/step-context'
import type { App } from '@/domain/models/app'
import type { Automation } from '@/domain/models/app/automations'
import type { DomainContext } from '@/infrastructure/logging/request-effect'

interface CallEnvelope {
  readonly toolName: string
  readonly args: Record<string, unknown>
}

const AUTOMATION_INFIX = '_automation_'

/**
 * Detect whether a tool name targets a manual-trigger automation. Returns
 * the resolved {automation} when the name matches the
 * `{appName}_automation_{automationName}` pattern AND the named automation
 * has aiAccess declared AND its trigger is manual. Returns `undefined` to
 * signal "not an automation tool" — the caller falls back to the
 * table-record dispatcher.
 *
 * The aiAccess + manual-trigger preconditions mirror the discoverability
 * logic in `compileAutomationTools` so a tool name that was never
 * advertised in `tools/list` cannot be resurrected by a hand-crafted
 * `tools/call` payload.
 */
export const resolveAutomationTool = (app: App, toolName: string): Automation | undefined => {
  const prefix = `${app.name}${AUTOMATION_INFIX}`
  if (!toolName.startsWith(prefix)) return undefined
  const automationName = toolName.slice(prefix.length)
  if (automationName.length === 0) return undefined

  const automation = (app.automations ?? []).find((a) => a.name === automationName)
  if (automation === undefined) return undefined
  if (!isAiAccessEnabled(automation.aiAccess)) return undefined
  if (!hasTriggerOfType(automation, 'manual')) return undefined
  // No AI road reaches an instance step: such an automation is not a tool, whatever the decode let through.
  if (instanceStepReachedBy(app, { kind: 'automation', name: automationName }) !== undefined) {
    return undefined
  }
  return automation
}

/**
 * The role `runManualAutomation` matches against the trigger's `requiredRole`:
 * the owner's account role exactly as the records API's button route passes
 * it, not the three-tier MCP view. `caller.role` collapses a custom role to
 * `member`, which refused a custom role the trigger names and handed a role
 * ranked below `member` the `member` answer. Only the fail-closed fallback
 * caller carries no account role; it falls back to its `viewer` tier.
 */
const callerRoleForManualTrigger = (caller: McpCaller): string => caller.accountRole ?? caller.role

/**
 * Whether `tools/list` offers this tool to the caller, as far as manual
 * automations are concerned: a tool that is not an automation tool is left to
 * the other filters, and an automation tool is offered exactly when the call
 * would run it — the same role, through the same {@link mayStartAutomationByName}
 * decision `runManualAutomation` applies to a call by name.
 *
 * An automation that is off — switched off in config (`enabled: false`) or
 * paused by an operator (`pausedNames`) — is never offered: the call answers it
 * "not found", so listing it would offer a tool that cannot run. Resuming it
 * offers it again on the next `tools/list`.
 */
export const automationToolIsOffered = (
  app: App,
  toolName: string,
  caller: Readonly<McpCaller>,
  pausedNames: ReadonlySet<string> = new Set()
): boolean => {
  const automation = resolveAutomationTool(app, toolName)
  if (automation === undefined) return true
  if (!isAutomationOperationallyEnabled(automation, pausedNames)) return false
  return mayStartAutomationByName(automation, app, callerRoleForManualTrigger(caller))
}

/**
 * The automations an operator has paused, read once per `tools/list` through
 * the server's own services. A failed read counts none as paused — the call
 * still refuses a paused automation, so the list can only over-offer, never
 * run one.
 */
export const loadPausedAutomations = (domainContext: DomainContext): Promise<ReadonlySet<string>> =>
  runOnDomain(domainContext, loadPausedAutomationNames)

/**
 * Translate a `runManualAutomation` failure into the appropriate JSON-RPC
 * error code. Mirrors the HTTP-route mapping in `manualTriggerErrorResponse`
 * but emits JSON-RPC envelopes:
 *
 *   - `AutomationManualRoleRequired` → -32603 (caller authenticated but role
 *     does not satisfy the trigger gate; matches the spec's
 *     "operation not permitted" semantics)
 *   - `AutomationNotFound` / `AutomationNotManualTriggered` → -32601
 *     (defensive — should not fire here because `resolveAutomationTool`
 *     already short-circuits these cases. The dispatcher still maps them
 *     in case the schema reloaded between resolution and execution.)
 *   - `AutomationRegistrySeedError` → -32603 (DB unavailable; the
 *     run-history seed step failed before any action ran)
 */
const automationErrorToJsonRpc = (error: RunAutomationError): never => {
  if (error._tag === 'AutomationManualRoleRequired') {
    return toolFailure(
      -32_603,
      `Operation not permitted: this automation requires the '${error.required}' role`
    )
  }
  if (error._tag === 'AutomationNotFound' || error._tag === 'AutomationNotManualTriggered') {
    return toolFailure(-32_601, `Automation not found: ${error.name}`)
  }
  if (error._tag === 'AutomationRegistrySeedError') {
    return toolFailure(-32_603, `Failed to register automation: ${error.name}`)
  }
  // Defensive default — should not fire because RunAutomationError is a
  // closed union, but keeping a fallthrough avoids a TS exhaustiveness
  // hole if the union ever grows.
  return toolFailure(-32_603, 'Automation execution failed')
}

/**
 * True when the MCP caller reads every run whole: her account role is the
 * app's admin-equivalent. A caller whose account role is unknown is not one.
 */
export const mcpCallerReadsWhole = (app: App, caller: McpCaller): boolean =>
  caller.accountRole !== undefined && isAdminEquivalent(caller.accountRole, app)

/**
 * Build the success body returned in the MCP tool result. Mirrors the public
 * trigger-response body from the HTTP route (`triggerResultBody`) so callers
 * that consume both surfaces see a consistent shape:
 *   - `id` — the run identifier (correlates with `GET /api/automations/runs/:id`)
 *   - `status` — `'completed' | 'failed'` (public-facing alias for
 *     `success` / `failure`)
 *   - `output` — last action's output, omitted when no action
 *     produced output
 *   - `error` — present when the run ended in failure
 *
 * `output` is read as the HTTP trigger response reads it: whole for an
 * admin-equivalent, each expanded person's address masked for anyone else.
 */
const buildAutomationResultBody = (
  app: App,
  input: {
    readonly caller: McpCaller
    readonly automationName: string
    readonly result: RunAutomationResult
  }
) => {
  const { caller, automationName, result } = input
  const publicStatus: 'completed' | 'failed' = result.status === 'success' ? 'completed' : 'failed'
  const readsWhole = mcpCallerReadsWhole(app, caller)
  const output = lastOutputAsSeenBy(app, { automationName, readsWhole, result })
  const error = runErrorAsSeenBy(app, { automationName, readsWhole, result })
  return {
    id: result.runId,
    status: publicStatus,
    ...(output !== undefined ? { output } : {}),
    ...(error !== undefined ? { error } : {}),
  }
}

/**
 * A run that outlasts the request: its id and status, and where to read it
 * once it ends, the admin read tool or the REST address.
 */
const acceptedRunBody = (app: App, accepted: AcceptedRun) => ({
  runId: accepted.runId,
  status: accepted.status,
  message: `The run goes on in the background. Read it with ${app.name}_admin_automation_run_read or at GET /api/automations/runs/${accepted.runId}.`,
})

/**
 * The services a tool call runs on: the request's domain services, and what a
 * run an automation tool starts inherits from the run that asked, for a
 * request the app sent to itself.
 */
export interface McpCallServices {
  readonly domainContext: DomainContext
  readonly selfCall?: SelfCallInheritance | undefined
}

/**
 * Bundle the dispatcher inputs into a single record so the public entry
 * point stays under the project-wide `max-params` limit (4). Same pattern
 * as `ExecuteToolInput` in the table-record dispatcher.
 */
export interface HandleAutomationCallInput {
  readonly domainContext: DomainContext
  readonly app: App
  readonly caller: McpCaller
  readonly automation: Automation
  readonly envelope: CallEnvelope
  /**
   * A call a run of the app made to its own MCP address, in process: the run
   * it starts records the asking run as its relay, is indexed against what that
   * run had read, hands it the refs of its answer and shares its chain's
   * write-only ledger, as the trigger route's run does.
   */
  readonly selfCall?: SelfCallInheritance | undefined
}

/**
 * Public entry point. Runs the resolved automation through the same
 * application-layer program the HTTP route uses, with the runtime layer
 * providing every infrastructure dependency the action handlers need
 * (state repos, connection repos, table live, etc.).
 *
 * Always returns a 200 HTTP response carrying a JSON-RPC envelope —
 * authorization and runtime failures are surfaced as -32603 errors per
 * MCP convention.
 */
export const handleAutomationCall = async (
  input: HandleAutomationCallInput
): Promise<McpToolResult> => {
  const { app, caller, automation, envelope } = input
  // A run still queued or running when the request's budget runs out is
  // answered with its id, and goes on in the background.
  const program = runWithinAnswerBudget((progress) =>
    Effect.result(
      runManualAutomation({
        name: automation.name,
        app,
        userRole: callerRoleForManualTrigger(caller),
        triggerData: { body: envelope.args },
        byName: true,
        overMcp: true,
        ...(caller.userId !== undefined ? { userId: caller.userId } : {}),
        onPersisted: progress.persisted,
        onAdmitted: progress.admitted,
        ...(input.selfCall === undefined ? {} : { selfCall: input.selfCall }),
      }).pipe(
        // The asking chain's ledger notes every write-only value the run read, revealed ones included.
        Effect.tap((result) =>
          Effect.sync(() =>
            input.selfCall?.writeOnly?.called.record(
              writeOnlyValuesOfRun(app, automation.name, result.actions)
            )
          )
        )
      )
    )
  )

  // The services come from the set the server resolved at boot. An MCP tool
  // call has no Hono context to read them off — the SDK owns the request — so
  // the dispatcher carries the resolved context from the mount instead.
  const run = await runOnDomain(input.domainContext, program)
  if (run._tag === 'Accepted') return toolSuccess(acceptedRunBody(app, run.accepted))

  const { outcome } = run
  if (outcome._tag === 'Failure') {
    return automationErrorToJsonRpc(outcome.failure)
  }
  return toolSuccess(
    buildAutomationResultBody(app, {
      caller,
      automationName: automation.name,
      result: outcome.success,
    })
  )
}
