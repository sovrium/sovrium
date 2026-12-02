/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Environment Variable Schema
 *
 * Defines an environment variable available to automations.
 * Values are NEVER logged in run history — only the key name appears.
 *
 * Referenced in action params as: $env.API_KEY
 */
export const EnvVarSchema = Schema.Struct({
  /** Environment variable key (uppercase snake_case) */
  key: Schema.String.pipe(
    Schema.annotate({
      description: 'Environment variable key (uppercase snake_case, e.g., API_KEY)',
    }),
    Schema.check(Schema.isPattern(/^[A-Z][A-Z0-9_]*$/))
  ),

  /** Human-readable description */
  description: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({ description: 'Description of what this env var is used for' })
    )
  ),

  /**
   * Whether this env var must be set. Defaults to `true`, and boot enforces the
   * default. It is resolved by `isEnvVarRequired`
   * (`application/use-cases/config/validate-required-env-vars.ts`) rather
   * than by a decoding default, so the console and the boot check read one
   * answer: a decoding transform under `EnvVarsSchema` would make a mistyped
   * `env:` report its identifier ("Expected EnvVars") instead of its shape
   * ("Expected array"), because the encoded array keeps the identifier and
   * drops the check.
   */
  required: Schema.optional(
    Schema.Boolean.pipe(
      Schema.annotate({
        description:
          'Whether this variable must be set. Defaults to true: an unset required variable refuses to boot.',
        default: true,
      })
    )
  ),

  /**
   * Where the operator's secret store holds this variable's value, as
   * `path#key`. Read at run time by automations, connections and the database
   * secrets only, from the store `SECRETS_PROVIDER` names, and kept for
   * `SECRETS_CACHE_SECONDS`.
   */
  fromStore: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          "Read this variable's value at run time from the operator's secret store (`SECRETS_PROVIDER`), as `path#key`: the secret at `path` and the key inside it, such as `billing/stripe#apiKey`. Only automations, connections and postgres.secrets may read such a variable. Without a secret store on the instance, it is read from the environment like any other.",
        examples: ['billing/stripe#apiKey'],
      }),
      Schema.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._/-]{0,255}#[A-Za-z0-9._-]{1,128}$/))
    )
  ),

  /** Default value if the env var is not set at runtime */
  default: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'Default value used when the environment variable is not set. If both required and default are provided, default acts as fallback.',
      })
    )
  ),

  /**
   * Whether `default` holds a credential. **Defaults to `true`** — omit it and
   * the default is treated as secret.
   *
   * The inverted default is deliberate and is the whole safety property. Every
   * config authored before this field existed keeps its current behaviour
   * (`default` redacted), so adding the field widens nothing on upgrade; making
   * a default visible is an explicit `secret: false` the author has to type.
   * The opposite polarity — visible unless marked — would silently expose every
   * existing `default` to the admin tier the moment this shipped.
   *
   * Why a per-declaration flag rather than a schema-level annotation: the
   * `secret` ANNOTATION flagged as the longer-term fix in
   * the admin config schema requirement marks a FIELD as always-credential-bearing
   * (`clientSecret`, `hmac.secret`, `password`). `app.env[].default` is not
   * statically one or the other — `default: '3000'` on `PORT` and
   * `default: 'sk_live_…'` on `STRIPE_KEY` are the same field, and only the
   * author knows which. A static annotation cannot express that, so the two
   * mechanisms are complementary rather than competing and this one does not
   * pre-empt that decision.
   *
   * Scope: this governs every operator-facing REFLECTION of the config — the
   * schema surface (`GET /api/admin/config/schema` → the configuration-as-booted
   * view at `/_admin/changelog?view=current`) and the environment viewer
   * (`GET /api/admin/env` → `/_admin/env`) alike. The viewer
   * echoes the literal as `defaultValue` for a variable declared
   * `secret: false`, and for nothing else. Presence reporting via `hasDefault`
   * stays unconditional and independent of this marker, so an absent
   * `defaultValue` always means withheld rather than undeclared.
   */
  secret: Schema.optional(
    Schema.Boolean.pipe(
      Schema.annotate({
        description:
          'Whether `default` holds a credential. Defaults to TRUE: omit it and the default is redacted wherever the config is reflected to an operator. Set `secret: false` to let a harmless default (a port, a region, a base URL) render verbatim in the configuration-as-booted view of the admin console (/_admin/changelog?view=current) instead of ***.',
      })
    )
  ),
}).pipe(
  Schema.annotate({
    identifier: 'EnvVar',
    title: 'Environment Variable',
    description: 'Environment variable definition for use in automation actions',
    examples: [
      { key: 'API_KEY', description: 'External API authentication key', required: true },
      { key: 'SLACK_WEBHOOK_URL', description: 'Slack incoming webhook URL', required: false },
      // A default the operator is meant to READ in the configuration-as-booted
      // view (/_admin/changelog?view=current). Without `secret: false` it
      // renders as `***`, which says "a credential lives here" about a port
      // number.
      { key: 'PORT', description: 'HTTP listen port', default: '3000', secret: false },
    ],
  })
)

export type EnvVar = Schema.Schema.Type<typeof EnvVarSchema>

/**
 * The key prefix of the platform sign-in variables ("Sign in with Sovrium
 * Cloud"), which the Cloud writes for an app it hosts. A config cannot declare
 * one: a declared key is readable as `$env.<KEY>` by every automation, and the
 * client secret must not be. Kept equal to `SOVRIUM_PLATFORM_SSO_PREFIX` of the
 * environment model by its unit test.
 */
export const RESERVED_ENV_KEY_PREFIX = 'SOVRIUM_PLATFORM_SSO_'

/**
 * Environment Variables Array
 */
export const EnvVarsSchema = Schema.Array(EnvVarSchema).pipe(
  Schema.annotate({
    identifier: 'EnvVars',
    title: 'Environment Variables',
    description: 'List of environment variables available to automations. Values are never logged.',
  }),
  Schema.check(
    Schema.makeFilter((vars) => {
      const keys = vars.map((v) => v.key)
      const uniqueKeys = new Set(keys)
      return keys.length === uniqueKeys.size || 'Environment variable keys must be unique'
    }),
    Schema.makeFilter((vars) => {
      const reserved = vars.find((v) => v.key.startsWith(RESERVED_ENV_KEY_PREFIX))
      return (
        reserved === undefined ||
        `Environment variable key '${reserved.key}' is reserved: keys starting with ${RESERVED_ENV_KEY_PREFIX} belong to Sign in with Sovrium Cloud and are set by the platform, not declared by the app`
      )
    })
  )
)

/** @public */
export type EnvVars = Schema.Schema.Type<typeof EnvVarsSchema>
