/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { strictKeysAnnotation } from '@/domain/kernel/config-parsing/strict-keys'
import { apiKeyScopeSchema } from '../api-keys'
import {
  deviceApiKeyRequestSchema,
  deviceCodeRequestSchema,
  deviceDecisionRequestSchema,
} from '../auth'
import { deviceApprovalRequestSchema } from '../device'

/**
 * The names each request of the sign-in library takes, for the requests that
 * give an access, a role or a session, or that end one.
 *
 * The library drops a name it does not know. A limit under a misspelt name
 * would then be lost and the access made without it, so the engine reads the
 * names first, from the contract declared here, and refuses the request. Only
 * the names are held: each value is the library's to judge, except where the
 * engine reads the member itself (a key's scope, the device sign-in).
 *
 * WHO SENDS WHAT to the two password doors, which pages written by hand and
 * other programs also call:
 *
 * - `email`, `password`: every caller.
 * - `callbackURL`, `rememberMe`: the library's own request; the engine's
 *   sign-in form sends `callbackURL` for an account that owes a code, its
 *   sign-up form for a page an application opened; an accepted invitation
 *   signs in with `rememberMe: false`.
 * - `name`, `image`: the library's sign-up; the engine's form sends `name`.
 * - `oauth_query`: the engine's forms, and the library's browser client on
 *   EVERY request it posts from a page an application's sign-in opened.
 * - every field of the account (`language`, the notification switches, what a
 *   mounted plugin adds): the library's sign-up takes them all by name, and
 *   answers itself for the ones a person may not set.
 *
 * A second factor and a captcha add none: the code goes to its own endpoint,
 * and a captcha answer travels in a header.
 */

const named = (names: readonly string[]) =>
  Object.fromEntries(names.map((name) => [name, Schema.optional(Schema.Unknown)]))

/**
 * What the library's browser client adds to any request it posts from a page an
 * application's sign-in opened. Taken on every path, so no contract lists it.
 */
export const CARRIED_BY_THE_LIBRARY_CLIENT = 'oauth_query'

const request = (names: readonly string[], members: Schema.Struct.Fields = {}) =>
  Schema.Struct({ ...named(names), ...members }).annotate(strictKeysAnnotation())

/** A member of a request whose own names are read too. */
const member = (names: readonly string[]) =>
  Schema.optional(Schema.Struct(named(names)).annotate(strictKeysAnnotation()))

/** What a client says of itself (RFC 7591), as the OAuth server records it. */
const CLIENT_METADATA = [
  'redirect_uris',
  'scope',
  'client_name',
  'client_uri',
  'logo_uri',
  'contacts',
  'tos_uri',
  'policy_uri',
  'software_id',
  'software_version',
  'software_statement',
  'post_logout_redirect_uris',
  'backchannel_logout_uri',
  'backchannel_logout_session_required',
  'token_endpoint_auth_method',
  'application_type',
  'jwks',
  'jwks_uri',
  'grant_types',
  'response_types',
  'dpop_bound_access_tokens',
] as const

/** What an API key is created and updated with, beside its scope. */
const KEY_SETTINGS = [
  'configId',
  'userId',
  'name',
  'expiresIn',
  'remaining',
  'metadata',
  'refillAmount',
  'refillInterval',
  'rateLimitTimeWindow',
  'rateLimitMax',
  'rateLimitEnabled',
  'permissions',
] as const

const SIGN_IN = ['email', 'password', 'callbackURL', 'rememberMe'] as const

/**
 * The contract of each request, by the library's path. `accountFields` are the
 * names of the fields an account has in this app, its plugins' included, which
 * a sign-up and an administrator's `data` take.
 */
export const LIBRARY_REQUESTS = {
  '/sign-in/email': () => request(SIGN_IN),
  '/sign-up/email': (accountFields) => request([...SIGN_IN, 'name', 'image', ...accountFields]),
  '/change-password': () => request(['currentPassword', 'newPassword', 'revokeOtherSessions']),
  '/admin/create-user': (accountFields) =>
    request(['email', 'password', 'name', 'role', 'emailVerified'], {
      data: member(['id', ...accountFields]),
    }),
  '/admin/update-user': (accountFields) =>
    request(['userId'], { data: member(['id', ...accountFields]) }),
  '/api-key/create': () =>
    request([...KEY_SETTINGS, 'prefix'], { scope: Schema.optional(apiKeyScopeSchema) }),
  '/api-key/update': () => request([...KEY_SETTINGS, 'keyId', 'enabled']),
  '/device/code': () => deviceCodeRequestSchema,
  '/device/approve': () => deviceApprovalRequestSchema,
  '/device/decide': () => deviceDecisionRequestSchema,
  '/device/api-key': () => deviceApiKeyRequestSchema,
  '/oauth2/consent': () => request(['accept', 'scope', 'claims', 'access', 'organization']),
  '/oauth2/create-client': () => request(CLIENT_METADATA),
  '/oauth2/update-client': () => request(['client_id'], { update: member(CLIENT_METADATA) }),
} as const satisfies Readonly<Record<string, (accountFields: readonly string[]) => Schema.Top>>

/** A path of the sign-in library whose request is read whole. */
export type LibraryRequestPath = keyof typeof LIBRARY_REQUESTS
