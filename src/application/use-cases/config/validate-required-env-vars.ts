/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { MissingRequiredEnvVarError } from '@/application/errors/missing-required-env-var-error'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { namesSecretStore } from '@/domain/models/process-env/secret-store'
import type { EnvVar } from '@/domain/models/app/env'

/**
 * Whether a declared environment variable must be set.
 *
 * `required` defaults to `true`: an entry that omits it is required, and only
 * an explicit `required: false` declares an optional variable. This is the one
 * reading of the flag — the boot check below and the operator console
 * (`env-status.ts`) both call it, so they cannot disagree about what an omitted
 * flag means.
 */
export const isEnvVarRequired = (envVar: Pick<EnvVar, 'required'>): boolean =>
  envVar.required !== false

/**
 * Validate that every required env var — `required` defaults to `true`
 * ({@link isEnvVarRequired}), so an entry that omits it is required too — is
 * either:
 * - present in the OS environment (`process.env[key]`), OR
 * - has a `default` value defined in the app schema.
 *
 * Returns an Effect that fails with {@link MissingRequiredEnvVarError} listing
 * every missing required key. Otherwise it succeeds with `void`.
 *
 * Reads the environment from the `ProcessEnv` service, so a test provides its
 * own without touching the global.
 *
 * Resolution order at runtime:
 * 1. `process.env[key]` (set by deployment platform)
 * 2. `default` value from schema (fallback)
 * 3. `undefined` — fails fast at startup unless declared `required: false`
 */
export const validateRequiredEnvVars = (
  envVars: ReadonlyArray<EnvVar> | undefined
): Effect.Effect<void, MissingRequiredEnvVarError> =>
  ProcessEnv.pipe(
    Effect.flatMap((env) => {
      const message = missingVariablesMessage(envVars, env)
      // Only the REFUSAL opens a span: the satisfied case did no work, the refusal
      // is a boot that stopped.
      return message === undefined
        ? Effect.void
        : Effect.fail(new MissingRequiredEnvVarError(message)).pipe(
            Effect.withSpan('env.validate-required-env-vars')
          )
    })
  )

/** The sentence naming every required variable left unset, or `undefined`. */
const missingVariablesMessage = (
  envVars: ReadonlyArray<EnvVar> | undefined,
  env: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const missing = (envVars ?? [])
    .filter(isEnvVarRequired)
    .filter((v) => v.default === undefined)
    // With a secret store, a `fromStore` variable is read from it at run time, not from here.
    .filter((v) => v.fromStore === undefined || !namesSecretStore(env))
    .filter((v) => {
      const value = env[v.key]
      return value === undefined || value === ''
    })
    .map((v) => v.key)
  if (missing.length === 0) return undefined
  return missing.length === 1
    ? `Required environment variable is not set: ${missing[0]}`
    : `Required environment variables are not set: ${missing.join(', ')}`
}

/** One `env` entry of a config document, as a host needs it: its name, and whether it must be set. */
export interface DeclaredEnvVar {
  readonly key: string
  /** Required and with no `default`: a host that does not set it cannot boot the app. */
  readonly mustBeSet: boolean
  /** What the entry says it is for, when it says so. */
  readonly description?: string
}

/**
 * The `env` entries of a config DOCUMENT (the validated config as written, not
 * decoded), in declaration order. An entry that is not an object with a string
 * `key` is skipped: the document was validated before it reaches here.
 */
export const declaredEnvOf = (
  document: Readonly<Record<string, unknown>>
): readonly DeclaredEnvVar[] => {
  const entries = document['env']
  if (!Array.isArray(entries)) return []
  return entries.flatMap((entry: unknown) => {
    if (entry === null || typeof entry !== 'object') return []
    const {
      key,
      required,
      default: fallback,
      description,
    } = entry as Readonly<Record<string, unknown>>
    if (typeof key !== 'string') return []
    const flag = required === false ? { required: false } : {}
    const said = typeof description === 'string' && description.trim() !== '' ? description : ''
    return [
      {
        key,
        mustBeSet: isEnvVarRequired(flag) && fallback === undefined,
        ...(said === '' ? {} : { description: said.trim() }),
      },
    ]
  })
}

/**
 * The NAMES of the variables a config needs to boot — every `env` entry with
 * no `default` whose `required` is not `false` — in declaration order. Never a
 * value: a bundle carries this list so a host can refuse what it could not start.
 */
export const requiredEnvNamesOf = (
  document: Readonly<Record<string, unknown>>
): readonly string[] =>
  declaredEnvOf(document)
    .filter((entry) => entry.mustBeSet)
    .map((entry) => entry.key)
