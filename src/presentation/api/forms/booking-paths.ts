/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { appointmentQuestionOf } from '@/application/use-cases/forms/booking-slots-program'
import { issueAccessToken } from '@/infrastructure/forms/access-token'
import type { Form } from '@/domain/models/app/forms'

/** The path of a booking's private link: the manage page. */
export const bookingPathOf = (formName: string, token: string): string =>
  `/forms/${formName}/booking/${token}`

/**
 * The private link a submission's booking is given, for a form with an
 * appointment question: its token's digest for the program to keep, and the
 * path answered once a slot is booked.
 */
export const bookingLinkToken = (form: Readonly<Form> | undefined, formName: string) => {
  const token =
    form === undefined || appointmentQuestionOf(form) === undefined ? undefined : issueAccessToken()
  return {
    hashes: token === undefined ? {} : { bookingTokenHash: token.hash },
    manageUrlFor: (booked: unknown): { readonly manageUrl?: string } =>
      token === undefined || booked === undefined
        ? {}
        : { manageUrl: bookingPathOf(formName, token.token) },
  }
}
