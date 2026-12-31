/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { Context, Effect, Layer } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  boundedLookup,
  droppedOutsideRuntime,
  SecurityEventPublisher,
  SecurityEventStreamLive,
  securityEventPublisherOf,
  sendStream,
} from './security-event-stream'
import type { SecurityEvent } from './security-event'

/** A local TCP (or TLS) listener recording every byte it receives. */
const listen = (tls?: { readonly cert: string; readonly key: string }) => {
  const received: Buffer[] = []
  const server = Bun.listen({
    hostname: '127.0.0.1',
    port: 0,
    ...(tls === undefined ? {} : { tls }),
    socket: {
      data: (_socket, data) => {
        received.push(Buffer.from(data))
      },
    },
  })
  return {
    port: server.port,
    text: () => Buffer.concat(received).toString('utf8'),
    bytes: () => Buffer.concat(received).length,
    stop: () => server.stop(true),
  }
}

const event = (email: string): SecurityEvent => ({
  name: 'auth.sign_in.failed',
  outcome: 'failure',
  time: '2026-11-10T12:00:00.000Z',
  email,
})

/** Poll until `check` holds, or two seconds pass. */
const eventually = async (check: () => boolean): Promise<boolean> => {
  const deadline = Date.now() + 2000
  while (!check() && Date.now() < deadline) await Bun.sleep(20)
  return check()
}

/** The publisher a runtime built under `env` owns, used inside `use`, then released. */
const withRuntimePublisher = (
  env: Readonly<Record<string, string>>,
  use: (publisher: ReturnType<typeof securityEventPublisherOf>) => Promise<void>
) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const context = yield* Layer.build(
          SecurityEventStreamLive.pipe(Layer.provide(Layer.succeed(ProcessEnv, env)))
        )
        yield* Effect.promise(() => use(Context.get(context, SecurityEventPublisher)))
      })
    )
  )

describe('one publisher per runtime', () => {
  test('two runtimes in one process each stream to their own destination only', async () => {
    const first = listen()
    const second = listen()
    try {
      await withRuntimePublisher(
        { SOVRIUM_SECURITY_EVENTS_SYSLOG: `tcp://127.0.0.1:${first.port}` },
        async (firstPublisher) =>
          withRuntimePublisher(
            { SOVRIUM_SECURITY_EVENTS_SYSLOG: `tcp://127.0.0.1:${second.port}` },
            async (secondPublisher) => {
              firstPublisher.publish({
                name: 'auth.sign_out',
                outcome: 'success',
                email: 'a@x.example',
              })
              secondPublisher.publish({
                name: 'auth.sign_out',
                outcome: 'success',
                email: 'b@x.example',
              })
              expect(await eventually(() => first.text().includes('a@x.example'))).toBe(true)
              expect(await eventually(() => second.text().includes('b@x.example'))).toBe(true)
            }
          )
      )
      expect(first.text()).not.toContain('b@x.example')
      expect(second.text()).not.toContain('a@x.example')
    } finally {
      first.stop()
      second.stop()
    }
  })

  test('a runtime with no destination streams nothing, and so does a context without one', async () => {
    await withRuntimePublisher({}, async (publisher) => {
      expect(publisher.streaming).toBe(false)
    })
    expect(securityEventPublisherOf(undefined).streaming).toBe(false)
    expect(securityEventPublisherOf(Context.empty()).streaming).toBe(false)
  })

  test('an event raised outside a runtime with the stream is counted as dropped, never lost uncounted', () => {
    const endpoint = 'SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT'
    const saved = process.env[endpoint]
    const event = { name: 'auth.password.reset', outcome: 'success' as const, surface: 'auth' }
    try {
      delete process.env[endpoint]
      const before = droppedOutsideRuntime()
      securityEventPublisherOf(undefined).publish(event)
      expect(droppedOutsideRuntime()).toBe(before)
      process.env[endpoint] = 'https://otel.example.com/v1/logs'
      securityEventPublisherOf(undefined).publish(event)
      securityEventPublisherOf(Context.empty()).publish(event)
      expect(droppedOutsideRuntime()).toBe(before + 2)
    } finally {
      if (saved === undefined) delete process.env[endpoint]
      else process.env[endpoint] = saved
    }
  })
})

describe('a stream send', () => {
  test('a write the socket takes in part is completed on drain, never cut', async () => {
    const listener = listen()
    try {
      const events = Array.from({ length: 40_000 }, (_, i) => event(`person-${i}@atelier.example`))
      await sendStream({ transport: 'tcp', host: '127.0.0.1', port: listener.port }, events)
      expect(await eventually(() => listener.text().includes('person-39999@atelier.example'))).toBe(
        true
      )
      expect(listener.bytes()).toBeGreaterThan(4_000_000)
    } finally {
      listener.stop()
    }
  })

  test('over TLS nothing is written before the handshake, and a handshake that never comes times out', async () => {
    // A plain listener that never answers the TLS greeting.
    const silent = listen()
    try {
      const sent = sendStream(
        { transport: 'tls', host: '127.0.0.1', port: silent.port },
        [event('lea@atelier.example')],
        { timeoutMs: 400 }
      )
      expect(
        await sent.then(
          () => 'sent',
          (error: Error) => error.message
        )
      ).toContain('timed out')
      expect(silent.text()).not.toContain('lea@atelier.example')
    } finally {
      silent.stop()
    }
  })

  describe('over TLS to a listener with its own certificate', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-siem-tls-'))
    afterAll(() => rmSync(dir, { recursive: true, force: true }))
    const made = Bun.spawnSync([
      'openssl',
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=127.0.0.1',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
      '-keyout',
      join(dir, 'key.pem'),
      '-out',
      join(dir, 'cert.pem'),
    ])

    test.skipIf(made.exitCode !== 0)(
      'the batch is written once the handshake is done',
      async () => {
        const cert = readFileSync(join(dir, 'cert.pem'), 'utf8')
        const key = readFileSync(join(dir, 'key.pem'), 'utf8')
        const listener = listen({ cert, key })
        try {
          await sendStream(
            { transport: 'tls', host: '127.0.0.1', port: listener.port },
            [event('lea@atelier.example')],
            // Trusted for this test only: the product never turns verification off.
            { ca: cert, timeoutMs: 3000 }
          )
          expect(await eventually(() => listener.text().includes('lea@atelier.example'))).toBe(true)
        } finally {
          listener.stop()
        }
      }
    )
  })
})

describe('a udp destination named by its host', () => {
  test('a lookup that does not answer fails within its bound', async () => {
    const started = Date.now()
    const looked = boundedLookup('siem.atelier.example', 100, () => new Promise(() => undefined))
    expect(
      await looked.then(
        () => 'resolved',
        (error: Error) => error.message
      )
    ).toContain('timed out')
    expect(Date.now() - started).toBeLessThan(1000)
  })

  test('a lookup that answers is used', async () => {
    const answered = await boundedLookup('siem.atelier.example', 1000, async () => ({
      address: '192.0.2.10',
      family: 4,
    }))
    expect(answered.address).toBe('192.0.2.10')
  })
})
