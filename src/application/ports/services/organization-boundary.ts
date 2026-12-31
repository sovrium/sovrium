/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Effect } from 'effect'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'

/**
 * Whose records a request or a run reaches, in an app serving several customer
 * organisations.
 *
 * The value is chosen ONCE, where the caller is resolved (the session of a
 * request, the origin of a run), and provided there. Every read and write of an
 * app's table requires it, so one that forgets it does not typecheck; the one
 * module that turns it into SQL is the tenant statement builder.
 */

/**
 * Whose records the current request or run reaches. Never a Layer: it differs
 * per request, so the ports reading an app's tables ask it of every caller, as
 * they would the request itself.
 *
 * @effect-leakable-service
 */
export class OrganizationBoundary extends Context.Service<
  OrganizationBoundary,
  OrganizationReach
>()('OrganizationBoundary') {}

/** Run `program` within `reach`. */
export const withinReach =
  (reach: OrganizationReach) =>
  <A, E, R>(
    program: Effect.Effect<A, E, R>
  ): Effect.Effect<A, E, Exclude<R, OrganizationBoundary>> =>
    Effect.provideService(program, OrganizationBoundary, reach)

/**
 * A port's members, each requiring the boundary: what a port reading or writing
 * an app's tables is declared as. Its live members get the limit from the layer
 * that builds them, never from their caller.
 */
export type WithinOrganization<Members> = {
  readonly [K in keyof Members]: Members[K] extends (
    ...args: infer Args
  ) => Effect.Effect<infer A, infer E, infer R>
    ? (...args: Args) => Effect.Effect<A, E, R | OrganizationBoundary>
    : Members[K]
}
