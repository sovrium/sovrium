/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { namesSecretStore, parseSecretStore } from './secret-store'

const VAULT = {
  SECRETS_PROVIDER: 'vault',
  VAULT_ADDR: 'https://vault.example.org/',
  VAULT_TOKEN: 'hvs.x',
}
const AWS = {
  SECRETS_PROVIDER: 'aws',
  AWS_REGION: 'eu-west-3',
  AWS_ACCESS_KEY_ID: 'AKIA1',
  AWS_SECRET_ACCESS_KEY: 'key',
}

const offHost = () => parseSecretStore({ ...VAULT, VAULT_ADDR: 'http://vault.example.org' })

describe('parseSecretStore', () => {
  test('answers no store when the provider is unset or blank', () => {
    expect(parseSecretStore({})).toBeUndefined()
    expect(parseSecretStore({ SECRETS_PROVIDER: ' ' })).toBeUndefined()
    expect(namesSecretStore({ SECRETS_PROVIDER: 'keepass' })).toBe(true)
    expect(namesSecretStore({})).toBe(false)
  })

  test('reads Vault with its defaults, the trailing slash dropped', () => {
    expect(parseSecretStore(VAULT)).toEqual({
      provider: 'vault',
      address: 'https://vault.example.org',
      token: 'hvs.x',
      mount: 'secret',
      cacheSeconds: 300,
      timeoutMs: 5000,
    })
  })

  test('reads AWS with the regional endpoint by default, or the one named', () => {
    expect(parseSecretStore(AWS)).toMatchObject({
      provider: 'aws',
      endpoint: 'https://secretsmanager.eu-west-3.amazonaws.com',
      region: 'eu-west-3',
    })
    expect(
      parseSecretStore({
        ...AWS,
        SECRETS_AWS_ENDPOINT: 'http://127.0.0.1:4566',
        AWS_SESSION_TOKEN: 's',
      })
    ).toMatchObject({ endpoint: 'http://127.0.0.1:4566', sessionToken: 's' })
  })

  test('refuses an unknown provider, naming the variable', () => {
    expect(() => parseSecretStore({ SECRETS_PROVIDER: 'keepass' })).toThrow(/SECRETS_PROVIDER/)
  })

  test('refuses a missing address, token, region or key, naming it', () => {
    expect(() => parseSecretStore({ SECRETS_PROVIDER: 'vault', VAULT_TOKEN: 't' })).toThrow(
      /VAULT_ADDR/
    )
    expect(() => parseSecretStore({ ...VAULT, VAULT_TOKEN: '' })).toThrow(/VAULT_TOKEN/)
    expect(() => parseSecretStore({ ...AWS, AWS_REGION: '' })).toThrow(/AWS_REGION/)
    expect(() => parseSecretStore({ ...AWS, AWS_SECRET_ACCESS_KEY: '' })).toThrow(
      /AWS_SECRET_ACCESS_KEY/
    )
  })

  test('refuses an http address off this host, and a user in the address, never quoting the token', () => {
    expect(offHost).toThrow(/VAULT_ADDR/)
    expect(offHost).not.toThrow(/hvs\.x/)
    expect(() => parseSecretStore({ ...VAULT, VAULT_ADDR: 'http://localhost:8200' })).not.toThrow()
    expect(() =>
      parseSecretStore({ ...VAULT, VAULT_ADDR: 'https://u:p@vault.example.org' })
    ).toThrow(/VAULT_ADDR/)
    expect(() =>
      parseSecretStore({ ...AWS, SECRETS_AWS_ENDPOINT: 'http://aws.example.org' })
    ).toThrow(/SECRETS_AWS_ENDPOINT/)
  })

  test('bounds the cache period and the deadline, and checks the mount', () => {
    expect(parseSecretStore({ ...VAULT, SECRETS_CACHE_SECONDS: '0' })).toMatchObject({
      cacheSeconds: 0,
    })
    expect(() => parseSecretStore({ ...VAULT, SECRETS_CACHE_SECONDS: '86401' })).toThrow(
      /SECRETS_CACHE_SECONDS/
    )
    expect(() => parseSecretStore({ ...VAULT, SECRETS_TIMEOUT_MS: '100' })).toThrow(
      /SECRETS_TIMEOUT_MS/
    )
    expect(() => parseSecretStore({ ...VAULT, VAULT_KV_MOUNT: '../sys' })).toThrow(/VAULT_KV_MOUNT/)
  })
})
