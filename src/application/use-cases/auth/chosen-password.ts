/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  breachRefusalOf,
  rejectsBreachedPasswords,
} from '@/domain/models/app/auth/breached-password-service'
import { resolvePasswordPolicy } from '@/domain/models/app/auth/password-policy'
import type { InvitationAuthEngine } from '@/application/ports/contracts/invitation-services'
import type { Auth } from '@/domain/models/app/auth'

/** Why a password chosen while accepting an invitation is not taken. */
export interface ChosenPasswordRefusal {
  readonly status: 'invalid-input' | 'password-refused'
  readonly message: string
  /** The engine's code for a refused password (`PASSWORD_BREACHED`, `PASSWORD_CHECK_UNAVAILABLE`). */
  readonly code?: string
}

const outsidePolicy = (password: string, authConfig?: Auth): string | undefined => {
  const { minLength, maxLength } = resolvePasswordPolicy(authConfig)
  if (password.length < minLength) return `Password must be at least ${minLength} characters`
  if (password.length > maxLength) return `Password must not exceed ${maxLength} characters`
  return undefined
}

/**
 * The refusal of a password somebody chose while accepting an invitation, or
 * `undefined`: one outside the app's email-and-password policy, then, under
 * `rejectBreachedPasswords`, one the operator's breach list holds or that could
 * not be checked. Shared by the invitation to the app and the one to a
 * customer organisation, so no road takes a password the others refuse.
 */
export const refusalOfChosenPassword = Effect.fn('auth.refusal-of-chosen-password')(function* (
  engine: Pick<InvitationAuthEngine, 'checkPassword' | 'reportBreachedPassword'>,
  authConfig: Auth | undefined,
  password: string
): Effect.fn.Return<ChosenPasswordRefusal | undefined> {
  const message = outsidePolicy(password, authConfig)
  if (message !== undefined) return { status: 'invalid-input', message }
  if (!rejectsBreachedPasswords(authConfig)) return undefined
  // effect-promise: total -- checkPassword answers every lookup failure as `unavailable`
  const verdict = yield* Effect.promise(() => engine.checkPassword(password))
  // A breached one is reported on the server's event stream, as on every road that refuses one.
  if (verdict === 'breached') yield* Effect.sync(() => engine.reportBreachedPassword())
  const refusal = breachRefusalOf(verdict)
  return refusal === undefined
    ? undefined
    : { status: 'password-refused', message: refusal.message, code: refusal.code }
})
