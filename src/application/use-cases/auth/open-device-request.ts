/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the page approving a sign-in from a program shows the person who opened
 * it: the request her code names, what it asks for, and where it may work.
 * Opening it answers nothing.
 */

import { Data, Effect } from 'effect'
import { findUserEmailById } from './find-user-email'
import { approvableOrganizations } from './program-approval'
import type { ActiveOrganization } from './active-organization'
import type {
  DeviceRequest,
  DeviceRequestEngine,
} from '@/application/ports/contracts/device-request-engine'
import type { App } from '@/domain/models/app'

/** The request could not be read, or taken for the person who opened it. */
export class DeviceRequestError extends Data.TaggedError('DeviceRequestError')<{
  readonly cause: unknown
}> {}

/** What a code opens. */
export type OpenedDeviceRequest =
  /** Nothing, and nothing is said of why. */
  | { readonly kind: 'gone' }
  /** Nothing of hers, and too many codes were tried to look any further. */
  | { readonly kind: 'too-many' }
  | { readonly kind: 'answered' }
  /** An app serving organisations, and she belongs to none. */
  | { readonly kind: 'nowhere' }
  | {
      readonly kind: 'asks'
      readonly request: DeviceRequest
      /** Those it may work in, one at least; `undefined` in an app serving none. */
      readonly organizations: readonly ActiveOrganization[] | undefined
      /** The address of her account; `undefined` when it cannot be told. */
      readonly email: string | undefined
    }

/**
 * Open the request `userCode` names, as the person `userId` who will answer it.
 * `mayTake` is false once too many codes were tried: only one that is hers
 * already opens then.
 */
export const openDeviceRequest = Effect.fn('auth.open-device-request')(function* (
  app: App,
  engine: DeviceRequestEngine,
  asked: { readonly userCode: string; readonly userId: string; readonly mayTake: boolean }
) {
  const request = yield* Effect.tryPromise({
    try: () => engine.open(asked),
    catch: (cause) => new DeviceRequestError({ cause }),
  })
  if (request === undefined) {
    return { kind: asked.mayTake ? 'gone' : 'too-many' } satisfies OpenedDeviceRequest
  }
  if (request.answered) return { kind: 'answered' } satisfies OpenedDeviceRequest
  const organizations = yield* approvableOrganizations(app, asked.userId)
  if (organizations?.length === 0) return { kind: 'nowhere' } satisfies OpenedDeviceRequest
  const email = yield* findUserEmailById(asked.userId)
  return { kind: 'asks', request, organizations, email } satisfies OpenedDeviceRequest
})
