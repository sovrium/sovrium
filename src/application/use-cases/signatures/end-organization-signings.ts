/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What closing a customer organisation does to its signing requests still
 * open. The closing ends them in its own transaction
 * (`OrganizationLifecycleRepository.close`); this says what they end with, and
 * writes the status into each record once that is committed. A record that
 * could not be written then, or a server stopped in between, is caught up by
 * the sweep: at the next minute, or at the next start. An erasure asked for
 * before that catches it up first: a record the law keeps takes no change once
 * the erasure has begun.
 *
 * The status is an ordinary change of the record, so whatever follows the table
 * hears of it. The end itself is announced to nobody: a signature automation
 * belongs to the organisation, which has closed.
 */

import { Effect } from 'effect'
import { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { reachOfOrganization } from '@/domain/models/app/auth/organization-reach-service'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { signatureFlowNamed } from '@/domain/models/app/signatures/signature-request-service'
import { keepUntilFor, writeFlowStatus, type FlowRecordWriter } from './signature-request-effects'
import type {
  EndedSigning,
  OrganizationClosing,
} from '@/application/ports/repositories/auth/organization-lifecycle-repository'
import type { App } from '@/domain/models/app'

/** What the open requests of an organisation closed at `atMs` end with, by their flow. */
export const signingsEndedAt = (app: App, atMs: number): OrganizationClosing['signings'] => ({
  reason: 'The organisation was closed.',
  evidenceKeptUntil: (flowName) => keepUntilFor(signatureFlowNamed(app, flowName), atMs),
})

/**
 * Write `cancelled` into the record of each of `signings`, inside their
 * organisation. A request of a flow the app no longer declares has no field to
 * write.
 */
export const recordEndedSignings = Effect.fn('signatures.record-ended-signings')(function* <R>(
  writer: FlowRecordWriter<R>,
  app: App,
  {
    organizationId,
    signings,
  }: { readonly organizationId: string; readonly signings: readonly EndedSigning[] }
) {
  const inside = reachOfOrganization(app, { id: organizationId })
  yield* Effect.forEach(
    signings,
    ({ flowName, recordId }) => {
      const flow = signatureFlowNamed(app, flowName)
      return flow === undefined
        ? Effect.void
        : writeFlowStatus(writer, { app, flow, recordId }, 'cancelled')
    },
    { discard: true }
  ).pipe(withinReach(inside))
})

/**
 * Write what closings still owe: `cancelled` into the records that say their
 * request is open when the closing of their organisation ended it, in every
 * organisation or in `organizationId` alone. Nothing is asked in an app serving
 * no organisations. Answers how many were owed.
 */
export const catchUpEndedSignings = Effect.fn('signatures.catch-up-ended-signings')(function* <R>(
  writer: FlowRecordWriter<R>,
  app: App,
  organizationId?: string
) {
  if (!servesOrganizations(app)) return 0
  const owed = yield* (yield* SignatureRequestRepository).unsaidCancellations(app, organizationId)
  yield* Effect.forEach(
    Map.groupBy(owed, ({ organizationId }) => organizationId),
    ([owing, signings]) => recordEndedSignings(writer, app, { organizationId: owing, signings }),
    { discard: true }
  )
  return owed.length
})
