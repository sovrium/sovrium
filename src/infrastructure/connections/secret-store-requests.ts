/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { signSigV4 } from '@/infrastructure/email/ses-signature-v4'
import type { SecretRead } from '@/application/ports/services/secret-store'
import type {
  AwsStoreConfig,
  SecretStoreConfig,
  VaultStoreConfig,
} from '@/domain/models/process-env/secret-store'

/** One read, as it goes on the wire. */
export interface StoreRequest {
  readonly url: string
  readonly method: 'GET' | 'POST'
  readonly headers: Readonly<Record<string, string>>
  readonly body?: string
  /** The headers carrying the store's credential. */
  readonly credentialHeaders: readonly string[]
}

/** A path for its place in a URL: each segment percent-encoded, the slashes kept. */
const encodePath = (path: string): string => path.split('/').map(encodeURIComponent).join('/')

/** Vault KV version 2: `GET {address}/v1/{mount}/data/{path}` with the operator token. */
const vaultRequest = (store: VaultStoreConfig, path: string): StoreRequest => ({
  url: `${store.address}/v1/${encodePath(store.mount)}/data/${encodePath(path)}`,
  method: 'GET',
  headers: {
    'X-Vault-Token': store.token,
    ...(store.namespace === undefined ? {} : { 'X-Vault-Namespace': store.namespace }),
  },
  credentialHeaders: ['X-Vault-Token'],
})

/** AWS Secrets Manager `GetSecretValue`, signed with Signature Version 4. */
const awsRequest = (store: AwsStoreConfig, path: string, now: number): StoreRequest => {
  const body = JSON.stringify({ SecretId: path })
  const url = new URL(store.endpoint)
  const headers = signSigV4(
    {
      method: 'POST',
      url,
      headers: {
        'content-type': 'application/x-amz-json-1.1',
        'x-amz-target': 'secretsmanager.GetSecretValue',
        ...(store.sessionToken === undefined ? {} : { 'x-amz-security-token': store.sessionToken }),
      },
      body,
    },
    {
      accessKeyId: store.accessKeyId,
      secretAccessKey: store.secretAccessKey,
      region: store.region,
      service: 'secretsmanager',
    },
    now
  )
  return {
    url: url.href,
    method: 'POST',
    headers,
    body,
    credentialHeaders: ['authorization', 'x-amz-security-token'],
  }
}

/** The request reading `path` from `store`. */
export const storeRequest = (store: SecretStoreConfig, path: string, now: number): StoreRequest =>
  store.provider === 'vault' ? vaultRequest(store, path) : awsRequest(store, path, now)

const parseObject = (text: string): Readonly<Record<string, unknown>> | undefined => {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Readonly<Record<string, unknown>>)
      : undefined
  } catch {
    return undefined
  }
}

/** The string, number and boolean values of an object, as strings; anything else has no key. */
const keysOf = (data: Readonly<Record<string, unknown>> | undefined): SecretRead =>
  data === undefined
    ? { found: true, keys: {} }
    : {
        found: true,
        keys: Object.fromEntries(
          Object.entries(data).flatMap(([key, value]) =>
            typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
              ? [[key, String(value)]]
              : []
          )
        ),
      }

/** What an answer says: the secret's keys, nothing at that path, or the reason it cannot be read. */
export type StoreAnswer = SecretRead | { readonly error: string }

const vaultAnswer = (status: number, text: string): StoreAnswer => {
  if (status === 404) return { found: false }
  if (status !== 200) return { error: `the store answered HTTP ${String(status)}` }
  const data = parseObject(text)?.['data']
  const inner = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {}
  const values = inner['data']
  return typeof values === 'object' && values !== null && !Array.isArray(values)
    ? keysOf(values as Readonly<Record<string, unknown>>)
    : { error: 'the store answered without the data of a KV version 2 secret' }
}

const awsAnswer = (status: number, text: string): StoreAnswer => {
  const parsed = parseObject(text)
  if (status === 400 && String(parsed?.['__type'] ?? '').endsWith('ResourceNotFoundException')) {
    return { found: false }
  }
  if (status !== 200) return { error: `the store answered HTTP ${String(status)}` }
  const secret = parsed?.['SecretString']
  if (typeof secret !== 'string') return { found: true, keys: {} }
  // A SecretString that is not a JSON object has no keys.
  return keysOf(parseObject(secret))
}

/** Read the store's answer to a read. The text is never quoted back: it holds the secret. */
export const storeAnswer = (store: SecretStoreConfig, status: number, text: string): StoreAnswer =>
  store.provider === 'vault' ? vaultAnswer(status, text) : awsAnswer(status, text)
