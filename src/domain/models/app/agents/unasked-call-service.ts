/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The waiting calls nobody is known to have asked for.
 *
 * A call an agent holds runs, once approved, as the person who asked for it. One
 * asked in a chat or through the execute endpoint whose asker is no longer known,
 * and one that does not say where it came from, has nobody to run as: it ends as
 * a rejected request with no call left in it.
 *
 * Who rightly has no asker says so: a call an automation, a schedule or received
 * mail raised, by its origin; a call a visitor asked for in a chat, by the mark
 * {@link originAskedBy} puts on it when it is held.
 */

import type { ApprovalOrigin, StoredApproval } from './approval-record-service'

/** The origins that name a person, or a visitor, as the one who asked. */
export const isAskedByPerson = (origin: Pick<ApprovalOrigin, 'kind'>): boolean =>
  origin.kind === 'chat' || origin.kind === 'execute'

/** `origin` as a request keeps it: marked when a visitor asked for the call in a chat. */
export const originAskedBy = (
  origin: ApprovalOrigin,
  requestedById: string | undefined
): ApprovalOrigin =>
  origin.kind === 'chat' && requestedById === undefined ? { ...origin, visitor: true } : origin

/** Whether a request still waits for a call nobody is known to have asked for. */
export const isUnaskedCall = (
  stored: Pick<StoredApproval, 'status' | 'origin' | 'requestedById'>
): boolean => {
  const { origin } = stored
  if (stored.status !== 'pending') return false
  if (origin === undefined) return true
  return isAskedByPerson(origin) && stored.requestedById === undefined && origin.visitor !== true
}

/** A request as every reader and every decision takes it: closed and empty when nobody asked. */
export const closedWhenUnasked = (stored: StoredApproval): StoredApproval =>
  isUnaskedCall(stored)
    ? { ...stored, status: 'rejected', actionPayload: {}, emptied: true }
    : stored
