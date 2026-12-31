/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context } from 'effect'
import type { Effect } from 'effect'

/**
 * The pace AI-field refinements reach the provider at, per app, on this server.
 *
 * Both engines funnel through the one refinement worker, and neither waits for
 * the previous refinement, so a bulk write of a thousand rows would open a
 * thousand provider calls at once. The worker runs each provider call through
 * {@link RefinementPacing} instead: a bounded number in flight, and on a
 * metered provider a bounded number started per window, of which the rows one
 * signed-in person wrote take at most their share. Over any bound the call
 * waits; it is never dropped.
 *
 * The bounds are held by the server that runs the refinement, one set per
 * server, and read the budget from the environment the caller hands in.
 */
export class RefinementPacing extends Context.Service<
  RefinementPacing,
  {
    /**
     * Run `call` within its requester's share and the app's pace: the
     * requester's window slot first (holding no in-flight permit while it
     * waits), then one of the app's in-flight permits, then the app's window
     * slot, taken by a call about to start. A call with no requester counts
     * against the app's budget only.
     */
    readonly pace: <A, E, R>(
      appId: string,
      env: Readonly<Record<string, string | undefined>>,
      call: Effect.Effect<A, E, R>,
      options?: { readonly requesterId?: string | undefined }
    ) => Effect.Effect<A, E, R>
  }
>()('RefinementPacing') {}
