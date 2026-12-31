/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  envLookupAsRecorded,
  collectConnectionSecrets,
  redactSecretsForApp,
  redactSecretsForEnv,
  redactSecretsForRunHistory,
  redactSecretsInValue,
} from './redact-secrets'

describe('a declared variable the server keeps for itself', () => {
  test('is masked wherever a run prints it', () => {
    const envVars = [{ key: 'SMTP_PASS' }]
    const processEnv = { SMTP_PASS: 'mail-account-password' }
    const printed = { body: 'sent with mail-account-password' }
    const masked = { body: 'sent with ***' }
    expect(redactSecretsForEnv(printed, envVars, processEnv)).toEqual(masked)
    expect(redactSecretsForRunHistory(printed, envVars, processEnv, undefined)).toEqual(masked)
  })
})

describe('collectConnectionSecrets', () => {
  test('returns [] for undefined connections', () => {
    expect(collectConnectionSecrets(undefined)).toEqual([])
  })

  test('returns [] for empty connections array', () => {
    expect(collectConnectionSecrets([])).toEqual([])
  })

  test('extracts oauth2 clientSecret literal', () => {
    const conns = [
      {
        name: 'svc',
        type: 'oauth2',
        props: { clientId: 'public-id', clientSecret: 'sk-secret-abc-123' },
      },
    ]
    expect(collectConnectionSecrets(conns)).toEqual(['sk-secret-abc-123'])
  })

  test('extracts apiKey.key literal', () => {
    const conns = [{ name: 'k', type: 'apiKey', props: { key: 'sk-test-key-abc123' } }]
    expect(collectConnectionSecrets(conns)).toEqual(['sk-test-key-abc123'])
  })

  test('extracts basic.password literal (but not username)', () => {
    const conns = [
      { name: 'b', type: 'basic', props: { username: 'alice', password: 'super-secret-pw' } },
    ]
    expect(collectConnectionSecrets(conns)).toEqual(['super-secret-pw'])
  })

  test('extracts bearer.token literal', () => {
    const conns = [{ name: 't', type: 'bearer', props: { token: 'token-xyz' } }]
    expect(collectConnectionSecrets(conns)).toEqual(['token-xyz'])
  })

  test('skips $env.X references (they are env-bound, redacted by env path)', () => {
    const conns = [
      {
        name: 'svc',
        type: 'oauth2',
        props: { clientId: '$env.CLIENT_ID', clientSecret: '$env.CLIENT_SECRET' },
      },
      { name: 'k', type: 'apiKey', props: { key: '$env.API_KEY' } },
    ]
    expect(collectConnectionSecrets(conns)).toEqual([])
  })

  test('mixes literals and env refs (literals only)', () => {
    const conns = [
      {
        name: 'svc',
        type: 'oauth2',
        props: { clientId: '$env.CID', clientSecret: 'literal-secret' },
      },
      { name: 'k', type: 'apiKey', props: { key: '$env.K' } }, // skipped
      { name: 'b', type: 'bearer', props: { token: 'literal-bearer' } },
    ]
    expect([...collectConnectionSecrets(conns)].sort()).toEqual(
      ['literal-secret', 'literal-bearer'].sort()
    )
  })

  test('skips empty-string secret values (would replace everything)', () => {
    const conns = [
      { name: 'svc', type: 'oauth2', props: { clientId: 'x', clientSecret: '' } },
      { name: 'k', type: 'apiKey', props: { key: '' } },
    ]
    expect(collectConnectionSecrets(conns)).toEqual([])
  })

  test('handles unknown connection type defensively (skipped)', () => {
    const conns = [{ name: 'weird', type: 'custom', props: { secret: 'x' } }]
    expect(collectConnectionSecrets(conns)).toEqual([])
  })

  test('handles connection without props field defensively', () => {
    const conns = [{ name: 'no-props', type: 'apiKey' }]
    expect(collectConnectionSecrets(conns)).toEqual([])
  })

  test('multiple connections of same type', () => {
    const conns = [
      { name: 'a', type: 'apiKey', props: { key: 'key-a' } },
      { name: 'b', type: 'apiKey', props: { key: 'key-b' } },
    ]
    expect([...collectConnectionSecrets(conns)].sort()).toEqual(['key-a', 'key-b'].sort())
  })
})

describe('redactSecretsForApp (connection literal scrubbing)', () => {
  const envVars = [{ key: 'API_TOKEN', default: undefined }] as const
  const processEnv = { API_TOKEN: 'env-secret-value' }

  test('redacts a literal connection secret from an error message', () => {
    const conns = [{ name: 'svc', type: 'apiKey', props: { key: 'sk-test-key-abc123' } }]
    const errorMessage =
      'Request failed: HTTP 401 from upstream. headers: { Authorization: "Bearer sk-test-key-abc123" }'
    const result = redactSecretsForApp(errorMessage, envVars, processEnv, conns)
    expect(result).toBe(
      'Request failed: HTTP 401 from upstream. headers: { Authorization: "Bearer ***" }'
    )
  })

  test('redacts oauth2 clientSecret literal', () => {
    const conns = [
      {
        name: 'g',
        type: 'oauth2',
        props: { clientId: 'public-id', clientSecret: 'literal-secret-xyz' },
      },
    ]
    const msg = 'Token request body: client_id=public-id&client_secret=literal-secret-xyz'
    const result = redactSecretsForApp(msg, envVars, processEnv, conns)
    // Only the secret is redacted; clientId is not a secret.
    expect(result).toBe('Token request body: client_id=public-id&client_secret=***')
  })

  test('redacts both env values AND connection literals in a single pass', () => {
    const conns = [{ name: 'svc', type: 'apiKey', props: { key: 'literal-key-abc' } }]
    const msg = 'Failed: env=env-secret-value, header=literal-key-abc'
    const result = redactSecretsForApp(msg, envVars, processEnv, conns)
    expect(result).toBe('Failed: env=***, header=***')
  })

  test('does not double-redact env-bound connection secrets', () => {
    // When clientSecret is '$env.X', the env path scrubs it; the connection
    // path skips it. The output has exactly one '***' per occurrence.
    const conns = [
      {
        name: 'svc',
        type: 'oauth2',
        props: { clientId: 'pub', clientSecret: '$env.API_TOKEN' },
      },
    ]
    const msg = 'Bad creds: env-secret-value used for clientSecret'
    const result = redactSecretsForApp(msg, envVars, processEnv, conns)
    expect(result).toBe('Bad creds: *** used for clientSecret')
  })

  test('passes through non-string values unchanged when no secrets configured', () => {
    expect(redactSecretsForApp({ a: 1 }, undefined, {}, undefined)).toEqual({ a: 1 })
  })

  test('walks nested objects recursively (props arrays/records)', () => {
    const conns = [{ name: 'svc', type: 'bearer', props: { token: 'bearer-secret' } }]
    const value = {
      response: {
        headers: { Authorization: 'Bearer bearer-secret' },
        body: ['some text', 'more bearer-secret leaked'],
      },
    }
    const result = redactSecretsForApp(value, undefined, {}, conns)
    expect(result).toEqual({
      response: {
        headers: { Authorization: 'Bearer ***' },
        body: ['some text', 'more *** leaked'],
      },
    })
  })

  test('connection redaction works with no env vars declared', () => {
    const conns = [{ name: 'k', type: 'apiKey', props: { key: 'literal-only' } }]
    const result = redactSecretsForApp('header=literal-only', undefined, {}, conns)
    expect(result).toBe('header=***')
  })

  test('basic.password is redacted but username is not', () => {
    const conns = [
      { name: 'b', type: 'basic', props: { username: 'alice', password: 'super-secret-pw' } },
    ]
    const msg = 'Login failed: alice:super-secret-pw'
    const result = redactSecretsForApp(msg, undefined, {}, conns)
    expect(result).toBe('Login failed: alice:***')
  })

  test('preserves backward compatibility with redactSecretsForEnv (env-only callers)', () => {
    // A caller that supplies no connections gets the env-only redaction.
    const result = redactSecretsForEnv('leaked env-secret-value', envVars, processEnv)
    expect(result).toBe('leaked ***')
  })
})

describe('redactSecretsForEnv — the `secret: false` opt-out', () => {
  const BASE_URL = 'https://api.pappers.fr/v2'

  test('leaves a default declared `secret: false` verbatim', () => {
    const vars = [{ key: 'PAPPERS_BASE_URL', default: BASE_URL, secret: false }]
    expect(redactSecretsForEnv(`upstream=${BASE_URL}`, vars, {})).toBe(`upstream=${BASE_URL}`)
  })

  test('still redacts a sibling secret in the same config', () => {
    const vars = [
      { key: 'PAPPERS_BASE_URL', default: BASE_URL, secret: false },
      { key: 'STRIPE_KEY', default: 'sk_live_4f19', secret: true },
      { key: 'LEGACY_TOKEN', default: 'tok_8c22' },
    ]
    expect(redactSecretsForEnv(`${BASE_URL} sk_live_4f19 tok_8c22`, vars, {})).toBe(
      `${BASE_URL} *** ***`
    )
  })

  test('hides an OPERATOR-supplied value even on a `secret: false` variable', () => {
    // The marker is scoped to the DEFAULT the author wrote and inspected. What
    // the operator put in the environment is not that value, so it stays hidden.
    const vars = [{ key: 'PAPPERS_BASE_URL', default: BASE_URL, secret: false }]
    const processEnv = { PAPPERS_BASE_URL: 'https://internal.example/secret-path' }
    expect(
      redactSecretsForEnv('upstream=https://internal.example/secret-path', vars, processEnv)
    ).toBe('upstream=***')
  })

  test('fails closed on a collision — a value a SECRET variable also holds keeps redacting', () => {
    // Unredacting the shared string would expose the other variable's value,
    // so an ambiguous case must resolve towards hiding.
    const vars = [
      { key: 'TENANT', default: 'acme-billing', secret: false },
      { key: 'API_KEY', default: 'acme-billing' },
    ]
    expect(redactSecretsForEnv('tenant acme-billing', vars, {})).toBe('tenant ***')
  })
})

/**
 * An unresolved `$env.X` is a POINTER when the author declared it, and a
 * credential when the operator supplied it.
 *
 * The first half is the rule this file already applies to connection secrets and
 * `redact-app-config.ts` states outright: a variable NAME is not a credential, and
 * masking it only hides which variable feeds a field. The second half is the
 * direction that must never fail — a filter reading the string alone treats an
 * OS-supplied value that happens to contain `$env.` as a declaration and opts a
 * real secret out of redaction for the rest of the run.
 *
 * Provenance decides, the same way `buildEnvLookup` decides the value itself: a
 * non-empty OS value wins.
 */
describe('redactSecretsForEnv — an `$env.X` value, by provenance', () => {
  test('leaves a DECLARED DEFAULT that is still a reference verbatim', () => {
    const vars = [{ key: 'DISPATCH_TOKEN', default: '$env.UPSTREAM_TOKEN' }]

    // Without the drop, the substring pass paints `***` over the variable name
    // wherever it appears — including in the very message telling the operator
    // which variable to set.
    expect(redactSecretsForEnv('set DISPATCH_TOKEN=$env.UPSTREAM_TOKEN', vars, {})).toBe(
      'set DISPATCH_TOKEN=$env.UPSTREAM_TOKEN'
    )
  })

  test('still redacts an OS-SUPPLIED value that looks like a reference', () => {
    // The operator's own string, whatever it resembles. Dropping this entry would
    // unmask a credential on the strength of its spelling.
    const vars = [{ key: 'DISPATCH_TOKEN', default: 'tok_declared' }]
    const processEnv = { DISPATCH_TOKEN: '$env.LOOKS_LIKE_A_REFERENCE' }

    expect(redactSecretsForEnv('sent $env.LOOKS_LIKE_A_REFERENCE', vars, processEnv)).toBe(
      'sent ***'
    )
  })

  test('an empty OS value is not a supplied one, so the default still decides', () => {
    // `buildEnvLookup` treats `''` as absent, and so must this — otherwise the two
    // disagree about which value is in force.
    const vars = [{ key: 'DISPATCH_TOKEN', default: '$env.UPSTREAM_TOKEN' }]

    expect(redactSecretsForEnv('$env.UPSTREAM_TOKEN', vars, { DISPATCH_TOKEN: '' })).toBe(
      '$env.UPSTREAM_TOKEN'
    )
  })

  test('the variable a default points AT is still scrubbed, under its own name', () => {
    // Which is why dropping the pointer unmasks nothing real.
    const vars = [
      { key: 'DISPATCH_TOKEN', default: '$env.UPSTREAM_TOKEN' },
      { key: 'UPSTREAM_TOKEN', default: 'tok_real_secret' },
    ]

    expect(redactSecretsForEnv('$env.UPSTREAM_TOKEN tok_real_secret', vars, {})).toBe(
      '$env.UPSTREAM_TOKEN ***'
    )
  })
})

/**
 * Run history masks the secrets, whole, and nothing else: a `secret: false`
 * variable shows whatever the source of its value, a value under six
 * characters is never masked, and the longest value is replaced first.
 */
describe('redactSecretsForRunHistory', () => {
  const vars = [
    { key: 'DEMO_SLUG', secret: false },
    { key: 'REGION', default: 'eu-west-3', secret: false },
    { key: 'BILLING_ACCOUNT', secret: false },
    { key: 'BILLING_KEY' },
    { key: 'API_TOKEN' },
  ]
  const processEnv = {
    DEMO_SLUG: 'demo-org',
    BILLING_ACCOUNT: 'acme-billing-live',
    BILLING_KEY: 'acme-billing-live',
    API_TOKEN: 'tok-live-9f8e7d6c',
  }
  const text = 'demo-org eu-west-3 acme-billing-live tok-live-9f8e7d6c'

  test('shows a secret: false value from the environment or its default, masks the rest', () => {
    expect(redactSecretsForRunHistory(text, vars, processEnv, undefined)).toBe(
      'demo-org eu-west-3 *** ***'
    )
  })

  test('the admin config view and the boot ledger still hide an operator-supplied value', () => {
    expect(redactSecretsForApp(text, vars, processEnv, undefined)).toBe('*** eu-west-3 *** ***')
  })

  test('masks a value that IS a short secret, but never one inside other text', () => {
    const short = [{ key: 'DOOR_PIN' }, { key: 'DEMO_NUM', secret: false }]
    const env = { DOOR_PIN: '4821', DEMO_NUM: '3' }
    const out = { pin: '4821', badge: 'badge 48210 issued', num: '3' }
    expect(redactSecretsForRunHistory(out, short, env, undefined)).toEqual({
      pin: '***',
      badge: 'badge 48210 issued',
      num: '3',
    })
    expect(redactSecretsForApp({ pin: '4821' }, short, env, undefined)).toEqual({ pin: '***' })
    const conns = [{ type: 'bearer', props: { token: 'tk-42' } }]
    expect(redactSecretsForApp(['tk-42', 'id tk-42'], undefined, {}, conns)).toEqual([
      '***',
      'id tk-42',
    ])
  })

  test('never masks a value shorter than six characters inside other text', () => {
    const short = [{ key: 'DEMO_NUM' }, { key: 'DOOR_PIN' }, { key: 'PORTAL_KEY' }]
    const env = { DEMO_NUM: '3', DOOR_PIN: '4821', PORTAL_KEY: 'sk-live-12345' }
    expect(
      redactSecretsForRunHistory(
        'browser step 3, pin 4821, run 1cdb939d-a8f1, key sk-live-12345',
        short,
        env,
        undefined
      )
    ).toBe('browser step 3, pin 4821, run 1cdb939d-a8f1, key ***')
    expect(redactSecretsForApp('browser step 3', short, env, undefined)).toBe('browser step 3')
  })

  test('masks a secret whole even when another secret is part of it', () => {
    const nested = [{ key: 'KEY_PREFIX' }, { key: 'PORTAL_KEY' }]
    const env = { KEY_PREFIX: 'live-12', PORTAL_KEY: 'sk-live-12345' }
    expect(redactSecretsForRunHistory('live-12 sk-live-12345', nested, env, undefined)).toBe(
      '*** ***'
    )
  })

  test('a connection literal and an env value are each masked whole, whichever holds the other', () => {
    const conns = [{ type: 'bearer', props: { token: 'live-12' } }]
    const nested = [{ key: 'PORTAL_KEY' }]
    const env = { PORTAL_KEY: 'sk-live-12345' }
    expect(redactSecretsForApp('sk-live-12345', nested, env, conns)).toBe('***')
  })
})

describe('redactSecretsForRunHistory — what a secret: false value never unmasks', () => {
  test('a secret: false value the environment sets to a connection secret stays masked', () => {
    const vars = [{ key: 'PORTAL_LABEL', secret: false }]
    const conns = [{ type: 'bearer', props: { token: 'tok-live-9f8e7d6c' } }]
    expect(
      redactSecretsForRunHistory(
        'label tok-live-9f8e7d6c',
        vars,
        { PORTAL_LABEL: 'tok-live-9f8e7d6c' },
        conns
      )
    ).toBe('label ***')
  })

  test('a secret inside a secret: false value is still masked, the rest shows', () => {
    const vars = [{ key: 'PORTAL_URL', secret: false }, { key: 'PORTAL_TOKEN' }]
    const env = {
      PORTAL_URL: 'https://portal.example.com/?t=tok-live-9f8e7d6c',
      PORTAL_TOKEN: 'tok-live-9f8e7d6c',
    }
    expect(redactSecretsForRunHistory(env.PORTAL_URL, vars, env, undefined)).toBe(
      'https://portal.example.com/?t=***'
    )
  })
})

describe('redactSecretsInValue — the write-only masking', () => {
  test('masks a value whatever its length', () => {
    expect(redactSecretsInValue('pin 4821', { pin: '4821' })).toBe('pin ***')
  })

  test('masks a short value inside other text too, and a whole one', () => {
    expect(redactSecretsInValue(['4821', 'badge 48210 issued'], { pin: '4821' })).toEqual([
      '***',
      'badge ***0 issued',
    ])
  })

  test('never masks the empty string', () => {
    expect(redactSecretsInValue('unchanged', { empty: '' })).toBe('unchanged')
  })
})

describe('envLookupAsRecorded — what a run record renders from', () => {
  const envVars = [
    { key: 'LEDGER_API_KEY' },
    { key: 'REGION', secret: false, default: 'eu-west-3' },
    { key: 'EMPTY' },
  ] as never
  const processEnv = { LEDGER_API_KEY: 'ldg_live_m4rq7vxc2lp9zt8w' }
  const lookup = {
    LEDGER_API_KEY: 'ldg_live_m4rq7vxc2lp9zt8w',
    REGION: 'eu-west-3',
    EMPTY: '',
  }

  test('a value the run history masks is already *** before any helper reads it', () => {
    expect(envLookupAsRecorded(lookup, envVars, processEnv, undefined)['LEDGER_API_KEY']).toBe(
      '***'
    )
  })

  test('a variable declared secret: false, and an empty value, are kept as they are', () => {
    const recorded = envLookupAsRecorded(lookup, envVars, processEnv, undefined)
    expect(recorded['REGION']).toBe('eu-west-3')
    expect(recorded['EMPTY']).toBe('')
  })

  test('a value that holds a literal connection secret is masked whole', () => {
    const recorded = envLookupAsRecorded(
      { AUTH_HEADER: 'Bearer sk-literal-connection-token' },
      [{ key: 'AUTH_HEADER', secret: false }] as never,
      { AUTH_HEADER: 'Bearer sk-literal-connection-token' },
      [{ type: 'bearer', props: { token: 'sk-literal-connection-token' } }]
    )
    expect(recorded['AUTH_HEADER']).toBe('***')
  })
})
