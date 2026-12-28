/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The part of `auth` this rule reads. */
interface AuthForOrganizations {
  readonly allowSignUp?: boolean
  readonly organizations?: { readonly creation?: string }
}

/**
 * Opening an organisation at sign-up needs sign-up to be open: with it closed,
 * nobody could ever take that step, and the app would accept a promise it does
 * not keep.
 *
 * @returns the refusal, or `undefined`.
 */
export const validateOrganizationCreation = (auth: AuthForOrganizations): string | undefined =>
  auth.organizations?.creation === 'sign-up' && auth.allowSignUp !== true
    ? "auth.organizations.creation is 'sign-up', but auth.allowSignUp is not true, so nobody can sign up to open an organisation. Set allowSignUp: true, or use creation: staff."
    : undefined
