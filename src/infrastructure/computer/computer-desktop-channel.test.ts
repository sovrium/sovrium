/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import { openDesktopChannel, type ChannelIo } from './computer-desktop-channel'

const KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'

/** A channel over a fake desktop: what it writes, what it warns, and how to feed it lines. */
const fakeDesktop = () => {
  const written: string[] = []
  const warnings: string[] = []
  const listeners: { data?: (chunk: Uint8Array) => void; end?: () => void } = {}
  const io: ChannelIo = {
    onData: (listener) => {
      listeners.data = listener
    },
    onEnd: (listener) => {
      listeners.end = listener
    },
    writeFrame: (line) => written.push(line),
    warn: (message) => warnings.push(message),
  }
  const channel = openDesktopChannel(io)
  const send = (frame: object): void =>
    listeners.data?.(Buffer.from(`${JSON.stringify(frame)}\n`, 'utf8'))
  const lastRequestId = (): string =>
    String((JSON.parse(String(written.at(-1))) as { id?: string }).id)
  return {
    channel,
    written,
    warnings,
    send,
    sendRaw: (text: string) => listeners.data?.(Buffer.from(text, 'utf8')),
    hello: (ops: readonly string[] = ['notify']) =>
      send({ v: 1, k: KEY, type: 'hello', os: 'macos', ops }),
    close: () => listeners.end?.(),
    lastRequestId,
  }
}

const settle = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromiseExit(effect)

/** Let the request reach the fake before it answers. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 5))

describe('openDesktopChannel', () => {
  test('writes nothing before hello, then one folders frame', () => {
    const desktop = fakeDesktop()
    expect(desktop.written).toEqual([])
    desktop.hello()
    expect(desktop.written).toEqual([`{"v":1,"k":"${KEY}","type":"folders","names":[]}\n`])
  })

  test('sends one keyed request and succeeds on its reply', async () => {
    const desktop = fakeDesktop()
    desktop.hello()
    const asked = settle(desktop.channel.request('notify', { title: 'Invoice 12 paid' }))
    await tick()
    const request = JSON.parse(String(desktop.written.at(-1))) as Record<string, unknown>
    expect(request).toMatchObject({ v: 1, k: KEY, type: 'request', op: 'notify' })
    desktop.send({ v: 1, k: KEY, type: 'reply', id: desktop.lastRequestId(), ok: true })
    expect(Exit.isSuccess(await asked)).toBe(true)
  })

  test('passes a refusal on with its code first', async () => {
    const desktop = fakeDesktop()
    desktop.hello()
    const asked = settle(desktop.channel.request('notify', { title: 'x' }))
    await tick()
    desktop.send({
      v: 1,
      k: KEY,
      type: 'reply',
      id: desktop.lastRequestId(),
      ok: false,
      code: 'computer_rate_limited',
      message: 'this app showed 10 notifications in the last minute',
    })
    const exit = await asked
    expect(Exit.isFailure(exit)).toBe(true)
    expect(JSON.stringify(exit)).toContain(
      'computer_rate_limited: this app showed 10 notifications in the last minute'
    )
  })

  test('drops a reply under another key with one protocol warning, and acts on the keyed one', async () => {
    const desktop = fakeDesktop()
    desktop.hello()
    const asked = settle(desktop.channel.request('notify', { title: 'x' }))
    await tick()
    const id = desktop.lastRequestId()
    desktop.send({ v: 1, k: 'f'.repeat(64), type: 'reply', id, ok: false, code: 'path_refused' })
    desktop.send({ v: 1, k: KEY, type: 'reply', id, ok: true })
    expect(Exit.isSuccess(await asked)).toBe(true)
    expect(desktop.warnings).toHaveLength(1)
    expect(desktop.warnings[0]).toContain('protocol')
  })

  test('refuses an operation the desktop did not offer, without asking it', async () => {
    const desktop = fakeDesktop()
    desktop.hello(['open'])
    const exit = await settle(desktop.channel.request('notify', { title: 'x' }))
    expect(JSON.stringify(exit)).toContain('computer_unsupported')
    expect(desktop.written).toHaveLength(1)
  })

  test('fails every request in flight computer_unavailable when the desktop goes away', async () => {
    const desktop = fakeDesktop()
    desktop.hello()
    const asked = settle(desktop.channel.request('notify', { title: 'x' }))
    await tick()
    desktop.close()
    expect(JSON.stringify(await asked)).toContain(
      'computer_unavailable: the desktop app has closed'
    )
    expect(
      JSON.stringify(await settle(desktop.channel.request('notify', { title: 'y' })))
    ).toContain('has closed')
  })

  test('waits about 2 seconds for a hello that never comes, then fails computer_unavailable', async () => {
    const desktop = fakeDesktop()
    const started = Date.now()
    const exit = await settle(desktop.channel.request('notify', { title: 'x' }))
    expect(Date.now() - started).toBeGreaterThanOrEqual(1900)
    expect(JSON.stringify(exit)).toContain('did not answer')
    expect(desktop.written).toEqual([])
  })

  test('drops an oversize line whole and reads the next one', async () => {
    const desktop = fakeDesktop()
    desktop.sendRaw(`${'x'.repeat(70_000)}\n`)
    desktop.hello()
    expect(desktop.warnings[0]).toContain('over the limit')
    expect(desktop.written).toHaveLength(1)
  })
})

const INVOICES = { name: 'invoices', path: '/Users/camille/Invoices' }
const grantsFrame = (k: string, folders: unknown) => ({ v: 1, k, type: 'grants', folders })
const grantedNames = async (desktop: ReturnType<typeof fakeDesktop>) => [
  ...(await Effect.runPromise(desktop.channel.grants)).keys(),
]

/** A desktop that said hello and granted the invoices folder. */
const granted = async () => {
  const desktop = fakeDesktop()
  desktop.hello()
  desktop.send(grantsFrame(KEY, [INVOICES]))
  expect(await grantedNames(desktop)).toEqual(['invoices'])
  return desktop
}

describe('the grants the channel keeps fail closed', () => {
  test('a stdin line over the limit clears the grants, whatever it held', async () => {
    const desktop = await granted()
    desktop.sendRaw(`${'x'.repeat(70_000)}\n`)
    expect(await grantedNames(desktop)).toEqual([])
    expect(desktop.warnings.some((warning) => warning.includes('unbound'))).toBe(true)
  })

  test('a keyed grants line that cannot be read clears the grants', async () => {
    for (const unreadable of [
      grantsFrame(KEY, 'invoices'),
      grantsFrame(KEY, [{ name: 'invoices' }]),
      { ...grantsFrame(KEY, [INVOICES]), v: 2 },
    ]) {
      const desktop = await granted()
      desktop.send(unreadable)
      expect(await grantedNames(desktop)).toEqual([])
    }
  })

  test('a line without this spawn key neither clears nor grants', async () => {
    const desktop = await granted()
    desktop.send(grantsFrame('f'.repeat(64), 'invoices'))
    desktop.send(grantsFrame('f'.repeat(64), [{ name: 'scans', path: '/Users/camille/Scans' }]))
    desktop.send({ v: 1, type: 'grants', folders: [] })
    desktop.sendRaw('{"v":1,"type":"grants","folders":\n')
    expect(await grantedNames(desktop)).toEqual(['invoices'])
  })

  test('an unreadable keyed frame of another type leaves the grants as they are', async () => {
    const desktop = await granted()
    desktop.send({ v: 1, k: KEY, type: 'reply', id: '', ok: true })
    desktop.send({ v: 1, k: KEY, type: 'hello', os: 'macos', ops: [] })
    desktop.send({ v: 1, k: KEY, type: 'telemetry' })
    expect(await grantedNames(desktop)).toEqual(['invoices'])
  })

  test('a grants frame read after the clear grants again', async () => {
    const desktop = await granted()
    desktop.send(grantsFrame(KEY, 'invoices'))
    desktop.send(grantsFrame(KEY, [INVOICES]))
    expect(await grantedNames(desktop)).toEqual(['invoices'])
  })

  test('an oversize line before any grants frame does not cut short the wait for the first one', async () => {
    const desktop = fakeDesktop()
    desktop.hello()
    desktop.sendRaw(`${'x'.repeat(70_000)}\n`)
    const read = Effect.runPromise(desktop.channel.grants)
    await tick()
    desktop.send(grantsFrame(KEY, [INVOICES]))
    expect([...(await read).keys()]).toEqual(['invoices'])
  })
})

describe('a request too long for one line', () => {
  test('a clipboard text is refused text_too_large naming the byte limit, unsent and uncut', async () => {
    const desktop = fakeDesktop()
    desktop.hello(['clipboard'])
    const exit = await settle(desktop.channel.request('clipboard', { text: 'é'.repeat(40_000) }))
    const message = JSON.stringify(exit)
    expect(message).toContain('text_too_large: the text takes more than the 65,536 bytes')
    expect(message).toContain('it was not cut, and the clipboard is unchanged')
    expect(desktop.written).toHaveLength(1)
  })

  test('a text that fits one line is sent whole', async () => {
    const desktop = fakeDesktop()
    desktop.hello(['clipboard'])
    const text = 'x'.repeat(65_000)
    const asked = settle(desktop.channel.request('clipboard', { text }))
    await tick()
    expect(JSON.parse(String(desktop.written.at(-1)))).toMatchObject({ args: { text } })
    desktop.send({ v: 1, k: KEY, type: 'reply', id: desktop.lastRequestId(), ok: true })
    expect(Exit.isSuccess(await asked)).toBe(true)
  })
})
