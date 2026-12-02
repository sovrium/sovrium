/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  MESSAGE_DERIVED_DESTINATION,
  messageDerivedDestinationError,
} from '@/domain/models/app/automations/message-taint-service'
import { signerDestinationDerived } from '@/domain/models/app/automations/signer-destination-service'
import { signatureFlowNamed } from '@/domain/models/app/signatures/signature-request-service'
import { logWarning } from '@/infrastructure/logging/logger'
import { readChainWrites } from '../run/chain-writes-record'
import { chainWritesOfRun } from './mail-chain-writes'
import type { ActionRunContext, AutomationContext } from './shared'
import type { AutomationChainWritesRepository } from '@/application/ports/repositories/automations/automation-chain-writes-repository'
import type { App } from '@/domain/models/app'

/**
 * On a mail-started run, the refusal of a `signature/send` whose signer's
 * address or phone is read from a record the chain wrote, logged without its
 * value; `undefined` on any other run, or when every signer is the app's own.
 */
export const mailSignerRefusal = (input: {
  readonly app: App
  readonly automation: AutomationContext
  readonly runContext: ActionRunContext | undefined
  readonly stepName: string
  readonly flowName: string
  readonly recordId: string
}): Effect.Effect<string | undefined, never, AutomationChainWritesRepository> =>
  Effect.gen(function* () {
    const { app, automation, runContext } = input
    if (automation.mailOrigin === undefined) return undefined
    const flow = signatureFlowNamed(app, input.flowName)
    if (flow === undefined) return undefined
    // What this run knows of its chain, and the set the chain's root keeps.
    const known = chainWritesOfRun(app, automation, runContext)
    const kept = yield* readChainWrites(automation)
    const chain = {
      written: new Set([...known.written, ...kept.keys]),
      unknown: known.unknown === true || kept.unknown,
    }
    const record = { table: flow.table, id: input.recordId }
    const derived = flow.signers.some((signer) => signerDestinationDerived(signer, record, chain))
    if (!derived) return undefined
    logWarning(
      `[inbound-email] ${automation.name}: step '${input.stepName}' refused, ${MESSAGE_DERIVED_DESTINATION}`
    )
    return messageDerivedDestinationError(input.stepName)
  }).pipe(Effect.withSpan('automations.mail-signer-refusal'))
