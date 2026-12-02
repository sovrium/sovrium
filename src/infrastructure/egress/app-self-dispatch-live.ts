/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import { AppSelfDispatch } from '@/application/ports/services/app-self-dispatch'
import { OutboundTransportError } from '@/application/ports/services/outbound-http'
import { isOwnOrigin, ownOriginOf } from '@/domain/kernel/url/own-origin'
import { declaredBaseUrl } from '@/domain/models/process-env/server'
import {
  hasSelfRequestHandler,
  sendToSelf,
  type SelfRequestSlot,
} from '@/infrastructure/server/self-request-handler'
import { ServerState } from '@/infrastructure/server/server-state'
import { guardedFetch } from './guarded-fetch'

/** The origin in-process dispatch serves now: `BASE_URL`'s, while the server has a handler installed. */
const currentOwnOrigin = (slot: SelfRequestSlot): string | undefined =>
  hasSelfRequestHandler(slot) ? ownOriginOf(declaredBaseUrl(process.env)) : undefined

/**
 * The `AppSelfDispatch` port: the guarded egress, told that the app's own
 * origin is answered by the handler this server serves (its `ServerState`).
 *
 * Every hop of the exchange goes through `guardedFetch`: a hop to the app's
 * own origin (the first one, or a redirect back to it) is answered in
 * process, any other hop is judged and sent exactly as an `OutboundHttp`
 * request is, under the same redirect cap, deadline and body cap. The mark
 * (call depth, calling run, ledger) rides on the handler's `env`
 * (`sendToSelf`), never in a header.
 */
export const AppSelfDispatchLive = Layer.effect(
  AppSelfDispatch,
  Effect.map(ServerState, ({ selfRequest }) =>
    AppSelfDispatch.of({
      isOwnOrigin: (url) => isOwnOrigin(url, currentOwnOrigin(selfRequest)),
      send: (url, init, options) => {
        const { mark, ...limits } = options
        const ownOrigin = currentOwnOrigin(selfRequest)
        return Effect.tryPromise({
          try: () =>
            guardedFetch(url, init, {
              ...limits,
              inProcess: {
                isOwn: (hop) => isOwnOrigin(hop, ownOrigin),
                send: (hop, hopInit) => sendToSelf(selfRequest, hop, hopInit, mark),
              },
            }),
          catch: (cause) => new OutboundTransportError({ cause }),
        }).pipe(Effect.withSpan('egress.app-self-dispatch'))
      },
    })
  )
)
