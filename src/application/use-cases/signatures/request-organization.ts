/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where what happens to a signing request takes place, in an app serving
 * organisations: inside the organisation the request was sent in. A signer
 * holds a link and works in no organisation, and the sweep acts for none, yet
 * the record a signature is written on, its files and the automations it
 * starts are that organisation's.
 */

import { Effect } from 'effect'
import {
  SignatureRequestRepository,
  type SignatureRequestName,
} from '@/application/ports/repositories/signatures/signature-request-repository'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import {
  reachOfNobody,
  reachOfOrganization,
} from '@/domain/models/app/auth/organization-reach-service'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { logError } from '@/infrastructure/logging/logger'
import type { App } from '@/domain/models/app'

/**
 * Run `program` inside the organisation of the request `named`. A request on a
 * shared record, and one whose organisation cannot be read, reach no
 * customer's record. An app serving no organisations asks nothing.
 */
export const inRequestOrganization =
  (app: App, named: SignatureRequestName) =>
  <A, E, R>(
    program: Effect.Effect<A, E, R>
  ): Effect.Effect<A, E, R | SignatureRequestRepository | OrganizationBoundary> => {
    if (!servesOrganizations(app)) return program
    return Effect.gen(function* () {
      const id = yield* (yield* SignatureRequestRepository).organizationOf(named).pipe(
        Effect.tapCause((cause) =>
          Effect.sync(() =>
            logError('[signatures] the organisation of a request could not be read', cause)
          )
        ),
        // effect-swallow: failing closed, the request then reaches no customer's record; logged above.
        Effect.orElseSucceed(() => undefined)
      )
      return yield* program.pipe(
        withinReach(id === undefined ? reachOfNobody(app) : reachOfOrganization(app, { id }))
      )
    }).pipe(Effect.withSpan('signatures.in-request-organization'))
  }
