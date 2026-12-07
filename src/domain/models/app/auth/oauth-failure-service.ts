/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Why connecting an AI client failed, or a sign-in with no application
 * behind it, in the words of the engine's OAuth failure page. The page names one reason, read from the OAuth error code the
 * sign-in library answered and from what the request said about the client,
 * never from a description carried in the link: that text is the sender's to
 * choose, so the page shows none of it.
 */

/** The reasons the failure page names, as written into its `data-reason`. */
export type OAuthFailureReason =
  | 'unknown-client'
  | 'metadata-unreadable'
  | 'bad-redirect'
  | 'request-expired'
  | 'mcp-off'
  | 'no-access'
  | 'sign-in'
  | 'unknown'

/** What the page knows when it names the reason. */
export interface OAuthFailureInput {
  /** The OAuth error code, as the library answered it; anything else reads as unknown. */
  readonly error: string | undefined
  /** The `client_id` the request named, when the page was reached from an authorize request. */
  readonly clientId?: string | undefined
  /** Whether the app serves its AI tools (MCP on). */
  readonly mcpOn: boolean
}

/** Whether a `client_id` names a metadata document by its address, as Claude's does. */
export const isMetadataDocumentClientId = (clientId: string | undefined): boolean => {
  if (clientId === undefined) return false
  const parsed = URL.parse(clientId)
  return parsed !== null && parsed.protocol === 'https:'
}

/** The error codes that say the client is unknown or cannot be used. */
const CLIENT_ERRORS: ReadonlySet<string> = new Set([
  'invalid_client',
  'client_disabled',
  'unauthorized_client',
])

/** The error codes that say the redirect address was never registered or is unsafe. */
const REDIRECT_ERRORS: ReadonlySet<string> = new Set(['invalid_redirect'])

/**
 * The sign-in library's own codes for a sign-in that did not finish (a
 * provider's cancellation, a lost or mismatched sign-in state, an account it
 * would not link or create). They reach the error page from a sign-in with no
 * application behind it: the connection road's failures are answered before
 * the library redirects. All share one sentence, so the page never says which
 * rule refused an account.
 */
const SIGN_IN_ERRORS: ReadonlySet<string> = new Set([
  'access_denied',
  'state_mismatch',
  'state_not_found',
  'state_security_mismatch',
  'please_restart_the_process',
  'invalid_callback_request',
  'no_code',
  'no_callback_url',
  'oauth_provider_not_found',
  'email_not_found',
  'unable_to_get_user_info',
  'account_not_linked',
  'unable_to_link_account',
  'signup_disabled',
  'user_not_found',
])

/**
 * The one reason the page names. A client named by its metadata document is
 * unknown because AI connections are off (MCP off), or because its document
 * could not be read; any other unknown client is not recognised by the app.
 */
export const oauthFailureReasonOf = (input: OAuthFailureInput): OAuthFailureReason => {
  const { error, clientId, mcpOn } = input
  if (error === undefined) return 'unknown'
  if (CLIENT_ERRORS.has(error)) {
    if (!isMetadataDocumentClientId(clientId)) return 'unknown-client'
    return mcpOn ? 'metadata-unreadable' : 'mcp-off'
  }
  if (REDIRECT_ERRORS.has(error)) return 'bad-redirect'
  if (SIGN_IN_ERRORS.has(error)) return 'sign-in'
  return 'unknown'
}

/** The host a metadata-document client is served from, the one the page may name. */
export const metadataDocumentHost = (clientId: string | undefined): string | undefined =>
  isMetadataDocumentClientId(clientId) ? URL.parse(clientId ?? '')?.hostname : undefined

/** The word key prefix of a reason's title, sentence and action: `oauthError.<prefix>Title`. */
export const OAUTH_FAILURE_WORD_PREFIX: Readonly<Record<OAuthFailureReason, string>> = {
  'unknown-client': 'unknownClient',
  'metadata-unreadable': 'metadataUnreadable',
  'bad-redirect': 'badRedirect',
  'request-expired': 'requestExpired',
  'mcp-off': 'mcpOff',
  'no-access': 'noAccess',
  'sign-in': 'signIn',
  unknown: 'unknown',
}
