/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `automation:call` runtime invoker for the automation run loop.
 *
 * Extracted from `run-automation.ts` (P1.2 decomposition). Builds the
 * `context.actions.call(...)` callback threaded into every step's run
 * context — resolves the target automation, validates `inputData` against
 * the callee's `inputSchema`, enforces the recursion-depth + cycle guard,
 * and runs the callee via the injected `executeAutomationRun`.
 *
 * `executeAutomationRun` and `resolveAutomationId` live in the orchestrator
 * (`run-automation.ts`); they are injected as a `runners` parameter so this
 * module need not import the orchestrator (avoids an import cycle).
 */

import { Effect } from 'effect'
import {
  mailOriginForChild,
  type MailOrigin,
} from '@/domain/models/app/automations/mail-origin-service'
import {
  chainRootForCallee,
  type RunChainRoot,
} from '@/domain/models/app/automations/run-chain-root-service'
import { relayFrom, type RunRelay } from '@/domain/models/app/automations/run-relay-service'
import {
  triggerOfType,
  triggerOfTypeOrFirst,
} from '@/domain/models/app/automations/trigger-entries-service'
import { logError } from '@/infrastructure/logging/logger'
import { calledRunLedgers, handBackWrittenFiles, type CalledRunLedgers } from './called-run-files'
import { handedKey } from './key-started-run'
import { toApiStatus } from './run-status'
import { cryptoRandomId, isTerminalFailureStatus } from './types'
import {
  createCalledWriteOnlyValues,
  writeOnlyValuesOfRun,
  type WriteOnlyInheritance,
} from './write-only-values'
import type { RunLedgers } from './run-ledger-persistence'
import type { AutomationInvoker, RunAutomationResult, RunRequirements, StepContext } from './types'
import type { App } from '@/domain/models/app'
import type { RunReads } from '@/domain/models/app/automations/run-record-refs-service'
import type { Trigger } from '@/domain/models/app/automations/trigger'

/**
 * Orchestrator-owned run primitives injected into the `automation:call`
 * invoker so this module need not import `run-automation.ts`. Both effects
 * run inside the {@link RunRequirements} context their callers already
 * provide; `E` is left `unknown` because `resolveAutomationId` is wrapped
 * in `Effect.orElseSucceed` (its error tag is irrelevant here).
 */
export interface AutomationCallRunners {
  readonly resolveAutomationId: (
    name: string,
    automation: NonNullable<App['automations']>[number]
  ) => Effect.Effect<string, unknown, RunRequirements>
  readonly executeAutomationRun: (input: {
    readonly name: string
    readonly automation: NonNullable<App['automations']>[number]
    readonly trigger: Trigger
    readonly automationId: string
    readonly app: App
    readonly triggerData: {
      readonly input: Readonly<Record<string, unknown>>
      readonly caller: string
      readonly depth: number
      readonly chainRoot?: RunChainRoot
    }
    readonly handlers: StepContext['handlers']
    readonly userId: string | undefined
    readonly startedByHand?: boolean
    readonly startedAsGuest?: boolean
    readonly inheritedRunAs?: { readonly address: string; readonly userId: string }
    readonly callDepth: number
    readonly recordEventDepth: number
    readonly visitedAutomations: ReadonlySet<string>
    readonly relay?: RunRelay
    readonly fedReads?: RunReads
    readonly onPersisted?: (runId: string) => void
    readonly writeOnly?: WriteOnlyInheritance
    readonly ledgers?: RunLedgers
  }) => Effect.Effect<RunAutomationResult, never, RunRequirements>
}

/**
 * What a called run inherits about write-only values: blind to them when the
 * chain began with a person's gesture — a hand-started run reads as that
 * person, and so does every run it calls, however deep — and the chain's one
 * ledger of the values its called runs read.
 */
const inheritedWriteOnly = (ctx: StepContext): WriteOnlyInheritance => ({
  blind: ctx.automation.startedByHand === true || ctx.automation.writeOnly?.blind === true,
  called: ctx.automation.writeOnly?.called ?? createCalledWriteOnlyValues(),
  // What an in-process start handed the caller, masked in the callee's records too.
  ...(ctx.automation.writeOnly?.handed === undefined
    ? {}
    : { handed: ctx.automation.writeOnly.handed }),
})

/**
 * Who a called run acts as. A chain a person started by hand acts as that
 * person at every depth, in both modes: its filters, reads and writes are held
 * to their rules. A caller acting as a `runAs` account hands that account on,
 * as an account the callee acts as unless it declares its own `runAs`
 * (`run/run-as-account.ts`), never as a person who started it. A chain nobody
 * started stays the system's.
 */
const calleeActor = (
  ctx: StepContext
): {
  readonly userId: string | undefined
  readonly startedByHand?: boolean
  readonly startedAsGuest?: boolean
  readonly shownToPresser?: true
  readonly inheritedRunAs?: { readonly address: string; readonly userId: string }
} => {
  const { runAs } = ctx.automation
  if (runAs !== undefined) return { userId: undefined, inheritedRunAs: runAs }
  return {
    userId: ctx.automation.userId,
    ...(ctx.automation.startedByHand === true ? { startedByHand: true } : {}),
    ...(ctx.automation.startedAsGuest === true ? { startedAsGuest: true } : {}),
    // The called run's answer comes back in its caller's, which the presser reads.
    ...(ctx.automation.shownToPresser === true ? { shownToPresser: true } : {}),
  }
}

/**
 * Minimal `inputSchema` gate for the `automation-call` trigger: rejects
 * when a `required` key is missing/empty in the caller's inputData.
 * Property-level type checking is deliberately out of scope — a callee
 * needing richer validation should put the rule in a `code` action (same
 * stance as the webhook trigger's request-schema validator). Returns an
 * error message string, or undefined on success.
 */
const validateAgainstInputSchema = (
  inputData: Readonly<Record<string, unknown>>,
  inputSchema: Readonly<Record<string, unknown>> | undefined
): string | undefined => {
  if (inputSchema === undefined) return undefined
  const { required } = inputSchema
  if (!Array.isArray(required)) return undefined
  const missing = (required as ReadonlyArray<unknown>)
    .filter((k): k is string => typeof k === 'string')
    .filter((k) => inputData[k] === undefined || inputData[k] === null || inputData[k] === '')
  return missing.length === 0
    ? undefined
    : `inputData failed validation against the callee's inputSchema: missing required field(s) ${missing.join(', ')}`
}

/**
 * Pre-run guard for `automation:call`: resolve the target automation and
 * reject (returns an `Error`) on a missing target, a recursion-cycle, an
 * exceeded `maxDepth`, or an `inputSchema` validation failure. Returns the
 * resolved automation + the new call depth on success.
 */
const resolveCallTarget = (
  ctx: StepContext,
  name: string,
  inputData: Readonly<Record<string, unknown>>,
  maxDepth: number
):
  | {
      readonly ok: true
      readonly target: NonNullable<App['automations']>[number]
      readonly newDepth: number
    }
  | { readonly ok: false; readonly error: Error } => {
  const target = ctx.app.automations?.find((a) => a.name === name)
  if (target === undefined) {
    return {
      ok: false,
      error: new Error(`automation:call references automation '${name}' which does not exist`),
    }
  }
  if (ctx.visitedAutomations.has(name)) {
    const path = [...ctx.visitedAutomations, name].join(' → ')
    return { ok: false, error: new Error(`automation:call circular-reference detected: ${path}`) }
  }
  const newDepth = ctx.callDepth + 1
  if (newDepth > maxDepth) {
    return {
      ok: false,
      error: new Error(
        `automation:call exceeded the maximum call depth (${String(maxDepth)}) — possible infinite recursion`
      ),
    }
  }
  const triggerInputSchema = triggerOfType(target, 'automation-call')?.inputSchema as
    Readonly<Record<string, unknown>> | undefined
  const schemaError = validateAgainstInputSchema(inputData, triggerInputSchema)
  if (schemaError !== undefined) return { ok: false, error: new Error(schemaError) }
  return { ok: true, target, newDepth }
}

/**
 * What started the chain, for the called run. Its first run is recorded with the
 * data so a resume keeps it; a caller that lost its own hands on none, and the
 * called run then refuses a step judged on it. The API key that started it keeps
 * its limits.
 */
const startedBy = (ctx: StepContext) => ({
  ...chainRootArg(chainRootForCallee(ctx.automation.name, ctx.triggerData, ctx.callDepth)),
  ...handedKey(ctx.triggerData),
})

/** Build the `executeAutomationRun` Effect for a sub-automation invocation. */
const buildSubAutomationRun = (
  input: {
    readonly ctx: StepContext
    readonly target: NonNullable<App['automations']>[number]
    readonly inputData: Readonly<Record<string, unknown>>
    readonly newDepth: number
    /** How many of the caller's steps had run when it called: the relay's reach. */
    readonly stepIndex: number
    readonly onRun: ((runId: string) => void) | undefined
    /** The files the called run starts with: those its caller wrote. */
    readonly files: CalledRunLedgers
    /** On a mail-started run, the records its chain wrote so far. */
    readonly chainWrites?: { readonly keys: readonly string[]; readonly unknown: boolean }
    /** Whether the caller waits for the run: only then is it handed the run's refs. */
    readonly mode: 'sync' | 'async'
    /** What the caller had read when it called: the called run holds it, in either mode. */
    readonly fedReads: RunReads | undefined
  },
  runners: AutomationCallRunners
): Effect.Effect<RunAutomationResult, never, RunRequirements> =>
  Effect.gen(function* () {
    const { ctx, target, inputData, newDepth } = input
    const callerRunId = ctx.automation.runId
    const automationId = yield* runners.resolveAutomationId(target.name, target).pipe(
      // effect-swallow: the id only LABELS this run in the activity log; a lookup that fails must not stop the automation it was about to run, and a random id keeps the run traceable within itself.
      Effect.orElseSucceed(() => cryptoRandomId())
    )
    return yield* runners.executeAutomationRun({
      name: target.name,
      automation: target,
      // Its automation-call entry, or its first entry when it declares none.
      trigger: triggerOfTypeOrFirst(target, 'automation-call'),
      automationId,
      app: ctx.app,
      triggerData: {
        input: inputData,
        caller: ctx.automation.name,
        depth: newDepth,
        ...startedBy(ctx),
      },
      handlers: ctx.handlers,
      ...calleeActor(ctx),
      // A run a confidential run calls, at any depth and in either mode, is confidential too.
      ...(ctx.automation.confidential === true ? { confidential: true } : {}),
      // A run a mail-started run calls is mail-started too, in either mode.
      ...mailOriginArg(
        mailOriginForChild(ctx.automation.mailOrigin, callerRunId, input.chainWrites)
      ),
      callDepth: newDepth,
      // A called automation is part of the same chain of writes as its caller.
      recordEventDepth: ctx.recordEventDepth,
      visitedAutomations: ctx.visitedAutomations,
      // The called run records which run fed it, and how far that run had got:
      // what it was handed is judged by what the caller had read by then.
      ...(callerRunId === undefined ? {} : { relay: relayFrom(callerRunId, input.stepIndex) }),
      // The caller that waits keeps what the run returns: a run ending without its refs hands them on.
      ...(callerRunId === undefined || input.mode !== 'sync' ? {} : { handRefsTo: callerRunId }),
      // Indexed against what its caller had read when it called, whatever history either keeps.
      ...(input.fedReads === undefined ? {} : { fedReads: input.fedReads }),
      ...(input.onRun === undefined ? {} : { onPersisted: input.onRun }),
      writeOnly: inheritedWriteOnly(ctx),
      // The temporary files its caller wrote are the called run's own too.
      ledgers: input.files.ledgers,
    })
  })

/**
 * The failure a call rejects with: the callee's own error, carrying the error
 * a reader who does not read every run is shown instead when the callee has
 * one (`RunAutomationResult.clientError`), so the call step reads as it does.
 */
const calledRunFailure = (message: string, result: RunAutomationResult): Readonly<Error> =>
  result.clientError === undefined
    ? new Error(message)
    : Object.assign(new Error(message), { clientError: result.clientError })

/**
 * Build the `automation:call` runtime callback threaded into every step's
 * run context. Resolves the target automation, validates the caller's
 * inputData against the target's `inputSchema`, enforces the recursion
 * depth + cycle guard, runs the target through `executeAutomationRun`
 * with `{ trigger: { input, caller, depth } }`, and resolves with the
 * callee's `automation:return` payload wrapped as `{ result }`.
 *
 * `mode: 'async'` fires the callee fire-and-forget and resolves with
 * `{ result: {} }`. Rejections surface as a failed `automation:call` step.
 */
export const buildAutomationInvoker =
  (runners: AutomationCallRunners) =>
  (ctx: StepContext, stepIndex: number): AutomationInvoker => {
    return ({ name, inputData, mode, maxDepth, onRun, chainWrites, fedReads }) => {
      const resolved = resolveCallTarget(ctx, name, inputData, maxDepth)
      if (!resolved.ok) return Promise.reject(resolved.error)
      const files = calledRunLedgers(ctx.automation.writtenFiles)
      const subRun = buildSubAutomationRun(
        {
          ctx,
          target: resolved.target,
          inputData,
          newDepth: resolved.newDepth,
          stepIndex,
          onRun,
          files,
          ...(chainWrites === undefined ? {} : { chainWrites }),
          mode,
          fedReads,
        },
        runners
      )
      if (mode === 'async') {
        // Fire-and-forget. The caller already got `{ result: {} }`; surface a
        // log line if the background run rejects so operators can detect it.
        // eslint-disable-next-line functional/no-expression-statements -- fire-and-forget background logging (promise result intentionally discarded)
        ctx.runProgram(subRun).then(
          () => undefined,
          (err) => {
            logError('[automation] async automation:call run rejected', err)
          }
        )
        return Promise.resolve({ result: {} })
      }
      return ctx.runProgram(subRun).then((result) => {
        // The caller waited: the files the called run wrote are its own from now on.
        // The ledger records which files the chain wrote, not whether the run succeeded: a failed
        // callee's files and moves are real, and withholding them would orphan files and stale keys.
        handBackWrittenFiles(ctx.automation.writtenFiles, files)
        // What the callee read travels back in whatever it returns, under any
        // name: the caller's history masks it like a value it read itself.
        // eslint-disable-next-line functional/no-expression-statements -- the chain's ledger (`write-only-values.ts`)
        ctx.automation.writeOnly?.called.record(writeOnlyValuesOfRun(ctx.app, name, result.actions))
        // A callee that failed, used up its retries, timed out or was cancelled
        // did not do its work: the call fails, and with it the caller unless
        // the call step is marked `continueOnError`.
        if (isTerminalFailureStatus(result.status)) {
          const ending = toApiStatus(result.status).replace('-', ' ')
          // eslint-disable-next-line functional/no-throw-statements -- inside .then; throw-as-rejection is the unicorn-preferred form
          throw calledRunFailure(result.error ?? `called automation '${name}' ${ending}`, result)
        }
        return { result: result.returnData ?? {} }
      })
    }
  }

/** The `chainRoot` key of a called run's data; none when the caller could not establish one. */
const chainRootArg = (
  chainRoot: RunChainRoot | undefined
): { readonly chainRoot?: RunChainRoot } => (chainRoot === undefined ? {} : { chainRoot })

/** The `mailOrigin` argument of a run a marked run starts; none for an unmarked one. */
const mailOriginArg = (mailOrigin: MailOrigin | undefined): { readonly mailOrigin?: MailOrigin } =>
  mailOrigin === undefined ? {} : { mailOrigin }
