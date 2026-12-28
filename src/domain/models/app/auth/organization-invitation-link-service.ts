/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The page the message inviting somebody to a customer organisation links to.
 * An app that declares a page of its own at this path keeps it, with the same
 * two parameters.
 */
export const ORGANIZATION_INVITATION_PAGE = '/join-organization'

/** The link of one invitation: which one, and the proof its message was read. */
export const organizationInvitationPath = (invitationId: string, token: string): string =>
  `${ORGANIZATION_INVITATION_PAGE}?${new URLSearchParams({ invitation: invitationId, token }).toString()}`
