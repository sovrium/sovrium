/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `browser/agent` action handler — a model drives the browser towards a goal,
 * inside limits the driver holds.
 *
 * One run, in order:
 *
 * 1. **Model.** No AI provider at all fails the step with `agent_unavailable`
 *    before a browser opens.
 * 2. **Session.** The start address must be on `allowedHosts`; a browser is
 *    opened (from the stored `session` when one is named) on it.
 * 3. **Loop.** `browser/agent-loop.ts`: observe → act → observe, at most
 *    `maxSteps` actions, under the run's time limit.
 * 4. **Submission.** A gesture whose request sends data (any method but GET or
 *    HEAD, ADR-043) is held unanswered in the browser and parks the
 *    run (`browser/agent-park.ts`) unless `approveSubmit: false`; approved, the
 *    run re-enters here, takes the held browser back and releases the held
 *    requests once each — never replays them — and the agent carries on. A
 *    failure after that says first what was sent (`agent-sent.ts`).
 * 5. **End.** Done: the session is saved and the output carries `summary`,
 *    the checked `result`, the address and the trace. Failed: a screenshot
 *    (unless off), nothing saved. The browser is closed either way, unless held.
 */

import { Effect, Ref } from 'effect'
import { AiService } from '@/application/ports/services/ai-service'
import {
  BrowserDriver,
  type BrowserSendGate,
  type BrowserSession,
} from '@/application/ports/services/browser-driver'
import {
  hostOf,
  isAllowedHost,
} from '@/domain/models/app/automations/actions/browser/browser-host-service'
import { decodedHandler } from '../decoded-handler'
import { actionAttributes } from '../shared'
import { describeSend, hiddenSends, type AgentProgress } from './agent-actions'
import { agentOptionsOf, credentialValues, goalOf, type AgentOptions } from './agent-inputs'
import { resumeAgentLoop, runAgentLoop, type AgentEnd } from './agent-loop'
import { parkedAgentOf, parkSubmission, type ParkedAgent } from './agent-park'
import {
  NOTHING_SENT,
  approvedGesture,
  errorAfterSends,
  lastGestureTyped,
  type SentSoFar,
} from './agent-sent'
import { saveJar, storedSession } from './browser'
import { keepStepReading, startStepReading } from './own-app'
import {
  browserRunOptionsOf,
  pageShot,
  shotStore,
  withMaskedAddresses,
  type BrowserRunOptions,
} from './run-support'
import { BrowserAgentSettings } from './settings'
import type { StepRequirements } from '../../run/types'
import type { ActionOutcome, ActionRunContext, AutomationContext } from '../shared'
import type { ScreenshotRef } from './run-scope'

type Props = Readonly<Record<string, unknown>>

const failed = (error: string, output?: Props): ActionOutcome => ({
  status: 'failure',
  error,
  // An agent's actions are not replayed blindly: a failure is answered by a
  // person or a new run, never by the automation's retry.
  retryable: false,
  ...(output === undefined ? {} : { output }),
})

/** The step output: what later steps read as `{{steps.<name>.*}}`. Never a credential value. */
const outputOf = (
  progress: AgentProgress,
  shots: readonly ScreenshotRef[],
  extra: Props = {}
): Props => ({
  ...(progress.url === undefined ? {} : { url: progress.url }),
  steps: progress.steps,
  trace: progress.trace,
  ...(shots.length === 0 ? {} : { screenshots: shots }),
  ...extra,
})

/** What one run plays with. */
interface AgentRun {
  readonly session: BrowserSession
  readonly options: AgentOptions
  readonly base: BrowserRunOptions
  readonly automation: AutomationContext
  readonly runContext: ActionRunContext | undefined
  readonly storeShot: ReturnType<typeof shotStore>
  /** Whether a page of the session loaded anything from the app itself (`browser/own-app.ts`). */
  readonly seenOwnApp: Ref.Ref<boolean>
  readonly shots: readonly ScreenshotRef[]
  readonly stepTimeoutMs: number
  readonly runMs: number
  /** What a person approved and the browser let go, for the words of a later failure. */
  readonly sentSoFar: SentSoFar
}

/** A picture of the page, stored; none when it could not be taken or stored. */
const shoot = (run: AgentRun, name: string) =>
  Effect.gen(function* () {
    const bytes = yield* pageShot(run.session)
    if (bytes._tag === 'None') return []
    const shot = yield* run.storeShot(bytes.value, name, run.session)
    return shot === undefined ? [] : [shot]
  })

/** Park the run on the sends the browser holds, for a person to approve. */
const park = (
  run: AgentRun,
  end: Extract<AgentEnd, { readonly kind: 'submit' }>
): Effect.Effect<ActionOutcome, never, StepRequirements> =>
  Effect.gen(function* () {
    const shot = yield* shoot(run, 'confirm')
    const shots = [...run.shots, ...shot]
    // What the step read so far is kept with the run, never in its output.
    yield* keepStepReading(run.automation, run.seenOwnApp, run.session)
    const { runId } = run.automation
    if (runId === undefined) {
      yield* run.session.close
      return failed(
        errorAfterSends(
          run.sentSoFar,
          'submission_rejected: the run was not recorded, so it cannot wait for a person to approve the submission, which was not sent'
        ),
        outputOf(end.progress, shots)
      )
    }
    const parked = yield* parkSubmission({
      runId,
      runContext: run.runContext,
      trigger: run.automation.trigger,
      confidential: run.automation.confidential === true,
      session: run.session,
      goal: run.options.goal,
      held: end.held,
      sent: run.sentSoFar.sent,
    })
    const { id, name, arguments: args } = end.call
    return {
      status: 'success',
      pause: true,
      output: outputOf(end.progress, shots, {
        status: 'waiting-approval',
        held: end.held.map(describeSend),
        pendingCall: { id, name, arguments: args },
        ...(run.sentSoFar.sent.length === 0 ? {} : { sent: run.sentSoFar.sent }),
        holdMs: parked.holdMs,
      }),
    } satisfies ActionOutcome
  })

/** Settle how the loop ended: done, failed, or parked on a submission. */
const finish = (
  run: AgentRun,
  end: AgentEnd
): Effect.Effect<ActionOutcome, never, StepRequirements> =>
  Effect.gen(function* () {
    if (end.kind === 'done') {
      yield* saveJar(run.base.session, run.session)
      yield* run.session.close
      return {
        status: 'success',
        output: outputOf(end.progress, run.shots, { summary: end.summary, result: end.result }),
      } satisfies ActionOutcome
    }
    if (end.kind === 'failed') {
      const pictured = run.base.screenshots !== 'off' && end.withholdPicture !== true
      const shot = pictured ? yield* shoot(run, 'failure') : []
      yield* run.session.close
      return failed(
        errorAfterSends(run.sentSoFar, end.error),
        outputOf(end.progress, [...run.shots, ...shot])
      )
    }
    return yield* park(run, end)
  })

/** The loop's input for this run. */
const loopInput = (run: AgentRun) => ({
  session: run.session,
  ...goalOf(run.options.goal, run.runContext, run.base.stepName),
  credentials: credentialValues(run.options, run.runContext, run.base.stepName),
  credentialHosts: run.options.credentialHosts,
  output: run.options.output,
  maxSteps: run.options.maxSteps,
  submitPolicy: sendGateOf(run.options),
  stepTimeoutMs: run.stepTimeoutMs,
})

/** The session's submission gate: held for a person, unless `approveSubmit: false`. */
const sendGateOf = (options: AgentOptions): BrowserSendGate =>
  options.approveSubmit ? 'approve' : 'allow'

/** Run the loop (or carry on after a release, the model `told` what was sent) under the run's time limit. */
const play = (run: AgentRun, progress: AgentProgress, told?: string) =>
  (told === undefined
    ? runAgentLoop(loopInput(run), progress)
    : resumeAgentLoop(loopInput(run), progress, told)
  ).pipe(
    Effect.timeoutOrElse({
      duration: run.runMs,
      orElse: () =>
        Effect.succeed<AgentEnd>({
          kind: 'failed',
          code: 'step_failed',
          error: `the agent took longer than its ${String(run.runMs)} ms limit (timeouts.runMs), so the browser was closed`,
          progress,
        }),
    })
  )

/** Open a browser on the start address, or answer why it cannot be. */
const openOnStart = (base: BrowserRunOptions, options: AgentOptions, stepTimeoutMs: number) =>
  Effect.gen(function* () {
    if (!isAllowedHost(options.startUrl, base.allowedHosts)) {
      return {
        refused: `host_not_allowed: the start address ${options.startUrl} goes to ${hostOf(options.startUrl)}, which is not in allowedHosts (${base.allowedHosts.join(', ')})`,
      } as const
    }
    const driver = yield* BrowserDriver
    const stored = yield* storedSession(base.session)
    const opened = yield* Effect.result(
      driver.open({
        allowedHosts: base.allowedHosts,
        sendGate: sendGateOf(options),
        ...stored,
      })
    )
    if (opened._tag === 'Failure') return { refused: opened.failure.message } as const
    const session = opened.success
    const went = yield* Effect.result(session.goto(options.startUrl, stepTimeoutMs))
    if (went._tag === 'Failure') {
      yield* session.close
      return { refused: went.failure.message } as const
    }
    return { session, refused: undefined } as const
  })

/** Close the browser when the run ends any way other than a settled outcome. */
const closingOnDefect = <A, E, R>(session: BrowserSession, program: Effect.Effect<A, E, R>) =>
  program.pipe(Effect.onError(() => session.close))

/**
 * Release what the browser holds, then let the agent carry on — or park
 * again when the page sends more before the release settled.
 */
const releaseAndCarryOn = (run: AgentRun, parked: ParkedAgent) =>
  Effect.gen(function* () {
    const held = run.session
    const requests = parked.held.map(describeSend)
    const typed = lastGestureTyped(parked.progress.trace)
    const gesture = approvedGesture(requests, typed)
    const released = yield* Effect.result(held.releaseSends(run.stepTimeoutMs))
    if (released._tag === 'Failure') {
      return yield* finish(
        { ...run, sentSoFar: { sent: parked.sent, unsure: gesture } },
        {
          kind: 'failed',
          code: 'step_failed',
          error: yield* held.hideSecrets(released.failure.message),
          progress: parked.progress,
        }
      )
    }
    const resumed: AgentRun = { ...run, sentSoFar: { sent: [...parked.sent, gesture] } }
    const sends = yield* hiddenSends(held, yield* held.takeSends)
    // What the page sends after the release is not what the person approved: it waits again.
    if (sends.held.length > 0) {
      return yield* finish(resumed, {
        kind: 'submit',
        call: parked.pendingCall,
        held: sends.held,
        progress: parked.progress,
      })
    }
    // A credential typed into the document the person released: it is left before the model reads on.
    const left = yield* Effect.result(held.leaveTyped(true, resumed.stepTimeoutMs))
    if (left._tag === 'Failure') {
      return yield* finish(resumed, {
        kind: 'failed',
        code: left.failure.code,
        error: yield* held.hideSecrets(left.failure.message),
        progress: parked.progress,
      })
    }
    const url = yield* held.currentUrl.pipe(
      Effect.flatMap((address) => held.hideSecrets(address)),
      // effect-swallow: a page that cannot say where it is keeps the last address known; the release itself went through.
      Effect.orElseSucceed(() => parked.progress.url)
    )
    // A gesture that typed a credential: what its page sent is that page's, never told to the model.
    const told =
      left.success === 'not-typed'
        ? `Your last action is done: a person approved, and the held request(s) were sent (${requests.join(', ')}); the address is ${url ?? 'unknown'}.`
        : `Your last action is done: a person approved what the gesture typing the credential sent; ${left.success === 'left' ? 'the page was left' : 'nothing left the page, so its address was opened anew'}.`
    const progress = { ...parked.progress, ...(url === undefined ? {} : { url }) }
    return yield* finish(resumed, yield* play(resumed, progress, told))
  })

/** An approved submission: take the held browser back, release what it holds, carry on. */
const resumeParked = (run: Omit<AgentRun, 'session'>, parked: ParkedAgent) =>
  Effect.gen(function* () {
    const driver = yield* BrowserDriver
    const { runId } = run.automation
    const held = runId === undefined ? undefined : yield* driver.takeHeld(runId)
    if (held === undefined) {
      return failed(
        errorAfterSends(
          { sent: parked.sent },
          'submission_rejected: the browser held open for the approval is gone (its hold ran out, or the server restarted), so what waited for it was not sent'
        )
      )
    }
    return yield* closingOnDefect(held, releaseAndCarryOn({ ...run, session: held }, parked))
  })

/** A new run: a model to ask, a browser on the start address, the loop. */
const startFresh = (run: Omit<AgentRun, 'session'>) =>
  Effect.gen(function* () {
    const ai = yield* AiService
    if (!ai.isConfigured()) {
      return failed(
        'agent_unavailable: no AI provider is configured (AI_PROVIDER), so no model can drive the browser'
      )
    }
    const opened = yield* openOnStart(run.base, run.options, run.stepTimeoutMs)
    if (opened.refused !== undefined) return failed(opened.refused)
    const fresh: AgentRun = { ...run, session: opened.session }
    const start: AgentProgress = { steps: 0, trace: [], url: run.options.startUrl }
    return yield* closingOnDefect(
      opened.session,
      Effect.gen(function* () {
        return yield* finish(fresh, yield* play(fresh, start))
      })
    )
  })

/** `browser/agent` — let a model drive a browser towards a goal. */
export const handleBrowserAgent = decodedHandler(
  BrowserAgentSettings,
  (action, app, automation, runContext) =>
    Effect.gen(function* () {
      const base = browserRunOptionsOf(action)
      const driver = yield* BrowserDriver
      const parked = parkedAgentOf(runContext)
      const runId = automation.runId ?? globalThis.crypto.randomUUID()
      const counter = yield* Ref.make((parked?.screenshots.length ?? 0) + 1)
      // Resuming, the step starts with what it had read before its submission was held.
      const seenOwnApp = yield* startStepReading(
        automation,
        parked !== undefined,
        base.allowedHosts
      )
      const run: Omit<AgentRun, 'session'> = {
        options: agentOptionsOf(action, runContext),
        base,
        automation,
        runContext,
        storeShot: shotStore({ runId, bucket: base.bucket, automation, counter, seenOwnApp }),
        seenOwnApp,
        shots: parked?.screenshots ?? [],
        stepTimeoutMs: base.stepMs ?? driver.limits.stepTimeoutMs,
        runMs: base.runMs ?? driver.limits.runTimeoutMs,
        sentSoFar: NOTHING_SENT,
      }
      return yield* parked === undefined ? startFresh(run) : resumeParked(run, parked)
    }).pipe(
      Effect.flatMap((outcome) => withMaskedAddresses(outcome, app)),
      Effect.withSpan('automations.handle-browser-agent', { attributes: actionAttributes(action) })
    )
)
