/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { accountGoneIn } from './account-gone-error'
import { collectCauseChain } from './driver-failure'

/** What a write says once the erasure of its organisation has begun. */
const ORGANIZATION_ERASING_MESSAGE = 'This organisation is being erased. Nothing was saved.'

/**
 * A write in a customer organisation whose erasure has begun, or has ended: the
 * whole transaction is undone.
 *
 * Thrown inside the write's transaction, it is carried as the `cause` of the
 * failure each road answers with. The API boundary looks for it there first
 * ({@link organizationErasingIn}) and answers a person `404`, as her next request
 * would be; a step of an automation says which organisation it named.
 */
export class OrganizationErasingError extends Error {
  readonly _tag = 'OrganizationErasingError'

  constructor() {
    super(ORGANIZATION_ERASING_MESSAGE)
    // eslint-disable-next-line functional/no-expression-statements -- Required for Error subclass
    this.name = 'OrganizationErasingError'
  }
}

/** Whether `error`, or anything that caused it, is a write in an organisation being erased. */
export const organizationErasingIn = (error: unknown): boolean =>
  collectCauseChain(error).some((node) => node instanceof OrganizationErasingError)

/**
 * Whether `error`, or anything that caused it, is a write refused because whom
 * it was for is gone: its author's account, or the organisation it was filed
 * in. A road with an answer of its own for a failed write asks this first, and
 * leaves these to the one error road.
 */
export const writeOwnerGoneIn = (error: unknown): boolean =>
  accountGoneIn(error) || organizationErasingIn(error)
