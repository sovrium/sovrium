/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { describedRef } from '@/domain/kernel/config-parsing/described-ref'
import { email, looseIsoDateTime, uri } from '@/domain/kernel/config-parsing/formats'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { strictKeysAnnotation } from '@/domain/kernel/config-parsing/strict-keys'
import { timestampSchema } from '../common'
import { apiKeyScopeAnswerSchema, requestedKeyScopeSchema } from './api-keys'
import {
  approvableOrganizationSchema,
  approvedOrganizationIdSchema,
  deviceApprovalContextFields,
  requestedKeyNameSchema,
} from './device'

// ============================================================================
// User Schemas
// ============================================================================

/**
 * User schema
 *
 * Represents a user in API responses.
 * Based on Better Auth user model.
 */
export const userSchema = Schema.Struct({
  ...Schema.Struct({
    id: Schema.String.annotate({ description: 'Unique user identifier' }),
    email: Schema.NullOr(email({ description: 'User email address' })).annotate({
      description:
        'User email address; null for an account that has none (a guest account, or one made by a texted code)',
    }),
    name: Schema.NullOr(Schema.String.annotate({ description: 'User display name' })),
    image: optionalField(Schema.NullOr(uri({ description: 'User avatar URL' }))),
    emailVerified: Schema.Boolean.annotate({ description: 'Whether email is verified' }),
    // The caller's interface-language preference, carried on the `{ user }`
    // envelope `GET /api/auth/get-session` returns. An engine-owned column on
    // `auth.user` (Better Auth `user.additionalFields`), not an app config
    // option.
    //
    // Declared HERE, beside `image`, because this schema is what says which
    // fields a `$session.<field>` token can resolve. The token reads the
    // envelope DYNAMICALLY — `resolveSessionTemplate` validates nothing against
    // `SessionFieldSchema`, which gates only the `session:` field on a `text`
    // component — so this contract is the one place the client and the server
    // share a vocabulary for it. Left out, `$session.language` would resolve at
    // runtime while being undocumented, which is the worse of the two failures.
    //
    // OPTIONAL-and-nullable, exactly like `image` one line above. This schema
    // describes an envelope BETTER AUTH composes, not one Sovrium builds: the shape
    // is upstream's to vary, and `image` — a Better Auth built-in — is declared the
    // same way for the same reason. Requiring the key here would be a stronger claim
    // about somebody else's response than the field beside it makes about its own.
    //
    // The account EXPORT contract is the opposite case and IS required: that
    // payload is assembled by `buildExportPayload`, so the key is always there.
    language: optionalField(
      Schema.NullOr(
        Schema.String.annotate({
          description:
            "The user's interface-language preference (a code or locale the app declares), or null",
        })
      )
    ),
    // The two operator-email preferences, engine-owned columns declared the same
    // way as `language` and read by `$session.<field>` for the same reason: the
    // profile page's switches open on the caller's saved value. Optional for the
    // reason `language` is — Better Auth composes this envelope — even though
    // both columns are NOT NULL DEFAULT true and so always present in practice.
    notifyAutomationAlerts: optionalField(
      Schema.Boolean.annotate({
        description:
          'Whether this account receives automation-failure emails (admin-tier accounts only; on by default)',
      })
    ),
    // The caller's role as the app calls it, composed by Sovrium (not Better
    // Auth) and laid on the envelope, read by `session: roleLabel` and
    // `$session.roleLabel`. Optional for the reason `language` is: a reader of
    // this envelope must survive an upstream shape that lacks it.
    roleLabel: optionalField(
      Schema.String.annotate({
        description:
          "The caller's role as the app calls it, in the language the caller reads (their saved preference, else the `sovrium_language` cookie the page was served by, else the app's default): the role's declared `auth.roles[].label` (a `$t:` key translated), else the built-in words for a role every app carries (`Admin`, `Member`, `Viewer`, `Admin (read-only)`), else the role name made readable. Display text only; `role` stays what every permission reads.",
      })
    ),
    notifyWeeklyDigest: optionalField(
      Schema.Boolean.annotate({
        description:
          'Whether this account receives the weekly summary email (admin-tier accounts only; on by default)',
      })
    ),
  }).fields,
  ...timestampSchema.fields,
})

/**
 * User with role schema (for admin endpoints)
 */
export const userWithRoleSchema = Schema.Struct({
  ...userSchema.fields,
  role: Schema.Literals(['admin', 'member', 'viewer']).annotate({ description: 'User role' }),
  banned: optionalField(Schema.Boolean.annotate({ description: 'Whether user is banned' })),
  banReason: optionalField(
    Schema.NullOr(Schema.String.annotate({ description: 'Reason for ban' }))
  ),
  banExpiresAt: optionalField(Schema.NullOr(looseIsoDateTime({ description: 'Ban expiration' }))),
}).annotate({ identifier: 'UserWithRole' })

// ============================================================================
// Session Schemas
// ============================================================================

/**
 * Session schema
 *
 * Represents an authentication session.
 */
export const sessionSchema = Schema.Struct({
  ...Schema.Struct({
    id: Schema.String.annotate({ description: 'Session identifier' }),
    userId: Schema.String.annotate({ description: 'User ID this session belongs to' }),
    token: Schema.String.annotate({ description: 'Session token' }),
    expiresAt: looseIsoDateTime({ description: 'Session expiration timestamp' }),
    ipAddress: optionalField(
      Schema.NullOr(Schema.String.annotate({ description: 'IP address of session' }))
    ),
    userAgent: optionalField(
      Schema.NullOr(Schema.String.annotate({ description: 'User agent string' }))
    ),
  }).fields,
  ...timestampSchema.fields,
})

/**
 * Session with user schema
 */
export const sessionWithUserSchema = Schema.Struct({
  session: sessionSchema,
  user: userSchema,
}).annotate({ identifier: 'SessionWithUser' })

// ============================================================================
// Auth Response Schemas
// ============================================================================

/**
 * Sign-in response schema
 *
 * Returned on successful email/password sign-in.
 */
export const signInResponseSchema = Schema.Struct({
  user: userSchema.annotate({ description: 'Authenticated user data' }),
  session: sessionSchema.annotate({ description: 'New session data' }),
  token: optionalField(Schema.String.annotate({ description: 'Bearer token for API calls' })),
})

/**
 * Sign-up response schema
 *
 * Returned on successful user registration.
 */
export const signUpResponseSchema = Schema.Struct({
  user: userSchema.annotate({ description: 'Newly created user data' }),
  session: optionalField(sessionSchema.annotate({ description: 'Session if auto-login enabled' })),
  token: optionalField(
    Schema.String.annotate({ description: 'Bearer token if auto-login enabled' })
  ),
})

/**
 * Sign-out response schema
 */
export const signOutResponseSchema = Schema.Struct({
  success: Schema.Literal(true).annotate({ description: 'Sign-out succeeded' }),
})

/**
 * Session response schema
 *
 * Returned when fetching current session.
 * Wraps sessionWithUserSchema with a distinct OpenAPI name so Knip
 * does not flag it as a duplicate export while OpenAPI emits a $ref.
 */
export const getSessionResponseSchema = sessionWithUserSchema.annotate({
  identifier: 'GetSessionResponse',
})

/**
 * List sessions response schema
 */
export const listSessionsResponseSchema = Schema.Struct({
  sessions: Schema.Array(sessionSchema).annotate({ description: 'List of active sessions' }),
})

/**
 * Revoke session response schema
 */
export const revokeSessionResponseSchema = Schema.Struct({
  success: Schema.Literal(true).annotate({ description: 'Session revoked successfully' }),
})

// ============================================================================
// Password Schemas
// ============================================================================

/**
 * Password reset request response schema
 */
export const forgotPasswordResponseSchema = Schema.Struct({
  success: Schema.Literal(true).annotate({ description: 'Password reset email sent' }),
})

/**
 * Password reset response schema
 */
export const resetPasswordResponseSchema = Schema.Struct({
  success: Schema.Literal(true).annotate({ description: 'Password reset successful' }),
})

/**
 * Change password response schema
 */
export const changePasswordResponseSchema = Schema.Struct({
  success: Schema.Literal(true).annotate({ description: 'Password changed successfully' }),
})

// ============================================================================
// Verification Schemas
// ============================================================================

/**
 * Email verification response schema
 */
export const verifyEmailResponseSchema = Schema.Struct({
  user: userSchema.annotate({ description: 'User with verified email' }),
})

/**
 * Send verification email response schema
 */
export const sendVerificationEmailResponseSchema = Schema.Struct({
  success: Schema.Literal(true).annotate({ description: 'Verification email sent' }),
})

// ============================================================================
// Admin Schemas
// ============================================================================

/**
 * Admin list users response schema
 */
export const adminListUsersResponseSchema = Schema.Struct({
  users: Schema.Array(userWithRoleSchema).annotate({ description: 'List of users' }),
  total: Schema.Finite.annotate({ description: 'Total user count' }),
  page: Schema.Finite.annotate({ description: 'Current page' }),
  limit: Schema.Finite.annotate({ description: 'Items per page' }),
})

/**
 * Admin get user response schema
 */
export const adminGetUserResponseSchema = Schema.Struct({
  user: describedRef(userWithRoleSchema, 'User details'),
})

/**
 * Admin update user response schema
 */
export const adminUpdateUserResponseSchema = Schema.Struct({
  user: describedRef(userWithRoleSchema, 'Updated user'),
})

/**
 * `POST /api/auth/admin/update-user`. The route changes one thing, the role, and
 * answers that it did; it does not echo the account.
 */
export const adminUserRoleUpdatedResponseSchema = Schema.Struct({
  success: Schema.Literal(true).annotate({ description: 'The role was changed' }),
  message: Schema.String.annotate({ description: 'What happened, in English' }),
})

/**
 * Admin delete user response schema
 */
export const adminDeleteUserResponseSchema = Schema.Struct({
  success: Schema.Literal(true).annotate({ description: 'User deleted' }),
})

/**
 * Admin ban user response schema
 */
export const adminBanUserResponseSchema = Schema.Struct({
  user: describedRef(userWithRoleSchema, 'Banned user'),
})

/**
 * Admin unban user response schema
 */
export const adminUnbanUserResponseSchema = Schema.Struct({
  user: describedRef(userWithRoleSchema, 'Unbanned user'),
})

/**
 * The invited account as returned by the invitation endpoints.
 *
 * Deliberately NOT {@link userWithRoleSchema}: an invited account is a
 * PLACEHOLDER until the invitation is accepted — it carries no credential
 * account row, so `emailVerified` / `banned` / `role` are not yet meaningful
 * facts about a person who can sign in. The invitation handlers return exactly
 * these three fields, and the catalogue must describe what ships rather than
 * what the sibling admin operations happen to return.
 */
const invitedUserSchema = Schema.Struct({
  id: Schema.String.annotate({ description: 'Invited user id' }),
  email: email({ description: 'Invited email address' }),
  name: Schema.String.annotate({ description: 'Invited display name' }),
})

/**
 * Admin invite-user response schema.
 *
 * A Sovrium-owned Hono route, not a Better Auth plugin endpoint, so the catalogue lists
 * it from this schema. An admin-issued invitation is the ONLY onboarding path while
 * sign-up is closed (the default), so an integrator who cannot discover this endpoint
 * cannot onboard anyone at all.
 */
export const adminInviteUserResponseSchema = Schema.Struct({
  user: invitedUserSchema.annotate({ description: 'The invited (placeholder) account' }),
  invitationSent: Schema.Boolean.annotate({
    description:
      'Whether a mail server took the invitation email. `false` when the app has none, or when the one it has refused the message. The invitation is made in both cases.',
  }),
  link: optionalField(
    Schema.String.annotate({
      description:
        "The invitation's link, to pass on by another way. Present only when `invitationSent` is `false` and the caller is an administrator. It opens the invited account: treat it as a password.",
    })
  ),
  notice: optionalField(
    Schema.String.annotate({
      description:
        "One sentence ready to show, in the caller's language: the invitation was sent, or no email could leave and what to do, with the link where the answer carries one.",
    })
  ),
})

/**
 * Admin accept-invitation response schema.
 *
 * PUBLIC by design — the invitee arrives from an emailed link with no session,
 * so this path is exempt from the admin-plane guard. The response carries a
 * `Set-Cookie` session for the freshly-onboarded account; `sessionEstablished`
 * appears only on the soft-fail path where sign-in did not complete and the
 * customer must use the regular sign-in form.
 */
export const adminAcceptInvitationResponseSchema = Schema.Struct({
  user: invitedUserSchema.annotate({ description: 'The now-onboarded account' }),
  status: Schema.Literal('accepted').annotate({ description: 'Invitation acceptance outcome' }),
  sessionEstablished: optionalField(
    Schema.Boolean.annotate({
      description: 'Absent on success; false when the post-accept sign-in did not complete',
    })
  ),
})

// ============================================================================
// TypeScript Types
// ============================================================================

export type User = typeof userSchema.Type
export type UserWithRole = typeof userWithRoleSchema.Type
export type Session = typeof sessionSchema.Type
export type SessionWithUser = typeof sessionWithUserSchema.Type
export type SignInResponse = typeof signInResponseSchema.Type
export type SignUpResponse = typeof signUpResponseSchema.Type
export type SignOutResponse = typeof signOutResponseSchema.Type
export type GetSessionResponse = typeof getSessionResponseSchema.Type
export type ListSessionsResponse = typeof listSessionsResponseSchema.Type

// ============================================================================
// Device Authorization — API-key redemption (auth.deviceAuthorization)
// ============================================================================

/**
 * Wire contract of `POST /api/auth/device/api-key` — Sovrium's redemption of an
 * approved device code (`auth.deviceAuthorization`).
 *
 * The upstream `/device/token` answers a RAW session token, which no Sovrium
 * route accepts (only the session cookie and `x-api-key` authenticate). This
 * endpoint consumes the same approved code and mints an API key for the user
 * who approved it, returned exactly once. The CLI never holds a session.
 */

/** The only client the device flow accepts. */
export const SOVRIUM_CLI_CLIENT_ID = 'sovrium-cli'

/**
 * Response header a cloud sets on `POST /api/auth/device/code` when it accepted
 * the `redirect_uri` and will return the person to it. A cloud that predates
 * the loopback return drops the unknown field silently, so the CLI reads this
 * header — never the absence of an error — before it waits on its listener.
 *
 * @public
 */
export const DEVICE_RETURN_HEADER = 'Sovrium-Device-Return'

/**
 * The one value of {@link DEVICE_RETURN_HEADER}.
 *
 * @public
 */
export const DEVICE_RETURN_LOOPBACK = 'loopback'

/**
 * Longest `device_name` a code request may carry.
 *
 * @public
 */
export const DEVICE_NAME_MAX_LENGTH = 40

/** Ports a loopback listener may name: never a privileged one. */
const LOOPBACK_PORT_MIN = 1024
const LOOPBACK_PORT_MAX = 65_535

/**
 * `http://127.0.0.1:<port>/callback` or `http://[::1]:<port>/callback`, and
 * nothing else: no `localhost` (RFC 8252 §8.3 — a name can be re-pointed, an
 * address cannot), no `https`, no other path, no query or fragment.
 */
const LOOPBACK_REDIRECT_URI_PATTERN = /^http:\/\/(?:127\.0\.0\.1|\[::1\]):(\d{1,5})\/callback$/

/**
 * Whether `value` is a redirect URI the loopback return accepts, port range
 * included.
 *
 * @public
 */
export const isLoopbackRedirectUri = (value: string): boolean => {
  const port = Number(LOOPBACK_REDIRECT_URI_PATTERN.exec(value)?.[1])
  return Number.isInteger(port) && port >= LOOPBACK_PORT_MIN && port <= LOOPBACK_PORT_MAX
}

const loopbackRedirectUriSchema = Schema.String.annotate({
  description:
    "Where the browser returns once the person decides: 'http://127.0.0.1:<port>/callback' or 'http://[::1]:<port>/callback', port 1024-65535. 'localhost' is refused",
}).check(
  Schema.makeFilter((value: string) =>
    isLoopbackRedirectUri(value)
      ? undefined
      : 'redirect_uri must be http://127.0.0.1:<port>/callback or http://[::1]:<port>/callback, port 1024-65535'
  )
)

/**
 * Body of `POST /api/auth/device/code`, the request that starts the flow. Sent
 * without a session.
 *
 * @public
 */
export const deviceCodeRequestSchema = Schema.Struct({
  client_id: Schema.Literal(SOVRIUM_CLI_CLIENT_ID).annotate({
    description: "The client asking for a code; only 'sovrium-cli' is served",
  }),
  redirect_uri: optionalField(loopbackRedirectUriSchema),
  device_name: optionalField(
    Schema.String.annotate({
      description: `Name of the machine asking, shown on the approval page; at most ${DEVICE_NAME_MAX_LENGTH} characters`,
    }).check(Schema.isMinLength(1), Schema.isMaxLength(DEVICE_NAME_MAX_LENGTH))
  ),
  key_name: optionalField(requestedKeyNameSchema),
  key_scope: optionalField(requestedKeyScopeSchema),
  user_id: optionalField(
    Schema.String.annotate({ description: 'Id of the one account that may approve the request' })
  ),
}).annotate(strictKeysAnnotation())

/** @public */
export type DeviceCodeRequest = Schema.Schema.Type<typeof deviceCodeRequestSchema>

/**
 * Answer of `POST /api/auth/device/code` (RFC 8628 §3.2): the code the CLI
 * redeems, the code the person types or confirms, where they do it, and the
 * polling timings.
 *
 * @public
 */
export const deviceCodeResponseSchema = Schema.Struct({
  device_code: Schema.String.annotate({
    description: 'Secret code the CLI redeems at POST /api/auth/device/api-key; never shown',
  }).check(Schema.isMinLength(1)),
  user_code: Schema.String.annotate({
    description: 'Short code the person confirms in the browser',
  }).check(Schema.isMinLength(1)),
  verification_uri: Schema.String.annotate({
    description: "The app's page where the person enters the code",
  }),
  verification_uri_complete: optionalField(
    Schema.String.annotate({
      description: 'The same page with the code already filled in, for a one-click approval',
    })
  ),
  expires_in: Schema.Number.annotate({
    description: 'Seconds before the code expires',
  }).check(Schema.isInt(), Schema.isGreaterThan(0)),
  interval: Schema.Number.annotate({
    description: 'Seconds to wait between two redemption attempts',
  }).check(Schema.isInt(), Schema.isGreaterThan(0)),
})

/** @public */
export type DeviceCodeResponse = Schema.Schema.Type<typeof deviceCodeResponseSchema>

export const deviceApiKeyRequestSchema = Schema.Struct({
  device_code: Schema.String.annotate({
    description: 'The device_code returned by POST /api/auth/device/code',
  }).check(Schema.isMinLength(1)),
  client_id: Schema.Literal(SOVRIUM_CLI_CLIENT_ID).annotate({
    description: "The client that requested the code; always 'sovrium-cli'",
  }),
  code: optionalField(
    Schema.String.annotate({
      description:
        'The single-use code the browser carried back to the redirect_uri. Required to redeem a loopback request approved at POST /api/auth/device/decide; without it such a request answers authorization_pending',
    }).check(Schema.isMinLength(1))
  ),
  grant_type: optionalField(
    Schema.String.annotate({ description: 'Taken for programs that send it (RFC 8628); not read' })
  ),
}).annotate(strictKeysAnnotation())

export type DeviceApiKeyRequest = Schema.Schema.Type<typeof deviceApiKeyRequestSchema>

export const deviceApiKeyResponseSchema = Schema.Struct({
  key: Schema.String.annotate({
    description:
      'The API key, in plaintext. Returned by this response only and never again: store it, then send it as the x-api-key header',
  }).check(Schema.isMinLength(1)),
  keyId: Schema.String.annotate({
    description: 'Identifier of the key, for listing and revoking it later',
  }).check(Schema.isMinLength(1)),
  name: Schema.String.annotate({
    description:
      'Name given to the key: the key_name of the request, or the CLI and the moment when it named none',
  }),
  scope: optionalField(apiKeyScopeAnswerSchema),
  organization: optionalField(approvableOrganizationSchema),
})

export type DeviceApiKeyResponse = Schema.Schema.Type<typeof deviceApiKeyResponseSchema>

/**
 * The refusals, in the RFC 8628 vocabulary the upstream token endpoint uses.
 * All of them answer 400.
 */
export const deviceApiKeyErrorCodes = [
  'authorization_pending',
  'slow_down',
  'expired_token',
  'access_denied',
  'invalid_grant',
] as const

export const deviceApiKeyErrorSchema = Schema.Struct({
  error: Schema.Literals(deviceApiKeyErrorCodes).annotate({
    description:
      "'authorization_pending': not approved yet, poll again. 'slow_down': polled faster than the interval. 'expired_token': the code expired, request a new one. 'access_denied': the user denied it. 'invalid_grant': unknown, already redeemed, or requested by another client",
  }),
  error_description: Schema.String.annotate({ description: 'Human-readable explanation' }),
})

export type DeviceApiKeyError = Schema.Schema.Type<typeof deviceApiKeyErrorSchema>

// ============================================================================
// Device Authorization — loopback return (auth.deviceAuthorization)
// ============================================================================

/**
 * What the approval page reads about a request, in the answer of
 * `GET /api/auth/device?user_code=` — to the person who claimed the code only,
 * spread beside `user_code` and `status`.
 *
 * @public
 */
export const deviceVerificationContextSchema = Schema.Struct({
  mode: Schema.Literals(['loopback', 'code']).annotate({
    description:
      "'loopback': deciding returns the browser to the CLI, decide with POST /api/auth/device/decide. 'code': the CLI is polling, approve with POST /api/auth/device/approve",
  }),
  requested_at: looseIsoDateTime({ description: 'When the CLI asked for the code' }),
  device_name: optionalField(
    Schema.String.annotate({ description: 'The machine that asked, as it named itself' })
  ),
  ...deviceApprovalContextFields,
})

/** @public */
export type DeviceVerificationContext = Schema.Schema.Type<typeof deviceVerificationContextSchema>

/**
 * Body of `POST /api/auth/device/decide`: the claimant's decision on a
 * loopback request. Requires the session of the person who claimed the code.
 *
 * @public
 */
export const deviceDecisionRequestSchema = Schema.Struct({
  userCode: Schema.String.annotate({ description: 'The user code being decided' }).check(
    Schema.isMinLength(1)
  ),
  decision: Schema.Literals(['approve', 'deny']).annotate({
    description: "'approve' signs the CLI in; 'deny' refuses it",
  }),
  organization: optionalField(approvedOrganizationIdSchema),
}).annotate(strictKeysAnnotation())

/** @public */
export type DeviceDecisionRequest = Schema.Schema.Type<typeof deviceDecisionRequestSchema>

/**
 * Answer of `POST /api/auth/device/decide`: where to send the browser next.
 * On approval the address carries `?code=<single-use code>`, valid two
 * minutes at most; on denial it carries `?error=access_denied`.
 *
 * @public
 */
export const deviceDecisionResponseSchema = Schema.Struct({
  redirectTo: Schema.String.annotate({
    description:
      "The request's redirect_uri with '?code=…' (approved) or '?error=access_denied' (denied)",
  }).check(Schema.isMinLength(1)),
})

/** @public */
export type DeviceDecisionResponse = Schema.Schema.Type<typeof deviceDecisionResponseSchema>

// ============================================================================
// Session refresh, teams and token introspection
// ============================================================================

/**
 * `POST /api/auth/refresh-session`.
 */
export const sessionRefreshResponseSchema = Schema.Struct({
  message: Schema.String.annotate({ description: 'What happened, in English' }),
})

/**
 * One team of this instance's organization, as `GET /api/auth/organization/get-team`
 * answers it.
 */
export const teamResponseSchema = Schema.Struct({
  id: Schema.String.annotate({ description: 'Team identifier' }),
  name: Schema.String.annotate({ description: 'Team name' }),
  organizationId: Schema.String.annotate({ description: 'The organization the team belongs to' }),
  memberCount: Schema.Int.annotate({ description: 'How many members the team holds' }),
  createdAt: Schema.String.annotate({ description: 'When the team was created (ISO 8601)' }),
  updatedAt: Schema.String.annotate({ description: 'When the team last changed (ISO 8601)' }),
}).annotate({ identifier: 'Team' })

/** @public */
export type TeamResponse = typeof teamResponseSchema.Type

/**
 * `GET /api/auth/organization/list-team-members`, as answered to an organization
 * manager who is not on the team.
 */
export const teamMembersResponseSchema = Schema.Struct({
  members: Schema.Array(
    Schema.Struct({
      id: Schema.String.annotate({ description: 'Membership identifier' }),
      teamId: Schema.String.annotate({ description: 'Team identifier' }),
      userId: Schema.String.annotate({ description: 'User identifier' }),
      createdAt: Schema.NullOr(
        Schema.String.annotate({
          description: 'When the membership began (ISO 8601); null when it was not recorded',
        })
      ),
    })
  ).annotate({ description: 'Every member of the team' }),
})

/** @public */
export type TeamMembersResponse = typeof teamMembersResponseSchema.Type

// ============================================================================
// Two-step sign-in lockout
// ============================================================================

/**
 * Body of `POST /api/auth/two-factor/unlock`: the account whose locked
 * second step an administrator clears. Requires an administrator's session;
 * any other caller, and an account that does not exist, is answered 404.
 *
 * @public
 */
export const twoFactorUnlockRequestSchema = Schema.Struct({
  userId: Schema.String.annotate({
    description: 'The id of the account whose two-step sign-in lock is cleared',
  }).check(Schema.isMinLength(1)),
})

/** @public */
export type TwoFactorUnlockRequest = Schema.Schema.Type<typeof twoFactorUnlockRequestSchema>

/**
 * Answer of `POST /api/auth/two-factor/unlock`: the lock is cleared and the
 * account's count of wrong codes starts again from zero.
 *
 * @public
 */
export const twoFactorUnlockResponseSchema = Schema.Struct({
  success: Schema.Literal(true).annotate({ description: 'The two-step sign-in lock was cleared' }),
})

/** @public */
export type TwoFactorUnlockResponse = Schema.Schema.Type<typeof twoFactorUnlockResponseSchema>

/**
 * `POST /api/auth/admin/set-user-attributes` request: the account and the
 * values to set on it, `null` clearing one. The values are judged against
 * `auth.attributes` by the route, which names a refused attribute.
 */
export const adminSetUserAttributesRequestSchema = Schema.Struct({
  userId: Schema.String.annotate({ description: 'The account to change' }).pipe(
    Schema.check(Schema.isMinLength(1))
  ),
  attributes: Schema.Record(
    Schema.String,
    Schema.Union([Schema.String, Schema.Finite, Schema.Boolean, Schema.Null])
  ).annotate({ description: 'Each attribute to set, by name; `null` clears it' }),
})

/** `POST /api/auth/admin/set-user-attributes` response: the account's values as they now stand. */
export const adminSetUserAttributesResponseSchema = Schema.Struct({
  success: Schema.Literal(true),
  userId: Schema.String.annotate({ description: 'The account changed' }),
  attributes: Schema.Record(
    Schema.String,
    Schema.Union([Schema.String, Schema.Finite, Schema.Boolean])
  ).annotate({ description: 'Every value the account now holds' }),
})

/**
 * Wallet sign-in wire contracts (`POST /api/auth/wallet/nonce`,
 * `POST /api/auth/sign-in/wallet`).
 *
 * The client asks for a nonce, writes it into the message the wallet signs
 * (EIP-4361 for Ethereum, Sign-In With Solana for Solana), and sends the
 * message with its signature. The session answer is the ordinary sign-in
 * answer (`signInResponseSchema`).
 */

const walletChainSchema = Schema.Literals(['ethereum', 'solana']).annotate({
  description: 'The chain of the wallet signing in: ethereum or solana.',
})

/** @public */
export const walletNonceRequestSchema = Schema.Struct({
  chain: walletChainSchema,
}).annotate({ identifier: 'WalletNonceRequest' })

/** @public */
export type WalletNonceRequest = Schema.Schema.Type<typeof walletNonceRequestSchema>

/** @public */
export const walletNonceResponseSchema = Schema.Struct({
  nonce: Schema.String.annotate({
    description:
      'The value to write on the message’s Nonce line: letters and digits, used once, and only within five minutes of the message’s Issued At.',
  }),
}).annotate({ identifier: 'WalletNonceResponse' })

/** @public */
export type WalletNonceResponse = Schema.Schema.Type<typeof walletNonceResponseSchema>

/** @public */
export const walletSignInRequestSchema = Schema.Struct({
  chain: walletChainSchema,
  message: Schema.String.annotate({
    description:
      'The message the wallet signed, exactly as signed: an EIP-4361 message for ethereum, a Sign-In With Solana message for solana. Its domain is this app’s host, its URI an address of this app, its nonce one this app issued.',
  }).check(Schema.isMinLength(1), Schema.isMaxLength(4096)),
  signature: Schema.String.annotate({
    description:
      'The signature: 65 bytes in 0x-prefixed hex for ethereum (r, s, v), 64 bytes in base58 for solana.',
  }).check(Schema.isMinLength(1), Schema.isMaxLength(256)),
}).annotate({ identifier: 'WalletSignInRequest' })

/** @public */
export type WalletSignInRequest = Schema.Schema.Type<typeof walletSignInRequestSchema>
