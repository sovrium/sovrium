/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { storeAnswer, storeRequest } from './secret-store-requests'
import type { AwsStoreConfig, VaultStoreConfig } from '@/domain/models/process-env/secret-store'

const vault: VaultStoreConfig = {
  provider: 'vault',
  address: 'https://vault.example.org',
  token: 'hvs.x',
  mount: 'kv',
  namespace: 'team',
  cacheSeconds: 300,
  timeoutMs: 5000,
}
const aws: AwsStoreConfig = {
  provider: 'aws',
  endpoint: 'https://secretsmanager.eu-west-3.amazonaws.com',
  region: 'eu-west-3',
  accessKeyId: 'AKIA1',
  secretAccessKey: 'secret',
  cacheSeconds: 300,
  timeoutMs: 5000,
}

describe('storeRequest', () => {
  test('reads Vault KV v2 at the encoded path with the token and namespace', () => {
    const request = storeRequest(vault, 'sales/crm east', 0)
    expect(request.url).toBe('https://vault.example.org/v1/kv/data/sales/crm%20east')
    expect(request.headers).toEqual({ 'X-Vault-Token': 'hvs.x', 'X-Vault-Namespace': 'team' })
  })

  test('signs a GetSecretValue call for AWS, the secret key never on the wire', () => {
    const request = storeRequest(aws, 'sales/crm', Date.UTC(2026, 10, 11))
    expect(request.method).toBe('POST')
    expect(request.body).toBe('{"SecretId":"sales/crm"}')
    expect(request.headers['x-amz-target']).toBe('secretsmanager.GetSecretValue')
    expect(request.headers['authorization']).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIA1\/20261111\/eu-west-3\/secretsmanager\/aws4_request, SignedHeaders=content-type;host;x-amz-date;x-amz-target, Signature=[0-9a-f]{64}$/
    )
    expect(JSON.stringify(request)).not.toContain('secret"')
  })
})

describe('storeAnswer', () => {
  test('reads the keys of a Vault secret, a 404 as nothing there, other statuses as errors', () => {
    expect(storeAnswer(vault, 200, '{"data":{"data":{"token":"t","n":1,"o":{}}}}')).toEqual({
      found: true,
      keys: { token: 't', n: '1' },
    })
    expect(storeAnswer(vault, 404, '')).toEqual({ found: false })
    expect(storeAnswer(vault, 503, '{"errors":["sealed"]}')).toEqual({
      error: 'the store answered HTTP 503',
    })
  })

  test('reads the JSON of an AWS SecretString, and a string that is not an object has no keys', () => {
    expect(storeAnswer(aws, 200, JSON.stringify({ SecretString: '{"token":"t"}' }))).toEqual({
      found: true,
      keys: { token: 't' },
    })
    expect(storeAnswer(aws, 200, JSON.stringify({ SecretString: 'plain' }))).toEqual({
      found: true,
      keys: {},
    })
    expect(storeAnswer(aws, 400, JSON.stringify({ __type: 'ResourceNotFoundException' }))).toEqual({
      found: false,
    })
  })
})
