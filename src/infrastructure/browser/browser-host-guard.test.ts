/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { addressRefusal, browserDocumentPolicy, describeAddressRefusal } from './browser-host-guard'

const OPT_OUTS = ['SOVRIUM_ALLOW_PRIVATE_OUTBOUND', 'SOVRIUM_ALLOW_INSECURE'] as const
const saved = Object.fromEntries(OPT_OUTS.map((name) => [name, process.env[name]]))

const restore = () => {
  for (const name of OPT_OUTS) {
    const value = saved[name]
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
}

describe('browser guard, private outbound refused (the default)', () => {
  beforeEach(() => {
    for (const name of OPT_OUTS) delete process.env[name]
  })
  afterEach(restore)

  test('a page may not open a connection to a private literal on allowedHosts', () => {
    const policy = browserDocumentPolicy(['portal.example.com', '10.0.0.5', 'localhost:4000'])
    expect(policy).toContain('wss://portal.example.com')
    expect(policy).not.toContain('10.0.0.5')
    expect(policy).not.toContain('localhost')
  })

  test('a list holding only private literals connects nowhere', () => {
    expect(browserDocumentPolicy(['127.0.0.1:4000'])).toStartWith("connect-src 'none';")
    expect(browserDocumentPolicy(['*.localhost'])).toStartWith("connect-src 'none';")
  })

  test('an address with no network scheme is named for what it is', () => {
    const refusal = addressRefusal('ftp://portal.example.com/file', ['portal.example.com'])
    expect(refusal).toBeDefined()
    const message = describeAddressRefusal(refusal!, ['portal.example.com'])
    expect(message).toContain('is not an http or https address')
    expect(message).not.toContain('private-network')
  })

  test('a private address is named as one', () => {
    const refusal = addressRefusal('http://10.0.0.5/', ['10.0.0.5'])
    expect(describeAddressRefusal(refusal!, ['10.0.0.5'])).toContain('private-network address')
  })
})

describe('browser guard, private outbound allowed by the operator', () => {
  beforeEach(() => {
    process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND'] = '1'
  })
  afterEach(restore)

  test('keeps a private literal in connect-src', () => {
    expect(browserDocumentPolicy(['127.0.0.1:4000'])).toContain('ws://127.0.0.1:4000')
  })

  test('opens no WebSocket while a submission gate holds sends', () => {
    const policy = browserDocumentPolicy(['127.0.0.1:4000'], { sockets: false })
    expect(policy).toContain('http://127.0.0.1:4000')
    expect(policy).not.toContain('ws://')
    expect(policy).not.toContain('wss://')
  })
})
