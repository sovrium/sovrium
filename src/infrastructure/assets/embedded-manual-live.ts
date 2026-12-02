/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The manual the binary carries, for an agent's `manual.search` and
 * `manual.read` tools ([internal ref] A6).
 *
 * The section registry (`src/docs/sections`) and the payload reader
 * (`./embedded-docs`) are reached with `await import()` only, inside the
 * effect: this layer is on every server's boot path, and the registry pulls in
 * every schema the manual documents. `embedded-docs-boot.test.ts` fails a
 * static import of either. The registry is loaded once per process.
 */

import { Effect, Layer } from 'effect'
import {
  EmbeddedManual,
  EmbeddedManualReadError,
} from '@/application/ports/services/embedded-manual'
import type { ManualSection } from '@/application/ports/services/embedded-manual'

const readFailure = (cause: unknown) => new EmbeddedManualReadError({ cause })

/** The registry, once loaded; a load that failed is tried again on the next read. */
let registry: Promise<ReadonlyArray<ManualSection>> | undefined

const loadRegistry = (): Promise<ReadonlyArray<ManualSection>> => {
  registry ??= import('@/docs/sections').then(
    ({ SECTIONS }) => SECTIONS,
    (cause: unknown) => {
      registry = undefined
      throw cause
    }
  )
  return registry
}

/** The manual's sections, its fragment bodies and its Behaviour stories. */
export const EmbeddedManualLive = Layer.succeed(EmbeddedManual, {
  sections: Effect.tryPromise({ try: loadRegistry, catch: readFailure }).pipe(
    Effect.withSpan('embedded-manual.sections')
  ),
  readBody: (key) =>
    Effect.tryPromise({
      try: async () => {
        const { readEmbeddedDoc } = await import('./embedded-docs')
        return readEmbeddedDoc(key)
      },
      catch: readFailure,
    }).pipe(Effect.withSpan('embedded-manual.read-body')),
  behaviourFor: (slug) =>
    Effect.tryPromise({
      try: async () => {
        const { embeddedBehaviourFor } = await import('./embedded-docs')
        return embeddedBehaviourFor(slug)
      },
      catch: readFailure,
    }).pipe(Effect.withSpan('embedded-manual.behaviour-for')),
})
