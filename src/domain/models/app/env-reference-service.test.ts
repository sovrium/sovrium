/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  buildEnvLookup,
  declaredEnvValues,
  envReferencesIn,
  resolveEnvInString,
  resolveSecretInString,
} from './env-reference-service'

describe('buildEnvLookup', () => {
  test('holds declared variables only, never the rest of the operator environment', () => {
    const lookup = buildEnvLookup([{ key: 'BILLING_TOKEN' }], {
      BILLING_TOKEN: 'from-os',
      DATABASE_URL: 'postgres://secret',
    })
    expect(lookup).toEqual({ BILLING_TOKEN: 'from-os' })
  })

  test('prefers the operator value, then the declared default, then the empty string', () => {
    const lookup = buildEnvLookup(
      [{ key: 'SET' }, { key: 'EMPTY', default: 'fallback' }, { key: 'NONE' }],
      { SET: 'os', EMPTY: '' }
    )
    expect(lookup).toEqual({ SET: 'os', EMPTY: 'fallback', NONE: '' })
  })

  test('is empty when the app declares no variables', () => {
    expect(buildEnvLookup(undefined, { ANY: 'value' })).toEqual({})
  })

  test('leaves out a variable the server keeps for itself, with or without a default', () => {
    const declared = [
      { key: 'SMTP_PASS' },
      { key: 'AI_API_KEY', default: 'fallback' },
      { key: 'MCP_AUTH_TOKEN_REGISTRY', default: 'fallback' },
      { key: 'REGION' },
    ]
    const environment = { SMTP_PASS: 'mail-password', AI_API_KEY: '', REGION: 'brittany' }
    expect(buildEnvLookup(declared, environment)).toEqual({ REGION: 'brittany' })
  })
})

describe('declaredEnvValues', () => {
  test('holds every declared variable, those the server keeps for itself included', () => {
    expect(
      declaredEnvValues([{ key: 'SMTP_PASS' }, { key: 'REGION', default: 'brittany' }], {
        SMTP_PASS: 'mail-password',
      })
    ).toEqual({ SMTP_PASS: 'mail-password', REGION: 'brittany' })
  })
})

describe('resolveEnvInString', () => {
  test('replaces each reference with its lookup value and an unknown one with nothing', () => {
    expect(resolveEnvInString('$env.A:$env.B', { A: 'one' })).toBe('one:')
  })
})

describe('envReferencesIn', () => {
  test('lists each referenced name once, in order', () => {
    expect(envReferencesIn('$env.B-$env.A-$env.B')).toEqual(['B', 'A'])
  })

  test('is empty for a literal value', () => {
    expect(envReferencesIn('sk_test_123')).toEqual([])
  })
})

describe('resolveSecretInString', () => {
  test('resolves a credential whose every variable holds a value', () => {
    expect(resolveSecretInString('whsec_$env.SECRET', { SECRET: 'abc' })).toBe('whsec_abc')
    expect(resolveSecretInString('literal', {})).toBe('literal')
  })

  test('is empty when a variable it reads is empty, whatever literal surrounds it', () => {
    expect(resolveSecretInString('whsec_$env.SECRET', { SECRET: '' })).toBe('')
    expect(resolveSecretInString('$env.A:$env.B', { A: 'login', B: '' })).toBe('')
  })

  test('is empty when a variable it reads is not in the lookup', () => {
    expect(resolveSecretInString('tok_$env.MISSING', {})).toBe('')
  })
})
