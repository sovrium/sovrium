/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  isPortHeld,
  listenPhrase,
  lockLiveness,
  probeAddresses,
  socketAnswers,
  type BindProbe,
} from '@/infrastructure/server/lock-liveness'

const alive = (): boolean => true
const gone = (): boolean => false

/** A port that was free a moment ago. */
const freePort = (): number => {
  const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data: () => undefined } })
  const { port } = probe
  probe.stop(true)
  return port
}

describe('lockLiveness', () => {
  test('a pid that is gone is exited, without probing its listener', async () => {
    expect(await lockLiveness({ pid: 1, socketPath: '/nonexistent/sock' }, gone)).toBe('exited')
  })

  test('a live pid whose port nobody holds is silent', async () => {
    expect(await lockLiveness({ pid: 1, port: freePort() }, alive)).toBe('silent')
  })

  test('a live pid whose port is held is serving', async () => {
    const listener = Bun.listen({
      hostname: '127.0.0.1',
      port: 0,
      socket: { data: () => undefined },
    })
    try {
      expect(await lockLiveness({ pid: 1, port: listener.port }, alive)).toBe('serving')
    } finally {
      listener.stop(true)
    }
  })

  test('a lock naming no listener keeps the old answer: serving', async () => {
    expect(await lockLiveness({ pid: 1 }, alive)).toBe('serving')
  })
})

/** A documentation address (RFC 5737): never a real interface on any machine. */
const LAN = '192.0.2.10'

/** A bind error carrying a system `code`, the shape `Bun.listen` throws. */
const bindError = (code: string): Error => Object.assign(new Error(code), { code })

/**
 * A bind seam that refuses `hostname` with `code` and lets every other bind
 * succeed — the macOS picture of a port held on one LAN address only — and
 * records every address it was asked about.
 */
const fakeBind = (
  refused: Readonly<Record<string, string>>
): { readonly bind: BindProbe; readonly asked: readonly string[] } => {
  const asked: string[] = []
  const bind: BindProbe = (hostname) => {
    asked.push(hostname)
    const code = refused[hostname]
    if (code !== undefined) throw bindError(code)
  }
  return { bind, asked }
}

describe('lockLiveness on a lock that records its bind host', () => {
  test('a live server holding its port on that one address is serving', async () => {
    const { bind, asked } = fakeBind({ [LAN]: 'EADDRINUSE' })
    expect(await lockLiveness({ pid: 1, port: 5391, host: LAN }, alive, bind)).toBe('serving')
    expect(asked).toEqual([LAN])
  })

  test('a lock with no host is probed on both wildcards and both loopbacks', async () => {
    const { bind, asked } = fakeBind({ [LAN]: 'EADDRINUSE' })
    expect(await lockLiveness({ pid: 1, port: 5391 }, alive, bind)).toBe('silent')
    expect(asked).toEqual(['0.0.0.0', '::', '127.0.0.1', '::1'])
  })

  test('nothing holding the port on that address is silent', async () => {
    const { bind } = fakeBind({})
    expect(await lockLiveness({ pid: 1, port: 5391, host: LAN }, alive, bind)).toBe('silent')
  })

  test('a refusal on that address that is not a conflict errs on serving', async () => {
    const { bind } = fakeBind({ [LAN]: 'EACCES' })
    expect(await lockLiveness({ pid: 1, port: 5391, host: LAN }, alive, bind)).toBe('serving')
  })
})

describe('probeAddresses', () => {
  test('a specific address is probed alone, bracketed IPv6 unwrapped', () => {
    expect(probeAddresses(LAN)).toEqual([LAN])
    expect(probeAddresses('[2001:db8::7]')).toEqual(['2001:db8::7'])
  })

  test('no host, a wildcard or a loopback keeps the four default addresses', () => {
    const defaults = ['0.0.0.0', '::', '127.0.0.1', '::1']
    for (const host of [undefined, '', '0.0.0.0', '::', 'localhost', '127.0.0.1', '::1']) {
      expect(probeAddresses(host)).toEqual(defaults)
    }
  })
})

describe('isPortHeld', () => {
  test('answers false for a free port and true for a held one', () => {
    const listener = Bun.listen({ hostname: '0.0.0.0', port: 0, socket: { data: () => undefined } })
    try {
      expect(isPortHeld(listener.port)).toBe(true)
    } finally {
      listener.stop(true)
    }
    expect(isPortHeld(freePort())).toBe(false)
  })
})

describe('socketAnswers', () => {
  test('a missing socket is silent; a listening one answers', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-liveness-'))
    const path = join(dir, 's.sock')
    try {
      expect(await socketAnswers(path)).toBe(false)
      const listener = Bun.listen({ unix: path, socket: { data: () => undefined } })
      try {
        expect(await socketAnswers(path)).toBe(true)
      } finally {
        listener.stop(true)
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('listenPhrase', () => {
  test('names the port or the socket', () => {
    expect(listenPhrase({ port: 3000 })).toBe('port 3000')
    expect(listenPhrase({ socketPath: '/run/app.sock' })).toBe('socket /run/app.sock')
  })
})
