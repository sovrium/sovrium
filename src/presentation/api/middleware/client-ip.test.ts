/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { clientAddressNoticeText, makeClientAddressNotifier } from './client-ip'

describe('the client-address notices', () => {
  test('each kind is written once per process, however many requests show it', () => {
    const lines: string[] = []
    const notify = makeClientAddressNotifier((line) => lines.push(line))
    Array.from({ length: 3 }).forEach(() =>
      notify({ kind: 'short-chain', header: 'X-Real-IP', hops: 1 })
    )
    notify({ kind: 'undeclared-proxy' })
    notify({ kind: 'undeclared-proxy' })
    notify({ kind: 'no-named-address', header: 'CF-Connecting-IP' })
    notify({ kind: 'no-named-address', header: 'CF-Connecting-IP' })
    notify(undefined)
    expect(lines).toHaveLength(3)
    expect(
      lines.filter((line) => line.includes('TRUSTED_CLIENT_IP_HEADER=X-Real-IP'))
    ).toHaveLength(1)
  })

  test('the undeclared-proxy sentence', () => {
    expect(clientAddressNoticeText({ kind: 'undeclared-proxy' })).toBe(
      "[client-ip] a request carried a forwarding header (X-Forwarded-For, Forwarded, X-Real-IP or CF-Connecting-IP) but TRUSTED_PROXY_HOPS is unset, so it was ignored and the client address is the connecting peer. If this app sits behind a reverse proxy, set TRUSTED_PROXY_HOPS to the number of proxies in front of it (Caddy, nginx, Traefik, Scalingo or Fly: 1; Cloudflare in front of your own proxy: 2), and TRUSTED_CLIENT_IP_HEADER if your proxy writes the client's address only into a header such as CF-Connecting-IP or X-Real-IP."
    )
  })

  test('the short-chain sentence names the header and the variable to set', () => {
    expect(
      clientAddressNoticeText({ kind: 'short-chain', header: 'CF-Connecting-IP', hops: 2 })
    ).toBe(
      "[client-ip] a request carried CF-Connecting-IP but its X-Forwarded-For holds fewer entries than TRUSTED_PROXY_HOPS (2), so CF-Connecting-IP was not read and the client address is the connecting peer. If your proxy writes the client's address only into CF-Connecting-IP, set TRUSTED_CLIENT_IP_HEADER=CF-Connecting-IP."
    )
  })

  test('the no-named-address sentence', () => {
    expect(clientAddressNoticeText({ kind: 'no-named-address', header: 'Fly-Client-IP' })).toBe(
      '[client-ip] a request arrived without a single address in Fly-Client-IP (TRUSTED_CLIENT_IP_HEADER), so the client address is the connecting peer. Check that every request reaches the app through the proxy that sets Fly-Client-IP.'
    )
  })
})

/** The code of a file without its comments, so prose naming a header is not a read. */
const codeOf = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')

/**
 * The census: the client's address is read in one place.
 *
 * Outside the pure rule and this module, no source file names a forwarding
 * header as a string, and none asks the connection for its peer. The files
 * that keep a list of forwarding headers to strip or to forward take the names
 * from the rule (`isForwardingHeaderName`, `addressHeaderNames`,
 * `relayedRequestHeaderNames`), and only they may import those.
 */
describe('the client-address census', () => {
  const SRC = join(import.meta.dir, '..', '..', '..')
  const READERS = new Set([
    'domain/kernel/url/client-ip.ts',
    'presentation/api/middleware/client-ip.ts',
  ])

  /** The files that keep a list of forwarding headers, each with what it does with it. */
  const HEADER_LISTS: Readonly<Record<string, string>> = {
    'infrastructure/server/self-request-handler.ts':
      'strips every forwarding header from a request the server makes to itself',
    'infrastructure/server/middleware/preview-gate.ts':
      "exempts the machine's own health probe only when no header says a proxy relayed it",
    'infrastructure/auth/better-auth/plugins/own-machine-origin.ts':
      'serves wallet sign-in without BASE_URL only when no header says a proxy relayed the request',
  }

  /** The files that name a forwarding header without reading one, each with what it does. */
  const NAMES_WITHOUT_READING: Readonly<Record<string, string>> = {
    'domain/models/process-env/proxy.ts':
      'refuses X-Forwarded-For and Forwarded as the value of TRUSTED_CLIENT_IP_HEADER, and gives header names as examples of it; reads no request',
  }

  /** The files that ask the connection for its peer, each with why it is not an address read. */
  const PEER_READERS: Readonly<Record<string, string>> = {
    'infrastructure/server/middleware/preview-gate.ts':
      'recognises a probe from this machine by its loopback peer; it reads no client address',
  }

  const sourceFiles = (dir: string): readonly string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) return sourceFiles(path)
      return /\.tsx?$/.test(entry.name) &&
        !/\.test\.tsx?$/.test(entry.name) &&
        !entry.name.endsWith('.generated.ts')
        ? [path]
        : []
    })

  const files = sourceFiles(SRC).map((path) => ({
    path: relative(SRC, path),
    code: codeOf(readFileSync(path, 'utf8')),
  }))

  const HEADER_LITERAL =
    /['"`](?:x-forwarded-for|x-real-ip|cf-connecting-ip|forwarded|fly-client-ip|true-client-ip|x-client-ip)['"`]/i
  /** Asking the server or the socket for the connection's address, whatever the API. */
  const PEER_READ = /\bgetConnInfo\b|\brequestIP\s*\(|\bremoteAddress\b/
  const LIST_IMPORT = /\b(?:isForwardingHeaderName|addressHeaderNames|relayedRequestHeaderNames)\b/

  test('the tree is read', () => {
    expect(files.length).toBeGreaterThan(1000)
    expect(files.some((file) => READERS.has(file.path))).toBe(true)
  })

  test('no other file names a forwarding header as a string', () => {
    const offenders = files
      .filter(
        (file) =>
          !READERS.has(file.path) &&
          NAMES_WITHOUT_READING[file.path] === undefined &&
          HEADER_LITERAL.test(file.code)
      )
      .map((file) => file.path)
    expect(offenders).toEqual([])
  })

  test('no other file asks the connection for an address (getConnInfo, requestIP, remoteAddress)', () => {
    const offenders = files
      .filter(
        (file) =>
          !READERS.has(file.path) &&
          PEER_READERS[file.path] === undefined &&
          PEER_READ.test(file.code)
      )
      .map((file) => file.path)
    expect(offenders).toEqual([])
  })

  test('only the header-list files take the forwarding-header names', () => {
    const takers = files
      .filter((file) => !READERS.has(file.path) && LIST_IMPORT.test(file.code))
      .map((file) => file.path)
      .toSorted()
    expect(takers).toEqual(Object.keys(HEADER_LISTS).toSorted())
  })
})
