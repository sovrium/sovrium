/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  adapterAdmittingLoopbackAddress,
  admittingLoopbackAddress,
  requestedReturnAddress,
} from './oauth-loopback-sign-in-client'

const REGISTERED = 'http://localhost:4100/api/auth/callback/sovrium-cloud'

/** A client row as `registerOAuthClient` stores it. */
const signInClient = (redirectUris: unknown = [REGISTERED]) => ({
  clientId: 'atelier-crm-client',
  applicationType: 'web',
  redirectUris,
  skipConsent: true,
  userId: null,
  referenceId: null,
  metadata: JSON.stringify({ registeredBy: 'sovrium-automation' }),
})

describe('admittingLoopbackAddress', () => {
  test('reads a marked client as a loopback client of the exact registered address alone', () => {
    const row = admittingLoopbackAddress(REGISTERED)(
      signInClient([REGISTERED, 'https://crm.example.com/cb'])
    )
    expect(row).toMatchObject({ applicationType: 'native', redirectUris: [REGISTERED] })
  })

  test('admits each loopback spelling registered as such, and a stored JSON list', () => {
    for (const address of [
      'http://127.0.0.1:4100/cb',
      'http://[::1]:4100/cb',
      'http://localhost/cb',
    ]) {
      expect(admittingLoopbackAddress(address)(signInClient([address]))).toMatchObject({
        applicationType: 'native',
      })
    }
    expect(
      admittingLoopbackAddress(REGISTERED)(signInClient(JSON.stringify([REGISTERED])))
    ).toMatchObject({ applicationType: 'native' })
  })

  test('refuses every address that is not the registered one, character for character', () => {
    const refused = [
      'http://localhost:4199/api/auth/callback/sovrium-cloud', // another port
      'http://localhost/api/auth/callback/sovrium-cloud', // no port
      'http://127.0.0.1:4100/api/auth/callback/sovrium-cloud', // another loopback spelling
      'http://[::1]:4100/api/auth/callback/sovrium-cloud',
      'http://localhost:4100/api/auth/callback/sovrium-cloud/next', // a longer path
      'http://localhost:4100/api/auth/callback/sovrium-cloud?next=1', // a query
      'http://localhost:4100/api/auth/callback/sovrium-cloud#x', // a fragment
      'https://localhost:4100/api/auth/callback/sovrium-cloud', // another scheme
      'http://localhost.:4100/api/auth/callback/sovrium-cloud', // a trailing dot
      'http://LOCALHOST:4100/api/auth/callback/sovrium-cloud', // an uppercase host
      'HTTP://localhost:4100/api/auth/callback/sovrium-cloud', // an uppercase scheme
      'http://%6Cocalhost:4100/api/auth/callback/sovrium-cloud', // an encoded host
      'http://localhost.atelier-crm.example/api/auth/callback/sovrium-cloud', // a lookalike
      'http://127.0.0.1.atelier-crm.example/api/auth/callback/sovrium-cloud',
      'http://localhost@collector.example.net/api/auth/callback/sovrium-cloud', // userinfo
      'http://localhost:4100@collector.example.net/api/auth/callback/sovrium-cloud',
      'http://atelier@localhost:4100/api/auth/callback/sovrium-cloud',
      'http://0.0.0.0:4100/api/auth/callback/sovrium-cloud', // not loopback
      'http://127.1:4100/api/auth/callback/sovrium-cloud', // a shorthand of 127.0.0.1
      'http://[::ffff:127.0.0.1]:4100/api/auth/callback/sovrium-cloud', // IPv4-mapped IPv6
      'http://localhost:80/api/auth/callback/sovrium-cloud', // a default port written out
    ]
    for (const address of refused) {
      expect(admittingLoopbackAddress(address)(signInClient()), address).toEqual(signInClient())
    }
  })

  test('refuses a shorthand or mapped spelling even when the client registered it verbatim', () => {
    for (const address of [
      'http://127.1:4100/cb',
      'http://[::ffff:127.0.0.1]:4100/cb',
      'http://0.0.0.0:4100/cb',
      'http://LOCALHOST:4100/cb',
    ]) {
      expect(admittingLoopbackAddress(address)(signInClient([address]))).toMatchObject({
        applicationType: 'web',
      })
    }
  })

  test('leaves a client an MCP host registered for itself as stored', () => {
    const unmarked = { ...signInClient(), metadata: null }
    expect(admittingLoopbackAddress(REGISTERED)(unmarked)).toEqual(unmarked)
    const owned = { ...signInClient(), userId: 'user-1' }
    expect(admittingLoopbackAddress(REGISTERED)(owned)).toEqual(owned)
    const consenting = { ...signInClient(), skipConsent: false }
    expect(admittingLoopbackAddress(REGISTERED)(consenting)).toEqual(consenting)
    expect(admittingLoopbackAddress(REGISTERED)(null)).toBeNull()
  })
})

describe('requestedReturnAddress', () => {
  test('reads the query at the authorization endpoint, the form body of a POST', () => {
    expect(
      requestedReturnAddress({ path: '/oauth2/authorize', query: { redirect_uri: REGISTERED } })
    ).toBe(REGISTERED)
    expect(
      requestedReturnAddress({
        path: '/oauth2/authorize',
        method: 'POST',
        query: { redirect_uri: 'http://localhost:1/x' },
        body: { redirect_uri: REGISTERED },
      })
    ).toBe(REGISTERED)
  })

  test('reads the signed query elsewhere, and refuses an address given twice or not as text', () => {
    const signed = new URLSearchParams({ client_id: 'c', redirect_uri: REGISTERED }).toString()
    expect(requestedReturnAddress({ path: '/sign-in/email', body: { oauth_query: signed } })).toBe(
      REGISTERED
    )
    expect(
      requestedReturnAddress({
        path: '/oauth2/continue',
        body: { oauth_query: `${signed}&redirect_uri=http%3A%2F%2Flocalhost%3A9%2Fx` },
      })
    ).toBeUndefined()
    expect(
      requestedReturnAddress({
        path: '/oauth2/authorize',
        query: { redirect_uri: [REGISTERED, REGISTERED] },
      })
    ).toBeUndefined()
    expect(requestedReturnAddress({ path: '/sign-in/email', body: {} })).toBeUndefined()
  })
})

describe('adapterAdmittingLoopbackAddress', () => {
  test('maps client rows only, inside a transaction too, and leaves the shared adapter alone', async () => {
    const adapter = {
      findOne: async (query: { readonly model: string }) =>
        query.model === 'oauthClient' ? signInClient() : { model: query.model },
      findMany: async () => [signInClient()],
      transaction: async (callback: (trx: object) => unknown) => callback(adapter),
    }
    const wrapped = adapterAdmittingLoopbackAddress(adapter, REGISTERED)
    expect(await wrapped.findOne({ model: 'oauthClient' })).toMatchObject({
      applicationType: 'native',
    })
    expect(await wrapped.findOne({ model: 'session' })).toEqual({ model: 'session' })
    expect(await wrapped.findMany()).toEqual([signInClient()])
    const inside = await wrapped.transaction((trx) =>
      (trx as typeof adapter).findOne({ model: 'oauthClient' })
    )
    expect(inside).toMatchObject({ applicationType: 'native' })
    expect(await adapter.findOne({ model: 'oauthClient' })).toMatchObject({
      applicationType: 'web',
    })
  })
})
