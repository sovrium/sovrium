/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { Effect, Option } from 'effect'
import { downloadSourceAsset } from './download'

describe('downloadSourceAsset', () => {
  const RELAXING = [
    'SOVRIUM_ALLOW_PRIVATE_OUTBOUND',
    'SOVRIUM_ALLOW_INSECURE',
    'SOVRIUM_TEST_RESOLVE_HOST',
  ] as const
  // A name only the test resolver knows, answered with the loopback `other` listens on.
  const PRIVATE_NAME = 'files-cdn.test'
  const held = new Map<string, string | undefined>()
  // A host the override does not name: the outbound guard refuses it (loopback).
  const elsewhere = { hits: 0, authorization: [] as (string | null)[] }
  const other = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (request) => {
      elsewhere.hits += 1
      elsewhere.authorization.push(request.headers.get('authorization'))
      return new Response('elsewhere')
    },
  })
  const override = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (request) => {
      const { pathname } = new URL(request.url)
      if (pathname === '/file.png') return new Response('the file')
      if (pathname === '/same-origin') return Response.redirect('/file.png', 302)
      if (pathname === '/off-origin') return Response.redirect(`${other.url.origin}/x`, 302)
      if (pathname === '/to-name') {
        return Response.redirect(`http://${PRIVATE_NAME}:${other.url.port}/x`, 302)
      }
      if (pathname === '/metadata') return Response.redirect('http://169.254.169.254/latest', 302)
      if (pathname === '/loop') return Response.redirect('/loop', 302)
      return new Response('missing', { status: 404 })
    },
  })
  const origin = override.url.origin
  const download = (path: string) =>
    Effect.runPromise(
      downloadSourceAsset(`${origin}${path}`, origin, {
        origin: 'https://api.typeform.com',
        headers: { authorization: 'Bearer operator-token' },
      })
    )

  beforeAll(() => {
    RELAXING.forEach((name) => held.set(name, process.env[name]))
  })
  beforeEach(() => {
    RELAXING.forEach((name) => delete process.env[name])
    elsewhere.hits = 0
    elsewhere.authorization = []
  })
  afterEach(() => {
    RELAXING.forEach((name) => {
      const value = held.get(name)
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    })
  })
  afterAll(() => {
    void override.stop(true)
    void other.stop(true)
  })

  test('downloads a file and names it by its hash', async () => {
    const asset = await download('/file.png')
    expect(Option.isSome(asset)).toBe(true)
    expect(new TextDecoder().decode(Option.getOrThrow(asset).bytes)).toBe('the file')
  })

  test('follows a redirect that stays on a reachable origin', async () => {
    const asset = await download('/same-origin')
    expect(new TextDecoder().decode(Option.getOrThrow(asset).bytes)).toBe('the file')
  })

  test('judges every hop: a redirect to a host the guard refuses is never requested', async () => {
    expect(Option.isNone(await download('/off-origin'))).toBe(true)
    expect(elsewhere.hits).toBe(0)
    expect(Option.isNone(await download('/metadata'))).toBe(true)
  })

  test('stops a redirect chain past the hop cap, keeping nothing', async () => {
    expect(Option.isNone(await download('/loop'))).toBe(true)
  })

  test('never sends the credential to a host other than its own origin or the override', async () => {
    process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND'] = '1'
    const asset = await download('/off-origin')
    expect(new TextDecoder().decode(Option.getOrThrow(asset).bytes)).toBe('elsewhere')
    expect(elsewhere.authorization).toEqual([null])
  })

  test('resolves every hop: a name that resolves to a private address is never requested', async () => {
    process.env['SOVRIUM_TEST_RESOLVE_HOST'] = `${PRIVATE_NAME}=127.0.0.1`
    expect(Option.isNone(await download('/to-name'))).toBe(true)
    expect(elsewhere.hits).toBe(0)
  })

  test('refuses a first URL whose name resolves to a private address', async () => {
    process.env['SOVRIUM_TEST_RESOLVE_HOST'] = `${PRIVATE_NAME}=127.0.0.1`
    const asset = await Effect.runPromise(
      downloadSourceAsset(`http://${PRIVATE_NAME}:${other.url.port}/x`, origin)
    )
    expect(Option.isNone(asset)).toBe(true)
    expect(elsewhere.hits).toBe(0)
  })
})
