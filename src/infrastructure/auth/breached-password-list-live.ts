/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import { BreachedPasswordList } from '@/application/ports/services/breached-password-list'
import { SecurityEventPublisher } from '@/infrastructure/telemetry/security-events/security-event-stream'
import { reportBreachedPassword } from './breached-password-event'
import { breachFileRefusal, breachedPasswordCheckOf } from './breached-password-list'

/** Live `BreachedPasswordList`: the bounded file bisection and the range lookup. */
export const BreachedPasswordListLive = Layer.succeed(
  BreachedPasswordList,
  BreachedPasswordList.of({
    fileRefusal: (env) =>
      // effect-promise: total -- breachFileRefusal catches every read failure and answers it as a refusal sentence
      Effect.promise(() => breachFileRefusal(env)),
    check: (env, password) =>
      // effect-promise: total -- lookUpPassword catches every lookup failure and answers it as `unavailable`
      Effect.promise(() => breachedPasswordCheckOf(env)(password)),
    reportBreached: (userId) =>
      Effect.map(SecurityEventPublisher, (publisher) => reportBreachedPassword(publisher, userId)),
  })
)
