/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { PermissionValueSchema } from '@/domain/models/app/auth/permissions'

/**
 * Form Access
 *
 * Reuses the shared `PermissionValueSchema` (same model used by tables,
 * pages, buckets, automations, and agents):
 *
 * - `'all'` — Everyone (including unauthenticated users)
 * - `'authenticated'` — Any logged-in user
 * - `['admin', 'editor']` — Specific role names
 *
 * `redirectTo` sends a visitor who has NOT signed in, refused by the form's
 * gate, to sign in, with the form's address as the `redirect` return path, as
 * a page's access rule does. A signed-in reader without the role is answered
 * 404 (S1 anti-enumeration): a redirect would confirm the form exists to the
 * users it hides it from. The submission and step endpoints keep their status
 * (401 / 404), and a form without `redirectTo` answers a signed-out visitor 401.
 */
/**
 * A shared password, always read from a variable the app declares in `env`.
 *
 * A config file is committed, so a password written in it would be published:
 * only an `$env.NAME` reference is accepted. The variable must be declared in
 * `env` and may not declare a `default` (checked against the whole app). An
 * unset variable keeps the door shut: every password is refused.
 */
export const SharedPasswordReferenceSchema = Schema.String.annotate({
  description:
    'A shared password visitors type before they see what it guards, read from a variable the app declares in `env`, written `$env.NAME`. A literal password is refused, and so is a variable that declares a `default`: the value lives in the environment, never in the config. Changing the value locks every visitor out until they type the new one.',
  examples: ['$env.BOARD_SURVEY_PASSWORD'],
}).pipe(
  Schema.check(
    Schema.isPattern(/^\$env\.[A-Z][A-Z0-9_]*$/, {
      message:
        'password must be a reference to a declared environment variable, written $env.NAME; a literal password would be published with the config',
    })
  )
)

const EMAIL_DOMAIN_PATTERN =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/i

/**
 * The email domains a gate admits: an account whose CONFIRMED address ends in
 * one of them, matched exactly and in any letter case (a subdomain is another
 * domain), the grammar of `auth.domains`. Shared by a form's and a page's access.
 */
export const AccessEmailDomainsSchema = Schema.Array(
  Schema.String.annotate({
    description:
      'One email domain: the part of an address after the @, such as "atelier-marceau.example", with no @, wildcard, scheme or path.',
  }).pipe(
    Schema.check(
      Schema.isPattern(EMAIL_DOMAIN_PATTERN, {
        message:
          'emailDomains: write the part of an address after the @, such as "atelier-marceau.example", with no @, wildcard, scheme or path',
      })
    )
  )
)
  .annotate({
    description:
      'Admit only signed-in accounts whose confirmed address is in one of these email domains, matched exactly and in any letter case; a subdomain is another domain. An account whose address is not confirmed is outside every domain. Anyone else is answered 404, as for a form or page that does not exist. It narrows a sign-in, so `require` must ask for one.',
    examples: [['atelier-marceau.example', 'marceau-studio.example']],
  })
  .pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(50)))

const COUNTRY_CODE = Schema.String.annotate({
  description:
    'One country, by its ISO 3166-1 alpha-2 code in capitals, such as "FR" or "GB". Only assigned codes are accepted: "UK" and "EU" are refused.',
}).pipe(
  // The refusal quotes the code it refuses; the pattern after it is what the JSON Schema publishes.
  Schema.check(
    Schema.makeFilter(
      (code: string) =>
        /^[A-Z]{2}$/.test(code) ||
        `countries: "${code}" is not a country code; write a country as its ISO 3166-1 alpha-2 code in capitals, such as "FR"`
    ),
    Schema.isPattern(/^[A-Z]{2}$/, {
      message:
        'countries: write a country as its ISO 3166-1 alpha-2 code in capitals, such as "FR"',
    })
  )
)

const COUNTRY_LIST = Schema.Array(COUNTRY_CODE).pipe(
  Schema.check(Schema.isMinLength(1), Schema.isMaxLength(250))
)

/**
 * A gate on the country a visitor's address belongs to, read from the GeoIP
 * country database the operator names in `GEOIP_DATABASE`. Exactly one of
 * `block` and `allow` (checked by the form validation rules).
 */
export const AccessCountriesSchema = Schema.Struct({
  block: Schema.optional(
    COUNTRY_LIST.annotate({
      description:
        'Countries whose visitors are answered as if the form did not exist. An address the database places in no country is admitted.',
      examples: [['RU', 'KP']],
    })
  ),
  allow: Schema.optional(
    COUNTRY_LIST.annotate({
      description:
        'The only countries whose visitors are admitted; everyone else, an address the database places in no country included, is answered as if the form did not exist.',
      examples: [['FR', 'BE', 'CH', 'LU']],
    })
  ),
}).annotate({
  identifier: 'AccessCountries',
  title: 'Access Countries',
  description:
    'Admits or refuses a visitor by the country of the address the request comes from, read from the GeoIP country database named in `GEOIP_DATABASE`. Write `block` or `allow`, not both. Without a readable database every visitor is refused.',
})

/** @public */
export type AccessCountries = Schema.Schema.Type<typeof AccessCountriesSchema>

/**
 * The day a role stops admitting its members to a form: from midnight UTC of
 * `on` (or the instant written with its offset), an account admitted only by
 * this role is answered as if the form did not exist.
 */
export const AccessRoleExpirySchema = Schema.Struct({
  role: Schema.String.annotate({
    description: 'A role named in `require`.',
    examples: ['contractor'],
  }).pipe(Schema.check(Schema.isMinLength(1))),
  on: Schema.String.annotate({
    description:
      'When the role stops admitting its members: a date (`2026-12-31`, from midnight UTC that day) or an instant with its offset (`2026-12-31T18:00:00+01:00`).',
    examples: ['2026-12-31'],
  }).pipe(
    Schema.check(
      Schema.isPattern(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2}))?$/, {
        message:
          'expires: write a date as 2026-12-31, or an instant with its offset as 2026-12-31T18:00:00+01:00',
      })
    )
  ),
}).annotate({
  identifier: 'AccessRoleExpiry',
  title: 'Access Role Expiry',
  description: 'One role of `require` and the moment it stops admitting its members.',
})

/** @public */
export type AccessRoleExpiry = Schema.Schema.Type<typeof AccessRoleExpirySchema>

export const FormAccessSchema = Schema.Struct({
  /** Required access level. */
  require: PermissionValueSchema,
  /** A shared password typed before the form is shown. */
  password: Schema.optional(SharedPasswordReferenceSchema),
  /** Email domains a signed-in respondent's confirmed address must belong to. */
  emailDomains: Schema.optional(AccessEmailDomainsSchema),
  /** Admit or refuse a visitor by the country of their address. */
  countries: Schema.optional(AccessCountriesSchema),
  /** Roles of `require` that stop admitting their members on a given day. */
  expires: Schema.optional(
    Schema.Array(AccessRoleExpirySchema)
      .annotate({
        description:
          'Roles of `require` that stop admitting their members from a given day. An account still holding another role of `require` that has not expired keeps its access. Needs `require` to be a list of roles, each role named once.',
      })
      .pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(50)))
  ),
  /** Where a signed-out visitor the form refuses is sent to sign in. */
  redirectTo: Schema.optional(
    Schema.String.pipe(
      Schema.check(
        Schema.isPattern(/^\//, {
          message: 'Redirect path must start with /',
        })
      )
    ).annotate({
      description:
        'Where a signed-out visitor the form refuses is sent to sign in; a signed-in reader without the role is answered 404.',
      examples: ['/login', '/signup'],
    })
  ),
}).annotate({
  identifier: 'FormAccess',
  title: 'Form Access',
  description: 'Access control for a form. Reuses the shared permission model.',
})

/** @public */
export type FormAccess = Schema.Schema.Type<typeof FormAccessSchema>
