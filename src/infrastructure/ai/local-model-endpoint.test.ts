/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  addressFromProcHex,
  canonicalAddress,
  listenerOwnersOf,
  listenersFromLsof,
  listenersFromProcNetTcp,
  listenersVerdict,
  listenerVerdict,
  lsofListeners,
} from './local-model-endpoint'

describe('listenerVerdict', () => {
  test("trusts a port only this user's processes listen on", () => {
    expect(listenerVerdict([501], 501)).toBe('mine')
    expect(listenerVerdict([501, 501], 501)).toBe('mine')
  })

  test('refuses a port another user listens on, even beside this user', () => {
    expect(listenerVerdict([0], 501)).toBe('other')
    expect(listenerVerdict([501, 502], 501)).toBe('other')
  })

  test('says nobody listens when no socket was found', () => {
    expect(listenerVerdict([], 501)).toBe('none')
  })
})

const mine = (address: string) => ({ uid: 501, address })

describe('listenersVerdict', () => {
  test('trusts a host served by a socket of this user, on its address or a wildcard', () => {
    expect(listenersVerdict([mine('127.0.0.1')], ['127.0.0.1'], 501)).toBe('mine')
    expect(listenersVerdict([mine('0.0.0.0')], ['127.42.0.7'], 501)).toBe('mine')
    expect(listenersVerdict([mine('::')], ['127.0.0.1', '::1'], 501)).toBe('mine')
    expect(listenersVerdict([mine('*')], ['127.0.0.1', '::1'], 501)).toBe('mine')
    expect(listenersVerdict([mine('::ffff:7f00:1')], ['127.0.0.1'], 501)).toBe('mine')
  })

  test('refuses a name whose second loopback address no socket of this user serves', () => {
    expect(listenersVerdict([mine('127.0.0.1')], ['127.0.0.1', '::1'], 501)).toBe('other')
    expect(listenersVerdict([mine('::1')], ['127.0.0.1'], 501)).toBe('other')
  })

  test('refuses a port another user listens on, on any address', () => {
    const others = [mine('127.0.0.1'), mine('::1'), { uid: 0, address: '192.168.1.20' }]
    expect(listenersVerdict(others, ['127.0.0.1', '::1'], 501)).toBe('other')
  })

  test('says nobody listens when no socket was found', () => {
    expect(listenersVerdict([], ['127.0.0.1'], 501)).toBe('none')
  })
})

describe('listenersFromLsof', () => {
  test('reads the owner of each process and the address of each socket', () => {
    expect(
      listenersFromLsof('p123\nu501\nf7\nn127.0.0.1:8443\nf8\nn[::1]:8443\np456\nu0\nf9\nn*:8443\n')
    ).toEqual([
      { uid: 501, address: '127.0.0.1' },
      { uid: 501, address: '::1' },
      { uid: 0, address: '*' },
    ])
  })

  test('counts a socket whose owner lsof did not name as another user', () => {
    expect(listenersFromLsof('p123\nf7\nn127.0.0.1:8443\n')).toEqual([
      { uid: -1, address: '127.0.0.1' },
    ])
  })

  test('reads nothing from an empty answer', () => {
    expect(listenersFromLsof('')).toEqual([])
  })
})

describe('canonicalAddress and addressFromProcHex', () => {
  test('spell one address one way', () => {
    expect(canonicalAddress('[::ffff:127.0.0.1]')).toBe('::ffff:7f00:1')
    expect(canonicalAddress('0:0:0:0:0:0:0:1')).toBe('::1')
    expect(canonicalAddress('127.1')).toBe('127.0.0.1')
  })

  test('read the kernel’s little-endian words', () => {
    expect(addressFromProcHex('0100007F')).toBe('127.0.0.1')
    expect(addressFromProcHex('00000000000000000000000001000000')).toBe('::1')
    expect(addressFromProcHex('0000000000000000FFFF00000100007F')).toBe('::ffff:7f00:1')
  })
})

const header =
  '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode'

/** One row of `/proc/net/tcp`, as the kernel writes it. */
const row = (local: string, state: string, uid: number): string =>
  `   0: ${local} 00000000:0000 ${state} 00000000:00000000 00:00000000 00000000  ${String(uid)}        0 12345`

describe('listenersFromProcNetTcp', () => {
  test('reads the owner and address of a socket listening on the port', () => {
    const table = [header, row('0100007F:2CD4', '0A', 1000)].join('\n')
    expect(listenersFromProcNetTcp(table, 11_476)).toEqual([{ uid: 1000, address: '127.0.0.1' }])
  })

  test('skips another port, and a socket that is not listening', () => {
    const table = [header, row('0100007F:2CD5', '0A', 1000), row('0100007F:2CD4', '01', 1001)].join(
      '\n'
    )
    expect(listenersFromProcNetTcp(table, 11_476)).toEqual([])
  })

  test('reads a second user listening on the same port', () => {
    const table = [header, row('0100007F:2CD4', '0A', 1000), row('00000000:2CD4', '0A', 0)].join(
      '\n'
    )
    expect(listenersFromProcNetTcp(table, 11_476)).toEqual([
      { uid: 1000, address: '127.0.0.1' },
      { uid: 0, address: '0.0.0.0' },
    ])
  })
})

describe('lsofListeners', () => {
  test('a missing lsof rejects, so the owner is never trusted', async () => {
    await expect(lsofListeners(11_434, '/nonexistent/lsof')).rejects.toBeDefined()
  })

  test.if(process.platform === 'darwin')(
    'reads lsof by its path, whatever PATH holds',
    async () => {
      const saved = process.env['PATH']
      process.env['PATH'] = ''
      try {
        expect(Array.isArray(await lsofListeners(1))).toBe(true)
      } finally {
        process.env['PATH'] = saved
      }
    }
  )
})

describe('listenerOwnersOf', () => {
  test('is unchecked off macOS and Linux: the owner of a port is never named there', async () => {
    for (const platform of ['win32', 'freebsd', 'openbsd'] as const) {
      expect(await Effect.runPromise(listenerOwnersOf(11_434, platform))).toEqual({
        '127.0.0.1': 'unchecked',
      })
    }
  })
})
