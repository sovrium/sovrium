/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Live `HourlySendCounts`: the counts behind the hourly ceilings on approval
 * emails, text messages, the copies of their answers respondents ask a form
 * to mail them and the access requests people make, built with the server runtime and gone with it.
 *
 * The state is built by the layer, not held by the module: the domain runtime
 * builds this layer once per server, so a run's approval email, its text
 * messages and the reminder sweep read the same counts, while a server started
 * again — or a second one booted in the same process, as the E2E harness does
 * — counts afresh, as the ceilings promise.
 */

import { Effect, Layer, Ref } from 'effect'
import {
  HourlySendCounts,
  type HeldBackWarnings,
  type SendCounts,
} from '@/application/ports/services/hourly-send-counts'

export const HourlySendCountsLive = Layer.effect(
  HourlySendCounts,
  Effect.gen(function* () {
    return HourlySendCounts.of({
      approvalEmails: yield* Ref.make<SendCounts>(new Map()),
      textMessages: yield* Ref.make<SendCounts>(new Map()),
      approvalWarnings: yield* Ref.make<HeldBackWarnings>(new Map()),
      answerCopies: yield* Ref.make<SendCounts>(new Map()),
      accessRequests: yield* Ref.make<SendCounts>(new Map()),
      inviteLinkAsks: yield* Ref.make<SendCounts>(new Map()),
    })
  })
)
