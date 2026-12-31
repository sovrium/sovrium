/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  ENV_VALUE_MASK,
  envConfigResponseSchema,
  envDefaultStateSchema,
  envValueSourceSchema,
  envVarStatusSchema,
  type EnvVarStatus,
} from './env'

// `satisfies` (not `:`) so the literal types survive — `masked` must stay `'***'`
// rather than widening to `string`, which is the whole point of the contract.
const SET_VAR = {
  key: 'STRIPE_API_KEY',
  description: 'Stripe secret key for the billing automation',
  required: true,
  hasDefault: false,
  defaultState: 'none',
  isSet: true,
  source: 'environment',
  masked: ENV_VALUE_MASK,
  usedBy: ["Automation 'charge-customer' action 'createCharge' props.headers.Authorization"],
} satisfies EnvVarStatus

describe('ENV_VALUE_MASK', () => {
  test('matches the placeholder redactSecretsForEnv substitutes', () => {
    expect(ENV_VALUE_MASK).toBe('***')
  })
})

describe('envValueSourceSchema', () => {
  test.each(['environment', 'default', 'unset'])('accepts the %s rung', (rung) => {
    expect(decodeOrThrow(envValueSourceSchema)(rung)).toBe(rung)
  })

  test('rejects a rung outside the documented resolution order', () => {
    // `buildEnvLookup` has exactly three outcomes. A fourth label would mean the
    // endpoint reports a resolution path the runtime cannot actually take.
    expect(() => decodeOrThrow(envValueSourceSchema)('vault')).toThrow()
  })
})

describe('envVarStatusSchema', () => {
  test('accepts a variable resolved from the OS environment', () => {
    expect(decodeOrThrow(envVarStatusSchema)(SET_VAR)).toEqual(SET_VAR)
  })

  test('accepts an unset variable reporting a null mask', () => {
    const parsed = decodeOrThrow(envVarStatusSchema)({
      key: 'OPTIONAL_WEBHOOK_URL',
      required: false,
      hasDefault: false,
      defaultState: 'none',
      isSet: false,
      source: 'unset',
      masked: null,
      usedBy: [],
    })
    expect(parsed.masked).toBeNull()
    expect(parsed.usedBy).toEqual([])
    expect(parsed.description).toBeUndefined()
  })

  test('accepts a variable coasting on its declared default', () => {
    const parsed = decodeOrThrow(envVarStatusSchema)({
      key: 'PORT',
      required: false,
      hasDefault: true,
      defaultState: 'withheld',
      isSet: true,
      source: 'default',
      masked: ENV_VALUE_MASK,
      usedBy: [],
    })
    expect(parsed.source).toBe('default')
    expect(parsed.hasDefault).toBe(true)
  })

  test('rejects a mask that is not the fixed placeholder', () => {
    // The contract is a CONSTANT, not "some masked-looking string". A
    // length-preserving mask (`'*'.repeat(n)`) must fail here, because that is
    // exactly the length oracle the fixed width exists to prevent.
    expect(() => decodeOrThrow(envVarStatusSchema)({ ...SET_VAR, masked: '**********' })).toThrow()
  })

  test('rejects a raw value smuggled into the mask field', () => {
    expect(() =>
      decodeOrThrow(envVarStatusSchema)({ ...SET_VAR, masked: 'sk_live_9z8y7x' })
    ).toThrow()
  })

  test('carries no value-bearing field beyond the author-gated default', () => {
    // Structural guard: the response cannot leak a value it has no field for.
    // If a future edit adds `value`, or a second unguarded literal, this fails
    // and forces the author back to the redaction condition.
    //
    // `defaultValue` is the ONE admitted exception, and it is admitted because
    // it SATISFIES that condition rather than bypassing it: it is emitted only
    // for a variable the author marked `secret: false`, and the marker defaults
    // to `true`, so a config that never heard of it withholds every default.
    // The gating itself is a use-case invariant this schema cannot express — it
    // is pinned end-to-end by the admin config env specs rather than here.
    //
    // A resolved OS-environment value has no field at all. `storeReference` is
    // the config's own `path#key`, where the store holds a variable: an
    // address, never a value. `usedByPlaces` names the same places as `usedBy`,
    // in words: places, never a value.
    const fields = Object.keys(envVarStatusSchema.fields).sort()
    expect(fields).toEqual([
      'defaultState',
      'defaultValue',
      'description',
      'hasDefault',
      'isSet',
      'key',
      'masked',
      'required',
      'source',
      'storeReference',
      'usedBy',
      'usedByPlaces',
    ])
  })

  test('omits defaultValue entirely when the default is withheld', () => {
    // The withheld case must be REPRESENTABLE as absence, not as an empty
    // string: '' is itself a legal default, so `defaultValue: ''` has to keep
    // meaning "the default is the empty string", never "withheld".
    const parsed = decodeOrThrow(envVarStatusSchema)({ ...SET_VAR, hasDefault: true })
    expect(parsed.defaultValue).toBeUndefined()
    expect(parsed.hasDefault).toBe(true)
  })

  test('accepts an empty-string defaultValue as a real value, not as "withheld"', () => {
    const parsed = decodeOrThrow(envVarStatusSchema)({
      ...SET_VAR,
      hasDefault: true,
      defaultValue: '',
    })
    expect(parsed.defaultValue).toBe('')
  })

  test('rejects a non-string defaultValue', () => {
    expect(() =>
      decodeOrThrow(envVarStatusSchema)({ ...SET_VAR, hasDefault: true, defaultValue: 3000 })
    ).toThrow()
  })

  test('rejects a key that is not uppercase snake_case', () => {
    expect(() => decodeOrThrow(envVarStatusSchema)({ ...SET_VAR, key: 'stripe_api_key' })).toThrow()
  })

  test('rejects an omitted required flag rather than defaulting it silently', () => {
    // `app.env[].required` is optional in AppSchema and documented to default to
    // true. The endpoint resolves it so consumers never branch on undefined —
    // which only holds if the contract refuses the un-resolved shape.
    const { required: _required, ...withoutRequired } = SET_VAR
    expect(() => decodeOrThrow(envVarStatusSchema)(withoutRequired)).toThrow()
  })

  test('carries the printed noun beside a place’s kind, and admits a place without it', () => {
    // `kind` is the stable key a client filters on; `noun` is the reader's
    // word for it, which changes with the language and the count. A read from
    // before `noun` existed still decodes.
    const parsed = decodeOrThrow(envVarStatusSchema)({
      ...SET_VAR,
      usedByPlaces: [
        { kind: 'webhook', noun: 'webhooks', words: 'Orders → webhook Billing bearer, Auth token' },
        { kind: 'webhook', words: 'Orders → webhook Ledger mirror, Auth token' },
      ],
    })
    expect(parsed.usedByPlaces?.map((place) => place.kind)).toEqual(['webhook', 'webhook'])
    expect(parsed.usedByPlaces?.[0]?.noun).toBe('webhooks')
    expect(parsed.usedByPlaces?.[1]?.noun).toBeUndefined()
  })
})

describe('envDefaultStateSchema', () => {
  test('admits exactly the three states a declared default can be in', () => {
    for (const state of ['none', 'withheld', 'disclosed'] as const) {
      expect(decodeOrThrow(envDefaultStateSchema)(state)).toBe(state)
    }
  })

  test('rejects a fourth state', () => {
    // The field exists so a declarative reader can gate on it. A label outside
    // the closed set would silently match no gate and render nothing, which is
    // the failure mode a literal union is here to make impossible.
    expect(() => decodeOrThrow(envDefaultStateSchema)('masked')).toThrow()
  })

  test('disclosed travels with the literal, withheld travels without it', () => {
    // The invariant the projection owns and the page relies on: `disclosed` is
    // emitted if and only if `defaultValue` is present, so a page gating the
    // "Default <literal>" line on the state can never print a bare "Default".
    const disclosed = decodeOrThrow(envVarStatusSchema)({
      ...SET_VAR,
      hasDefault: true,
      defaultState: 'disclosed',
      defaultValue: '3000',
    })
    expect(disclosed.defaultValue).toBe('3000')

    const withheld = decodeOrThrow(envVarStatusSchema)({
      ...SET_VAR,
      hasDefault: true,
      defaultState: 'withheld',
    })
    expect(withheld.defaultValue).toBeUndefined()
  })
})

describe('envConfigResponseSchema', () => {
  test('accepts an app declaring several variables', () => {
    const parsed = decodeOrThrow(envConfigResponseSchema)({
      variables: [SET_VAR, { ...SET_VAR, key: 'SLACK_WEBHOOK_URL' }],
      generatedAt: '2026-08-14T10:14:32.000Z',
    })
    expect(parsed.variables).toHaveLength(2)
  })

  test('accepts an app declaring no env block as an empty array, not null', () => {
    // "This app declares no variables" is an answer. It is a different answer
    // from "this endpoint could not tell you", and the contract keeps them apart.
    const parsed = decodeOrThrow(envConfigResponseSchema)({
      variables: [],
      generatedAt: '2026-08-14T10:14:32.000Z',
    })
    expect(parsed.variables).toEqual([])
  })

  test('rejects a null variables list', () => {
    expect(() =>
      decodeOrThrow(envConfigResponseSchema)({
        variables: null,
        generatedAt: '2026-08-14T10:14:32.000Z',
      })
    ).toThrow()
  })

  test('accepts the required-and-unset keys, empty, or absent', () => {
    const base = { variables: [SET_VAR], generatedAt: '2026-08-14T10:14:32.000Z' }
    expect(
      decodeOrThrow(envConfigResponseSchema)({
        ...base,
        requiredUnset: ['PENNYLANE_WEBHOOK_SECRET'],
      }).requiredUnset
    ).toEqual(['PENNYLANE_WEBHOOK_SECRET'])
    expect(
      decodeOrThrow(envConfigResponseSchema)({ ...base, requiredUnset: [] }).requiredUnset
    ).toEqual([])
    expect(decodeOrThrow(envConfigResponseSchema)(base).requiredUnset).toBeUndefined()
  })

  test('refuses a required-and-unset entry that is not a key name', () => {
    // It names keys only: an object row could smuggle a value field in.
    expect(() =>
      decodeOrThrow(envConfigResponseSchema)({
        variables: [],
        generatedAt: '2026-08-14T10:14:32.000Z',
        requiredUnset: [{ key: 'PENNYLANE_WEBHOOK_SECRET', value: 'x' }],
      })
    ).toThrow()
  })

  test('rejects a missing generatedAt', () => {
    expect(() => decodeOrThrow(envConfigResponseSchema)({ variables: [] })).toThrow()
  })
})
