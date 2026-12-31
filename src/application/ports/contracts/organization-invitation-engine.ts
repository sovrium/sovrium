/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the invitations to a customer organisation need from the outside,
 * injected by the composition root the way `OrganizationEngine` is.
 *
 * The acceptance and the cancelling are the sign-in library's, made on the server by a use-case that
 * has already checked who is asking and what she may do there; the mail is the
 * engine's own.
 */
export interface OrganizationInvitationEngine {
  readonly cancel: (input: {
    readonly headers: Headers
    readonly invitationId: string
  }) => Promise<void>
  /**
   * Accept one, as the person whose request `headers` came with: she joins and
   * works in the organisation. `false` when it can no longer be accepted, which
   * is how the second of two acceptances at the same moment ends.
   */
  readonly accept: (input: {
    readonly headers: Headers
    readonly invitationId: string
  }) => Promise<boolean>
  /**
   * Sign in the account just opened from an invitation: the headers that carry
   * her new session, and the cookies her browser is to keep.
   */
  readonly signIn: (input: {
    readonly email: string
    readonly password: string
  }) => Promise<{ readonly headers: Headers; readonly cookies: readonly string[] }>
  /**
   * What the link in the message proves: whoever holds it read the message.
   * Derived from the invitation and a key only this server holds, so nothing is
   * stored and no answer of the API ever carries it.
   */
  readonly linkToken: (invitationId: string) => string
  /** Whether `token` is the one the message of that invitation carried. */
  readonly provesMessage: (invitationId: string, token: string) => boolean
}

/**
 * The message inviting somebody to an organisation: whether a mail server took
 * it. Never rejects: a failure is logged and answered as `false`.
 */
export type OrganizationInvitationMailer = (message: {
  readonly email: string
  readonly organizationName: string
  /** The name of who invites; `undefined` when she has none to show. */
  readonly shownInviterName: string | undefined
  readonly url: string
}) => Promise<boolean>
