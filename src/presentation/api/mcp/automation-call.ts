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
 *   - `AutomationManualRoleRequired` / `AutomationNotFound` /
 *     `AutomationNotManualTriggered` → -32601 `Tool not found`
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
import { organizationRolesHeldBy } from '@/application/use-cases/tables/caller-reach'
import {
  buildAutomationToolName,
  servedEngineToolName,
} from '@/domain/models/app/auth/mcp-tool-name-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { hasTriggerOfType } from '@/domain/models/app/automations/trigger-entries-service'
import { runOnDomain } from '@/infrastructure/logging/request-effect'
import { automationToolIsOfferedTo } from '@/presentation/api/runtime/automation-tool-authority'
import {
  runWithinAnswerBudget,
  type AcceptedRun,
} from '@/presentation/api/runtime/run-within-answer-budget'
import { toolFailure, toolNotFound, toolSuccess, type McpToolResult } from './tool-call-helpers'
import type { McpCaller } from './auth'
import type { SelfCallInheritance } from '@/application/use-cases/automations/run/step-context'
import type { App } from '@/domain/models/app'
import type { Automation } from '@/domain/models/app/automations'
import type { RequestContext } from '@/infrastructure/logging/request-effect'

interface CallEnvelope {
  readonly toolName: string
  readonly args: Record<string, unknown>
}

/**
 * Detect whether a tool name targets an automation with a manual trigger.
 * Returns the resolved {automation} when the name is
 * `{appName}_automation_{automationName}` for one of them, or `undefined` to
 * signal "not an automation tool" — the caller falls back to the table-record
 * dispatcher. Who may RUN it is the trigger's own decision
 * ({@link automationToolIsOffered}, `runManualAutomation`).
 *
 * The manual-trigger precondition mirrors `compileAutomationTools`, so a tool
 * name that was never compiled cannot be resurrected by a hand-crafted
 * `tools/call` payload.
 */
export const resolveAutomationTool = (app: App, toolName: string): Automation | undefined =>
  (app.automations ?? []).find(
    (automation) =>
      buildAutomationToolName(app.name, automation.name) === toolName &&
      hasTriggerOfType(automation, 'manual')
  )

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
 * What `tools/list` reads once before it judges the automations: those an
 * operator has paused, and the roles the caller holds inside the organisation
 * her credential works in, which a trigger may ask for.
 */
export interface AutomationStanding {
  readonly pausedNames: ReadonlySet<string>
  readonly held?: readonly string[]
}

const NOTHING_PAUSED: AutomationStanding = { pausedNames: new Set() }

/**
 * Whether `tools/list` offers this tool to the caller, as far as manual
 * automations are concerned: a tool that is not an automation tool is left to
 * the other filters, and an automation tool is offered exactly when the call
 * would run it — the same role, through the same `mayStartAutomationByName`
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
  { pausedNames, held }: AutomationStanding = NOTHING_PAUSED
): boolean => {
  const automation = resolveAutomationTool(app, toolName)
  if (automation === undefined) return true
  // The one judgement the consent screen and connected apps name an automation by, too.
  const asker = { role: callerRoleForManualTrigger(caller), held }
  return automationToolIsOfferedTo(app, automation, asker, pausedNames)
}

/**
 * The {@link AutomationStanding} of `caller`, read once per `tools/list` on the
 * services of her request. A failed read of the pauses counts none as paused — the call
 * still refuses a paused automation, so the list can only over-offer, never
 * run one.
 */
export const loadAutomationStanding = (
  domainContext: RequestContext,
  caller: Pick<McpCaller, 'userId'>
): Promise<AutomationStanding> =>
  runOnDomain(
    domainContext,
    Effect.all({
      pausedNames: loadPausedAutomationNames,
      held: organizationRolesHeldBy(caller.userId),
    })
  )

/**
 * Translate a `runManualAutomation` failure into the appropriate JSON-RPC
 * error code. Mirrors the HTTP-route mapping in `manualTriggerErrorResponse`
 * but emits JSON-RPC envelopes:
 *
 *   - `AutomationManualRoleRequired`, `AutomationNotFound` and
 *     `AutomationNotManualTriggered` → -32601 `Tool not found: <tool>`, the
 *     answer to a tool the server does not have. The trigger route answers
 *     all three 404, as for an unknown name. A paused or disabled automation
 *     raises `AutomationNotFound` before its role is read, so one answer for
 *     the three keeps the order of those checks from showing, to every caller.
 *   - `AutomationRegistrySeedError` → -32603 (DB unavailable; the
 *     run-history seed step failed before any action ran)
 */
const automationErrorToJsonRpc = (error: RunAutomationError, toolName: string): never => {
  if (
    error._tag === 'AutomationManualRoleRequired' ||
    error._tag === 'AutomationNotFound' ||
    error._tag === 'AutomationNotManualTriggered'
  ) {
    return toolNotFound(toolName)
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
 * app's admin-equivalent, and the app does not hold her for a passkey
 * (`McpCaller.heldForPasskey`). A caller whose account role is unknown is not
 * one.
 */
export const mcpCallerReadsWhole = (app: App, caller: McpCaller): boolean =>
  caller.heldForPasskey !== true &&
  caller.accountRole !== undefined &&
  isAdminEquivalent(caller.accountRole, app)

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
  message: `The run goes on in the background. Read it with ${servedEngineToolName(`${app.name}_admin_automation_run_read`)} or at GET /api/automations/runs/${accepted.runId}.`,
})

/**
 * The services a tool call runs on: the request's domain services, and what a
 * run an automation tool starts inherits from the run that asked, for a
 * request the app sent to itself.
 */
export interface McpCallServices {
  readonly domainContext: RequestContext
  readonly selfCall?: SelfCallInheritance | undefined
  /** Told the passwords the run carried, once it ended: the call ledger keeps none. */
  readonly noteCarried?: ((passwords: ReadonlySet<string> | undefined) => void) | undefined
}

/**
 * Bundle the dispatcher inputs into a single record so the public entry
 * point stays under the project-wide `max-params` limit (4). Same pattern
 * as `ExecuteToolInput` in the table-record dispatcher.
 */
export interface HandleAutomationCallInput extends Pick<McpCallServices, 'noteCarried'> {
  readonly domainContext: RequestContext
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
        onUnrecorded: progress.unrecorded,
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
  // A run that could not be recorded never started, and no id would open it.
  if (run._tag === 'Unrecorded') return toolFailure(-32_603, 'Automation execution failed')

  const { outcome } = run
  if (outcome._tag === 'Failure') {
    return automationErrorToJsonRpc(outcome.failure, envelope.toolName)
  }
  input.noteCarried?.(outcome.success.carriedPasswords)
  return toolSuccess(
    buildAutomationResultBody(app, {
      caller,
      automationName: automation.name,
      result: outcome.success,
    })
  )
}
