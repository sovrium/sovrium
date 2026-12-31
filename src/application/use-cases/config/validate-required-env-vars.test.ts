/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit, Schema } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { EnvVarsSchema } from '@/domain/models/app/env'
import {
  declaredEnvOf,
  isEnvVarRequired,
  requiredEnvNamesOf,
  validateRequiredEnvVars,
} from './validate-required-env-vars'

/** Decode authored entries the way boot does, so `required` gets its default. */
const decode = (entries: ReadonlyArray<Readonly<Record<string, unknown>>>) =>
  Schema.decodeUnknownSync(EnvVarsSchema)(entries)

/** The refusal message, or `undefined` when the check passes. */
const refusal = (
  entries: ReadonlyArray<Readonly<Record<string, unknown>>>,
  processEnv: Readonly<Record<string, string | undefined>> = {}
): string | undefined =>
  Effect.runSync(
    validateRequiredEnvVars(decode(entries)).pipe(
      Effect.provideService(ProcessEnv, processEnv),
      Effect.match({ onFailure: (error) => String(error.cause), onSuccess: () => undefined })
    )
  )

describe('validateRequiredEnvVars', () => {
  test('an entry with no `required` is required: unset, it refuses and names the key', () => {
    expect(refusal([{ key: 'API_KEY' }])).toBe('Required environment variable is not set: API_KEY')
  })

  test('`required: false` is the only way to declare an optional variable', () => {
    expect(refusal([{ key: 'API_KEY', required: false }])).toBeUndefined()
  })

  test('a value in the environment satisfies it', () => {
    expect(refusal([{ key: 'API_KEY' }], { API_KEY: 'k' })).toBeUndefined()
  })

  test('an empty value counts as unset', () => {
    expect(refusal([{ key: 'API_KEY' }], { API_KEY: '' })).toBe(
      'Required environment variable is not set: API_KEY'
    )
  })

  test('a declared default is the fallback', () => {
    expect(refusal([{ key: 'REGION', required: true, default: 'eu-west' }])).toBeUndefined()
  })

  test('every missing key is named at once', () => {
    expect(refusal([{ key: 'A_KEY' }, { key: 'B_KEY', required: false }, { key: 'C_KEY' }])).toBe(
      'Required environment variables are not set: A_KEY, C_KEY'
    )
  })

  test('no declarations, nothing to check', () => {
    expect(
      Exit.isSuccess(
        Effect.runSyncExit(
          validateRequiredEnvVars(undefined).pipe(Effect.provideService(ProcessEnv, {}))
        )
      )
    ).toBe(true)
  })
})

describe('isEnvVarRequired', () => {
  test('an entry that omits the flag is required — the documented default', () => {
    expect(isEnvVarRequired({})).toBe(true)
  })

  test('only an explicit false is optional', () => {
    expect(isEnvVarRequired({ required: true })).toBe(true)
    expect(isEnvVarRequired({ required: false })).toBe(false)
  })

  test('a present undefined reads as omitted, not as false', () => {
    expect(isEnvVarRequired({ required: undefined })).toBe(true)
  })
})

describe('declaredEnvOf / requiredEnvNamesOf', () => {
  const document = {
    name: 'crm',
    env: [
      { key: 'BREVO_API_KEY', description: 'Sends the reminders' },
      { key: 'HELLOASSO_CLIENT_ID', required: true },
      { key: 'SUPPORT_EMAIL', default: 'support@example.com' },
      { key: 'ANALYTICS_SITE_ID', required: false },
    ],
  }

  test('reads every entry in declaration order, marking those a host must set, with what it is for', () => {
    expect(declaredEnvOf(document)).toEqual([
      { key: 'BREVO_API_KEY', mustBeSet: true, description: 'Sends the reminders' },
      { key: 'HELLOASSO_CLIENT_ID', mustBeSet: true },
      { key: 'SUPPORT_EMAIL', mustBeSet: false },
      { key: 'ANALYTICS_SITE_ID', mustBeSet: false },
    ])
  })

  test('names only the required variables with no default', () => {
    expect(requiredEnvNamesOf(document)).toEqual(['BREVO_API_KEY', 'HELLOASSO_CLIENT_ID'])
  })

  test('a config with no env requires nothing', () => {
    expect(requiredEnvNamesOf({ name: 'crm' })).toEqual([])
    expect(declaredEnvOf({ name: 'crm', env: 'oops' })).toEqual([])
  })
})
