/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * The enrolment page's path: the same rule as `auth.loginPage` (one leading
 * `/`, not followed by `/` or `\`, no query, fragment, backslash or
 * whitespace), since the engine redirects to it. Repeated here rather than
 * imported because `auth.ts` imports this file.
 */
const ENROL_PAGE_PATTERN = /^\/(?![/\\])[^\s?#\\]*$/

/**
 * Compulsory enrolment (`auth.twoFactor.required`).
 *
 * A person it covers who has no confirmed second factor still signs in, but
 * her session reaches only the enrolment routes, sign-out, the session read and
 * `enrolPage`: every other page sends her to `enrolPage`, every other API
 * request answers 404, and turning two-step verification off is refused while
 * it is required. `roles` narrows it to the listed roles; omitted, it covers
 * every account. Whether `enrolPage` is a declared page and each role a known
 * one is checked against the rest of the app, not here.
 */
export const TwoFactorRequirementSchema = Schema.Struct({
  enrolPage: Schema.String.pipe(
    Schema.annotate({
      description:
        'Path of the page where a person who must enrol sets up her second factor. Every other page sends her there until she has. A path on this app that the app declares as a page.',
      examples: ['/security', '/account/two-step'],
    }),
    Schema.check(
      Schema.makeFilter((value) =>
        ENROL_PAGE_PATTERN.test(value)
          ? true
          : `auth.twoFactor.required.enrolPage ${JSON.stringify(value)} must be a path on this app: it starts with a single / and carries no host, query, fragment or whitespace (e.g. "/security").`
      ),
      Schema.isPattern(ENROL_PAGE_PATTERN)
    )
  ),
  roles: Schema.optional(
    Schema.Array(
      Schema.String.pipe(
        Schema.annotate({ description: 'A role whose members must enrol' }),
        Schema.check(Schema.isMinLength(1))
      )
    ).pipe(
      Schema.annotate({
        description:
          'The roles whose members must enrol. Omitted, every account must. An empty list is refused.',
        defaultNote: 'every account',
        examples: [['admin'], ['admin', 'manager']],
      }),
      Schema.check(
        Schema.makeFilter((roles) =>
          roles.length > 0
            ? true
            : 'auth.twoFactor.required.roles is empty, so it would require nobody to enrol. List the roles that must enrol, or leave roles out to require every account.'
        )
      )
    )
  ),
}).pipe(
  Schema.annotate({
    title: 'Compulsory Two-Factor Enrolment',
    description:
      'Make a second factor compulsory, for every account or for the listed roles. A person without one is sent to the enrolment page and reaches nothing else until she has enrolled.',
    examples: [{ enrolPage: '/security' }, { enrolPage: '/security', roles: ['admin'] }],
  })
)

/** @public */
export type TwoFactorRequirement = Schema.Schema.Type<typeof TwoFactorRequirementSchema>

/**
 * Two-Factor Authentication Plugin Configuration
 *
 * Enables TOTP-based two-factor authentication.
 * Users can set up 2FA using authenticator apps.
 *
 * Configuration options:
 * - issuer: Name shown in authenticator apps (e.g., "MyApp")
 * - backupCodes: Generate backup codes for account recovery
 * - digits: Number of digits in TOTP code — 6 or 8 (default: 6)
 * - period: Time period for code rotation in seconds (default: 30)
 * - required: Make enrolment compulsory, for every account or listed roles
 *
 * @example
 * ```typescript
 * // Simple enable
 * { plugins: { twoFactor: true } }
 *
 * // With configuration
 * { plugins: { twoFactor: { issuer: 'MyApp', backupCodes: true } } }
 * ```
 */
export const TwoFactorConfigSchema = Schema.Union([
  Schema.Boolean,
  Schema.Struct({
    issuer: Schema.optional(
      Schema.String.pipe(
        Schema.annotate({
          description: 'Issuer name shown in authenticator apps',
          defaultNote: "the app's display name ($app.label)",
        })
      )
    ),
    backupCodes: Schema.optional(
      Schema.Boolean.pipe(Schema.annotate({ description: 'Generate backup codes for recovery' }))
    ),
    /**
     * TOTP code length. Narrowed to the two values the TOTP implementation
     * accepts: `Schema.between(4, 8)` also admitted 4, 5, 7 and non-integers
     * like 6.5, which the plugin then had to force through an unsound
     * `as 6 | 8` cast. Rejecting them here is the only feedback channel a
     * config author has.
     */
    digits: Schema.optional(
      Schema.Literals([6, 8]).pipe(
        Schema.annotate({ defaultNote: '6', description: 'Number of digits in TOTP code (6 or 8)' })
      )
    ),
    period: Schema.optional(
      Schema.Finite.pipe(
        Schema.annotate({ defaultNote: '30', description: 'Code rotation period in seconds' }),
        Schema.check(Schema.isGreaterThan(0))
      )
    ),
    phone: Schema.optional(
      Schema.Boolean.pipe(
        Schema.annotate({
          defaultNote: 'false',
          description:
            'Let a person whose account holds a confirmed phone number receive her second-step code by text message, through the SMS gateway the operator configures (SMS_GATEWAY_URL, SMS_ALLOWED_COUNTRY_CODES).',
        })
      )
    ),
    required: Schema.optional(TwoFactorRequirementSchema),
  }),
]).pipe(
  Schema.annotate({
    title: 'Two-Factor Authentication Configuration',
    description:
      'Two-factor authentication: an authenticator app (TOTP), backup codes, and optionally a code texted to a confirmed phone number',
    examples: [
      true,
      { issuer: 'MyApp', backupCodes: true },
      {
        issuer: 'MyApp',
        backupCodes: true,
        required: { enrolPage: '/security', roles: ['admin'] },
      },
    ],
  })
)

/** @public */
export type TwoFactorConfig = Schema.Schema.Type<typeof TwoFactorConfigSchema>
