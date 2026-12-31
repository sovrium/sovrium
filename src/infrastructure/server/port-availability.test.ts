/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isAddressInUse,
  isPortFree,
  portInUseMessage,
  probeAddressesFor,
} from './port-availability'

describe('isAddressInUse', () => {
  test('recognises the EADDRINUSE code and nothing else', () => {
    expect(isAddressInUse({ code: 'EADDRINUSE' })).toBe(true)
    expect(isAddressInUse({ code: 'EACCES' })).toBe(false)
    expect(isAddressInUse(new Error('boom'))).toBe(false)
    expect(isAddressInUse(undefined)).toBe(false)
  })
})

describe('isPortFree', () => {
  test('a held port is not free, and is free again once released', () => {
    const holder = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data: () => undefined } })
    try {
      expect(isPortFree('127.0.0.1', holder.port)).toBe(false)
    } finally {
      holder.stop(true)
    }
    expect(isPortFree('127.0.0.1', holder.port)).toBe(true)
  })
})

describe('portInUseMessage', () => {
  test('names the port, the interface and the holder, and says nothing changed', () => {
    const message = portInUseMessage({
      hostname: '127.0.0.1',
      port: 3000,
      holderPid: 4242,
      changedNothing: true,
    })
    expect(message).toContain('Port 3000 on 127.0.0.1 is in use by process 4242')
    expect(message).toContain('changed nothing')
  })

  test('the late refusal does not claim the boot changed nothing', () => {
    const message = portInUseMessage({
      hostname: 'localhost',
      port: 8080,
      holderPid: undefined,
      changedNothing: false,
    })
    expect(message).toContain('Port 8080 on localhost is in use;')
    expect(message).not.toContain('changed nothing')
  })
})

/** Whether this machine can bind an IPv6 address at all (a CI container may not). */
const canBind = (hostname: string): boolean => {
  try {
    Bun.listen({ hostname, port: 0, socket: { data: () => undefined } }).stop(true)
    return true
  } catch {
    return false
  }
}

/** Hold a fresh port on `hostname`, run `check`, and always let it go. */
const whileHeldOn = (hostname: string, check: (port: number) => void): void => {
  const holder = Bun.listen({ hostname, port: 0, socket: { data: () => undefined } })
  try {
    check(holder.port)
  } finally {
    holder.stop(true)
  }
}

/**
 * On macOS, `localhost` reaches both `127.0.0.1` and `::1`, and a socket bound
 * to one address does not collide with a probe bound to another, so probing the
 * one address `localhost` happens to resolve to first would report a port free
 * while another process holds it on the other loopback, or on the wildcard. A
 * port is busy for a host name when it is held on ANY address that name
 * reaches, or on the wildcard of either family.
 */
describe('isPortFree probes every address a host name reaches, plus the wildcards', () => {
  const ipv6 = canBind('::1')

  test('a port held on 127.0.0.1 is busy for localhost', () => {
    whileHeldOn('127.0.0.1', (port) => expect(isPortFree('localhost', port)).toBe(false))
  })

  test.skipIf(!ipv6)('a port held on ::1 is busy for localhost', () => {
    whileHeldOn('::1', (port) => expect(isPortFree('localhost', port)).toBe(false))
  })

  test('a port held on the IPv4 wildcard is busy for localhost and for 127.0.0.1', () => {
    whileHeldOn('0.0.0.0', (port) => {
      expect(isPortFree('localhost', port)).toBe(false)
      expect(isPortFree('127.0.0.1', port)).toBe(false)
    })
  })

  test.skipIf(!ipv6)('a port held on the IPv6 wildcard is busy for localhost', () => {
    whileHeldOn('::', (port) => expect(isPortFree('localhost', port)).toBe(false))
  })

  test('a port held on 127.0.0.1 is busy for a wildcard boot', () => {
    whileHeldOn('127.0.0.1', (port) => expect(isPortFree('0.0.0.0', port)).toBe(false))
  })

  test('the probe holds nothing afterwards: a port nobody holds is free, twice in a row', () => {
    const holder = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data: () => undefined } })
    const { port } = holder
    holder.stop(true)
    expect(isPortFree('localhost', port)).toBe(true)
    expect(isPortFree('localhost', port)).toBe(true)
  })
})

/**
 * Linux refuses a wildcard bind while ANY address holds the port, so probing
 * `0.0.0.0` and `::` for a boot on one specific address would report a port
 * held on an UNRELATED address as busy: `HOST=127.0.0.1 PORT=P` refused because
 * another process listens on `10.0.0.5:P`, an address the boot never touches. A
 * port is busy for a specific-address boot only when the boot itself could not
 * listen there, or when a holder on the wildcard would share its traffic.
 *
 * Linux owns all of `127.0.0.0/8` on the loopback interface, so `127.0.0.2` is
 * the unrelated address here; a host that cannot bind it (macOS binds only
 * `127.0.0.1`) skips, and there the wildcard tests above still hold.
 */
describe('isPortFree ignores a holder on an unrelated address', () => {
  const unrelated = canBind('127.0.0.2')
  test.skipIf(!unrelated)('a port held on 127.0.0.2 is free for a boot on 127.0.0.1', () => {
    whileHeldOn('127.0.0.2', (port) => expect(isPortFree('127.0.0.1', port)).toBe(true))
  })

  test.skipIf(!unrelated)('a port held on 127.0.0.2 is still busy for a wildcard boot', () => {
    // The wildcard boot WOULD collide on Linux, so its refusal must stand.
    whileHeldOn('127.0.0.2', (port) => expect(isPortFree('0.0.0.0', port)).toBe(false))
  })
})

describe('probeAddressesFor', () => {
  test('a wildcard boot probes both wildcards and both loopbacks, on every platform', () => {
    expect([...probeAddressesFor('0.0.0.0', ['0.0.0.0'], 'linux')].sort()).toEqual(
      ['0.0.0.0', '127.0.0.1', '::', '::1'].sort()
    )
    expect([...probeAddressesFor('::', ['::'], 'darwin')].sort()).toEqual(
      ['0.0.0.0', '127.0.0.1', '::', '::1'].sort()
    )
  })

  test('a specific-address boot on Linux probes only what the name resolves to', () => {
    expect(probeAddressesFor('localhost', ['127.0.0.1', '::1'], 'linux')).toEqual([
      '127.0.0.1',
      '::1',
    ])
  })

  test('a specific-address boot elsewhere also probes both wildcards', () => {
    for (const platform of ['darwin', 'freebsd', 'win32'] as const) {
      expect(probeAddressesFor('127.0.0.1', ['127.0.0.1'], platform)).toEqual([
        '127.0.0.1',
        '0.0.0.0',
        '::',
      ])
    }
  })
})
