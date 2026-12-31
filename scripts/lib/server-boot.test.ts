/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { bannerUrlFrom, waitForBanner, waitForReady, watchBanner } from './server-boot'

/** A child-shaped object whose stdout yields the given chunks, then stays open. */
const fakeChild = (
  chunks: readonly string[],
  exit?: Promise<number>
): {
  readonly stdout: ReadableStream<Uint8Array>
  readonly stderr: ReadableStream<Uint8Array>
  readonly exited: Promise<number>
  readonly push: (text: string) => void
} => {
  const encoder = new TextEncoder()
  let control: ReadableStreamDefaultController<Uint8Array> | undefined
  const stdout = new ReadableStream<Uint8Array>({
    start: (c) => {
      control = c
      for (const chunk of chunks) c.enqueue(encoder.encode(chunk))
    },
  })
  return {
    stdout,
    stderr: new ReadableStream<Uint8Array>({ start: () => undefined }),
    exited: exit ?? new Promise<number>(() => undefined),
    push: (text) => control?.enqueue(encoder.encode(text)),
  }
}

describe('bannerUrlFrom', () => {
  test('reads only complete lines, so a split port is never truncated', () => {
    expect(bannerUrlFrom('→ http://localhost:5631')).toBeUndefined()
    expect(bannerUrlFrom('→ http://localhost:56312\n')).toBe('http://127.0.0.1:56312')
    expect(bannerUrlFrom('boot\n  → http://127.0.0.1:4100\nmore')).toBe('http://127.0.0.1:4100')
    expect(bannerUrlFrom('no banner here\n')).toBeUndefined()
  })

  test('keepHost answers the host the banner printed', () => {
    expect(bannerUrlFrom('→ http://localhost:5302\n', true)).toBe('http://localhost:5302')
    expect(bannerUrlFrom('→ http://127.0.0.1:5302\n', true)).toBe('http://127.0.0.1:5302')
  })
})

describe('waitForBanner', () => {
  test('resolves across a chunk boundary inside the port', async () => {
    const child = fakeChild(['Starting\n→ http://localhost:563', '12\n'])
    expect(await waitForBanner(child, 'test', 2000)).toBe('http://127.0.0.1:56312')
  })

  test('rejects with the output when the child exits first', async () => {
    const child = fakeChild(['config refused\n'], Promise.resolve(1))
    await expect(waitForBanner(child, 'crm', 2000)).rejects.toThrow(
      '[crm] server exited (code 1) before listening'
    )
  })

  test('rejects on the deadline, naming the label', async () => {
    const child = fakeChild(['still booting\n'])
    await expect(waitForBanner(child, 'sqlite', 50)).rejects.toThrow(
      '[sqlite] server did not print a listen banner within 50 ms.'
    )
  })

  test('keepDraining reads past the banner and keeps a tail', async () => {
    const child = fakeChild(['→ http://localhost:4000\n'])
    const watch = await watchBanner(child, 'host', 2000, { keepDraining: true })
    child.push('GET /api/health 200\n')
    await Bun.sleep(20)
    expect(watch.tail()).toContain('GET /api/health 200')
  })
})

describe('waitForReady', () => {
  let stop: (() => void) | undefined
  afterEach(() => stop?.())

  test('returns once /api/health answers', async () => {
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: (req) =>
        new URL(req.url).pathname === '/api/health'
          ? new Response('ok')
          : new Response('no', { status: 404 }),
    })
    stop = () => server.stop(true)
    await waitForReady(`http://127.0.0.1:${String(server.port)}`, 'test', 2000)
  })

  test('throws on its deadline when nothing answers 2xx', async () => {
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: () => new Response('down', { status: 503 }),
    })
    stop = () => server.stop(true)
    await expect(
      waitForReady(`http://127.0.0.1:${String(server.port)}`, 'test', 300)
    ).rejects.toThrow('never became ready within 0.3 s')
  })
})
