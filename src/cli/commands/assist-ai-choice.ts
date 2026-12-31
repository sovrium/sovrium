/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The person's choice of AI, each answered in turn, after the ones before it:
 * a provider is held and checked, then `ready` names it, or an error says why
 * it may not be used; `null` drops the AI held (`assist-no-ai.ts`).
 *
 * A request runs only on the AI its check passed: the check before a request
 * hands back the hold it checked, and the request runs on that hold alone. If
 * another choice of AI landed meanwhile, the request answers `no-provider`
 * and the next message checks the new AI. A provider on this computer is
 * given no service before its check passes, then one at the address the check
 * named, never at the address kept.
 */

import { Cause, Effect, Exit } from 'effect'
import { AiService } from '@/application/ports/services/ai-service'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { logError } from '@/infrastructure/logging/logger'
import { errorWords, refusalWords } from './assist-error-words'
import { dropProvider, forgetIfMoved } from './assist-no-ai'
import {
  BuilderTurnServices,
  checkLocalEndpoint,
  localEndpointOf,
  malformedAddressOf,
  providerService,
} from './assist-provider'
import {
  endOnError,
  releaseHold,
  sendError,
  sendReady,
  type ChosenProvider,
  type Core,
  type ProviderHold,
} from './assist-session-core'
import type { AgentTurnRequirements } from '@/application/use-cases/agents/agent-runtime'
import type { AssistTurnOutcome } from '@/application/use-cases/ai/assist-turn-types'

/**
 * Give `hold` its service at the address its check named, built again when
 * that moves. A hold no longer in use by the time it is built keeps none.
 */
const callAt = async (core: Core, hold: ProviderHold, baseUrl: string): Promise<void> => {
  if (hold.service !== undefined && baseUrl === hold.calledAt) return
  const built = await providerService({ ...hold.provider, baseUrl })
  if (core.hold !== hold) {
    releaseHold({ ...hold, scope: built.scope })
    return
  }
  const previous = { ...hold }
  Object.assign(hold, { service: built.service, scope: built.scope, calledAt: baseUrl })
  releaseHold(previous)
}

/**
 * Take the person's choice and answer it once: `ready` naming it, or, for an
 * address no call may be made at or a model on this computer that fails its
 * check, an error outside any request.
 */
const onProvider = async (core: Core, provider: ChosenProvider): Promise<void> => {
  const malformed = malformedAddressOf(provider)
  const local = localEndpointOf(provider)
  const built =
    malformed === undefined && local === undefined ? await providerService(provider) : undefined
  forgetIfMoved(core, provider)
  const previous = core.hold
  const hold: ProviderHold = {
    provider,
    service: built?.service,
    scope: built?.scope,
    calledAt: undefined,
    version: undefined,
    refused: malformed?.code,
  }
  core.hold = hold
  releaseHold(previous)
  if (malformed !== undefined) {
    sendError(core, refusalWords(malformed, core.locale, provider))
    return
  }
  if (local !== undefined) {
    const check = await Effect.runPromise(checkLocalEndpoint(local.baseUrl, local.localModel))
    if (check.kind === 'refused') {
      hold.refused = check.code
      sendError(core, refusalWords(check, core.locale, provider))
      return
    }
    if (local.localModel) hold.version = check.version
    await callAt(core, hold, check.baseUrl)
  }
  sendReady(core)
}

/** Chain a choice of AI after the ones before it, so each is answered in turn. */
export const chooseProvider = (core: Core, provider: ChosenProvider | null): void => {
  core.answered = core.answered
    .then(async () => (provider === null ? dropProvider(core) : onProvider(core, provider)))
    .catch((cause: unknown) => {
      sendError(core, errorWords('internal', core.locale))
      logError('[assist] a choice of AI could not be taken', cause)
    })
}

/** A request whose AI was changed while it was being checked: the next message checks the new one. */
const changedMeanwhile = (core: Core, hold: ProviderHold, turnId: string): boolean => {
  if (core.hold === hold) return false
  endOnError(core, turnId, { kind: 'no-ai' })
  return true
}

/**
 * Whether the chosen provider may be sent the person's words now: the hold
 * its check passed, which the request then runs on, or nothing, said why.
 */
export const providerReady = async (
  core: Core,
  turnId: string
): Promise<ProviderHold | undefined> => {
  const { hold } = core
  if (hold === undefined) {
    endOnError(core, turnId, { kind: 'no-ai' })
    return undefined
  }
  const malformed = malformedAddressOf(hold.provider)
  if (malformed !== undefined) {
    endOnError(core, turnId, { kind: 'refused', check: malformed, provider: hold.provider })
    return undefined
  }
  const local = localEndpointOf(hold.provider)
  if (local === undefined) return hold
  const check = await Effect.runPromise(checkLocalEndpoint(local.baseUrl, local.localModel))
  if (changedMeanwhile(core, hold, turnId)) return undefined
  if (check.kind === 'refused') {
    hold.refused = check.code
    endOnError(core, turnId, { kind: 'refused', check, provider: hold.provider })
    return undefined
  }
  if (local.localModel) hold.version = check.version
  hold.refused = undefined
  await callAt(core, hold, check.baseUrl)
  return changedMeanwhile(core, hold, turnId) ? undefined : hold
}

/**
 * Run a request on `hold`, the AI its check passed, until it ends or pauses,
 * or until `signal` cancels it: `cancelled` then, the model call in flight
 * aborted. Nothing runs, and `undefined` comes back, when that AI is no longer
 * the one in use, when its check refused it, or when it has no service.
 */
export const runOn = async (
  core: Core,
  hold: ProviderHold,
  effect: Effect.Effect<AssistTurnOutcome, never, AiService | AgentTurnRequirements>,
  signal: AbortSignal
): Promise<AssistTurnOutcome | 'cancelled' | undefined> => {
  const { service } = hold
  if (core.hold !== hold || hold.refused !== undefined || service === undefined) return undefined
  const exit = await Effect.runPromiseExit(
    effect.pipe(
      Effect.provideService(AiService, service),
      Effect.provide(BuilderTurnServices),
      // The editor works on a config file: there is no record, so no organisation.
      withinReach(NEUTRAL_REACH)
    ),
    { signal }
  )
  if (Exit.isSuccess(exit)) return exit.value
  if (Cause.hasInterruptsOnly(exit.cause)) return 'cancelled'
  throw Cause.squash(exit.cause)
}
