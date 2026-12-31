/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Effect, Layer, Tracer } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { SignaturePads, SignaturePadsReadError } from '@/application/ports/services/signature-pads'
import { pageDataReaderFor } from '@/presentation/render/page/page-data-reader'
import { statementsDrawnFor } from '@/presentation/render/page/record-pad-statements'
import { pageDataSourceDb } from './page-data-source-layer'
import { reachOfRender, renderingIn, splitCallerReaders } from './page-renderer-layer'

/**
 * `SignaturePads` over the page's own renderer: the readers, the environment
 * and the reach a page is drawn with. Every read is live: a signature is judged
 * on the records as they stand, never on an answer the server kept.
 */
export const SignaturePadsLive = Layer.effect(
  SignaturePads,
  Effect.gen(function* () {
    const services = Context.omit(Tracer.ParentSpan)(yield* Effect.context<never>())
    const dbWithin = yield* pageDataSourceDb(Effect.runPromiseWith(services))
    const inEnv = renderingIn(yield* ProcessEnv)
    return {
      statementsDrawn: ({ app, page, signed, reader }) =>
        Effect.tryPromise({
          try: () =>
            inEnv(() => {
              const reach = reachOfRender(app, reader)
              const { context, callerDb } = splitCallerReaders(dbWithin(reach), reader)
              // Her session comes overlaid with her assignment roles already.
              const db = pageDataReaderFor(callerDb, app, async () => reader.session)
              return statementsDrawnFor({ app, page, signed, db, context })
            }),
          catch: (cause) => new SignaturePadsReadError({ cause }),
        }),
    }
  })
)
