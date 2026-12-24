/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A request's admission turn, held past the moment its route hands back its
 * answer.
 *
 * The admission middleware (`infrastructure/server/middleware/request-admission.ts`)
 * gives a request's turn back once its route has returned a response. For an
 * answer streamed in parts that is its first byte, while its late sections
 * still read: the turn would let the next request in while this one still
 * works. The middleware offers a hold on the request context; the route that
 * streams (`presentation/api/pages/page-parts-answer.ts`) takes it before it
 * returns and releases it once the stream ends, whichever way.
 *
 * The mark travels on the Hono request context, under a key no other code
 * names, so the two sides share a contract and no import.
 */
const ADMISSION_TURN_KEY = 'sovrium.admissionTurn'

/** Take a hold on the turn; the function returned releases it, once. */
export type HoldAdmissionTurn = () => () => void

interface OfferingContext {
  readonly set: (key: typeof ADMISSION_TURN_KEY, value: HoldAdmissionTurn) => void
}
interface HoldingContext {
  readonly get: (key: typeof ADMISSION_TURN_KEY) => unknown
}

/** Offer the hold of this request's turn to the route serving it. */
export const offerAdmissionTurn = (c: OfferingContext, hold: HoldAdmissionTurn): void => {
  c.set(ADMISSION_TURN_KEY, hold)
}

/**
 * Hold this request's turn until the returned function is called. A request
 * admission did not hold (served in process, exempt) holds nothing.
 */
export const holdAdmissionTurn = (c: HoldingContext): (() => void) => {
  const hold = c.get(ADMISSION_TURN_KEY)
  return typeof hold === 'function' ? (hold as HoldAdmissionTurn)() : () => undefined
}
