/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Option } from 'effect'
import {
  decodeDesktopFirstAccountAnswerFrame,
  decodeDesktopSessionAnswerFrame,
} from '@/domain/models/api/config/desktop-session'
import vectors from '@/domain/models/api/config/desktop-session-vectors.json'
import { openDesktopChannel, type ChannelIo } from './computer-desktop-channel'
import {
  encodeSessionAnswer,
  readDesktopLine,
  type DesktopSessionAnswer,
} from './computer-desktop-frames'
import {
  answerFirstAccountRequest,
  answerSessionRequest,
  type DesktopSessionIssuer,
} from './computer-desktop-sessions'

const KEY = vectors.key
const ID = '3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b'

describe('the session request vectors, read as the engine reads them', () => {
  for (const vector of vectors.requests) {
    test(`${vector.kind}: ${vector.why}`, () => {
      const read = readDesktopLine(JSON.stringify(vector.frame), KEY)
      const kind =
        read.kind === 'session_request'
          ? 'session_request'
          : read.kind === 'unkeyed'
            ? 'foreign'
            : 'invalid'
      expect(kind).toBe(vector.kind)
    })
  }

  test('a request before hello is not a frame', () => {
    expect(readDesktopLine(JSON.stringify(vectors.requests[0]?.frame), undefined).kind).toBe(
      'unkeyed'
    )
  })

  test('an invalid request names no value of the frame in its reason', () => {
    const read = readDesktopLine(
      JSON.stringify({ v: 1, k: KEY, type: 'session_request', id: 'secret-looking-id' }),
      KEY
    )
    expect(read.kind).toBe('malformed')
    expect(JSON.stringify(read)).not.toContain('secret-looking-id')
  })

  test('the picked owner is carried, an extra token is not', () => {
    const read = readDesktopLine(
      JSON.stringify({
        v: 1,
        k: KEY,
        type: 'session_request',
        id: ID,
        email: 'a@b.test',
        token: 'x',
      }),
      KEY
    )
    expect(read).toEqual({ kind: 'session_request', id: ID, email: 'a@b.test' })
  })
})

describe('encodeSessionAnswer', () => {
  const answers: readonly DesktopSessionAnswer[] = [
    {
      ok: true,
      cookie: { name: 'better-auth.session_token', value: 'Zm9v.c2ln%3D' },
      expiresAt: '2026-12-19T21:00:00.000Z',
    },
    { ok: false, code: 'no-sign-in' },
    { ok: false, code: 'no-owner' },
    { ok: false, code: 'refused' },
  ]
  for (const answer of answers) {
    test(`writes a frame the contract decodes: ${answer.ok ? 'granted' : answer.code}`, () => {
      const line = encodeSessionAnswer(KEY, ID, answer)
      expect(line.endsWith('\n')).toBe(true)
      expect(Option.isSome(decodeDesktopSessionAnswerFrame(JSON.parse(line)))).toBe(true)
    })
  }
})

const recorder = () => {
  const frames: string[] = []
  const warnings: string[] = []
  return {
    frames,
    warnings,
    io: { writeFrame: (line: string) => frames.push(line), warn: (m: string) => warnings.push(m) },
  }
}

describe('answerSessionRequest', () => {
  test('answers refused when no server serves sessions yet', async () => {
    const { frames, io } = recorder()
    await Effect.runPromise(
      answerSessionRequest(undefined, { key: KEY, id: ID, email: undefined }, io)
    )
    expect(JSON.parse(frames[0] ?? '')).toMatchObject({
      type: 'session',
      id: ID,
      ok: false,
      code: 'refused',
    })
  })

  test('a defect in the issuer is answered refused, once, and logged without the frame', async () => {
    const { frames, warnings, io } = recorder()
    const issuer: DesktopSessionIssuer = {
      issue: () => Effect.die('boom'),
      endAll: Effect.void,
      handOver: Effect.void,
    }
    await Effect.runPromise(
      answerSessionRequest(issuer, { key: KEY, id: ID, email: 'a@b.test' }, io)
    )
    expect(frames).toHaveLength(1)
    expect(JSON.parse(frames[0] ?? '')).toMatchObject({ ok: false, code: 'refused' })
    expect(warnings.join('\n')).not.toContain('a@b.test')
  })
})

const channelOver = () => {
  const listeners: { data?: (chunk: Uint8Array) => void; end?: () => void } = {}
  const { frames, warnings } = recorder()
  const io: ChannelIo = {
    onData: (listener) => {
      listeners.data = listener
    },
    onEnd: (listener) => {
      listeners.end = listener
    },
    writeFrame: (line) => frames.push(line),
    warn: (message) => warnings.push(message),
  }
  const channel = openDesktopChannel(io)
  const send = (frame: object) =>
    listeners.data?.(new TextEncoder().encode(`${JSON.stringify(frame)}\n`))
  return { channel, frames, warnings, send, end: () => listeners.end?.() }
}

describe('the channel serves sessions', () => {
  const granted: DesktopSessionAnswer = {
    ok: true,
    cookie: { name: 'better-auth.session_token', value: 'secret-cookie-value' },
    expiresAt: '2026-12-19T21:00:00.000Z',
  }

  test('a keyed request after hello is answered by the issuer, and the value is never warned', async () => {
    const { channel, frames, warnings, send } = channelOver()
    const release = channel.serveSessions({
      issue: () => Effect.succeed(granted),
      endAll: Effect.void,
      handOver: Effect.void,
    })
    send({ v: 1, k: KEY, type: 'hello', os: 'macos', ops: [] })
    send({ v: 1, k: KEY, type: 'session_request', id: ID })
    await Bun.sleep(10)
    const answers = frames.map((line) => JSON.parse(line)).filter((f) => f.type === 'session')
    expect(answers).toEqual([{ v: 1, k: KEY, type: 'session', id: ID, ...granted }])
    expect(warnings.join('\n')).not.toContain('secret-cookie-value')
    await Effect.runPromise(release.end)
  })

  test('a request before hello or with another key is never answered', async () => {
    const { channel, frames, send } = channelOver()
    const release = channel.serveSessions({
      issue: () => Effect.succeed(granted),
      endAll: Effect.void,
      handOver: Effect.void,
    })
    send({ v: 1, k: KEY, type: 'session_request', id: ID })
    send({ v: 1, k: KEY, type: 'hello', os: 'macos', ops: [] })
    send({ v: 1, k: 'f'.repeat(64), type: 'session_request', id: ID })
    await Bun.sleep(10)
    expect(frames.some((line) => line.includes('"type":"session"'))).toBe(false)
    await Effect.runPromise(release.end)
  })

  test('the end of stdin ends every desktop session', async () => {
    const { channel, send, end } = channelOver()
    const ended: string[] = []
    const release = channel.serveSessions({
      issue: () => Effect.succeed(granted),
      endAll: Effect.sync(() => ended.push('all')),
      handOver: Effect.sync(() => ended.push('handed over')),
    })
    send({ v: 1, k: KEY, type: 'hello', os: 'macos', ops: [] })
    end()
    await Bun.sleep(10)
    expect(ended).toEqual(['all'])
    await Effect.runPromise(release.end)
  })

  test("the server's release stops serving and waits for the sessions to be deleted", async () => {
    const { channel, frames, send } = channelOver()
    const ended: string[] = []
    const release = channel.serveSessions({
      issue: () => Effect.succeed(granted),
      endAll: Effect.promise(() => Bun.sleep(5)).pipe(
        Effect.andThen(Effect.sync(() => ended.push('all')))
      ),
      handOver: Effect.void,
    })
    await Effect.runPromise(release.end)
    expect(ended).toEqual(['all'])
    send({ v: 1, k: KEY, type: 'hello', os: 'macos', ops: [] })
    send({ v: 1, k: KEY, type: 'session_request', id: ID })
    await Bun.sleep(10)
    const answers = frames.map((line) => JSON.parse(line)).filter((f) => f.type === 'session')
    expect(answers).toEqual([{ v: 1, k: KEY, type: 'session', id: ID, ok: false, code: 'refused' }])
  })

  test("an earlier server's release leaves the issuer a later server installed", async () => {
    const { channel, frames, send } = channelOver()
    const earlier = channel.serveSessions({
      issue: () => Effect.succeed(granted),
      endAll: Effect.void,
      handOver: Effect.void,
    })
    const release = channel.serveSessions({
      issue: () => Effect.succeed(granted),
      endAll: Effect.void,
      handOver: Effect.void,
    })
    await Effect.runPromise(earlier.end)
    send({ v: 1, k: KEY, type: 'hello', os: 'macos', ops: [] })
    send({ v: 1, k: KEY, type: 'session_request', id: ID })
    await Bun.sleep(10)
    const answers = frames.map((line) => JSON.parse(line)).filter((f) => f.type === 'session')
    expect(answers).toEqual([{ v: 1, k: KEY, type: 'session', id: ID, ...granted }])
    await Effect.runPromise(release.end)
  })
  test("a restart's release stops serving and keeps the sessions for the next server", async () => {
    const { channel, frames, send } = channelOver()
    const ended: string[] = []
    const release = channel.serveSessions({
      issue: () => Effect.succeed(granted),
      endAll: Effect.sync(() => ended.push('all')),
      handOver: Effect.sync(() => ended.push('handed over')),
    })
    await Effect.runPromise(release.handOver)
    expect(ended).toEqual(['handed over'])
    send({ v: 1, k: KEY, type: 'hello', os: 'macos', ops: [] })
    send({ v: 1, k: KEY, type: 'session_request', id: ID })
    await Bun.sleep(10)
    const answers = frames.map((line) => JSON.parse(line)).filter((f) => f.type === 'session')
    expect(answers).toEqual([{ v: 1, k: KEY, type: 'session', id: ID, ok: false, code: 'refused' }])
  })

  test('a server serving after the desktop app went away ends what was handed over, at once', async () => {
    const { channel, send, end } = channelOver()
    send({ v: 1, k: KEY, type: 'hello', os: 'macos', ops: [] })
    end()
    const ended: string[] = []
    const release = channel.serveSessions({
      issue: () => Effect.succeed(granted),
      endAll: Effect.sync(() => ended.push('all')),
      handOver: Effect.void,
    })
    await Bun.sleep(10)
    expect(ended).toEqual(['all'])
    await Effect.runPromise(release.handOver)
  })
})

/** An issuer of an app with no owner yet, minting the first account as given. */
const issuer = (firstAccount?: DesktopSessionIssuer['firstAccount']): DesktopSessionIssuer => ({
  issue: () => Effect.succeed({ ok: false, code: 'no-owner' }),
  endAll: Effect.void,
  handOver: Effect.void,
  ...(firstAccount === undefined ? {} : { firstAccount }),
})

describe("the owner's first account on the channel", () => {
  const url = `http://127.0.0.1:51234/auth/first-account#token=${'ab'.repeat(32)}`
  test('every first-account vector is read as the engine reads it', () => {
    for (const vector of vectors.firstAccountRequests) {
      const read = readDesktopLine(JSON.stringify(vector.frame), KEY)
      const kind =
        read.kind === 'first_account_request'
          ? 'first_account_request'
          : read.kind === 'unkeyed'
            ? 'foreign'
            : 'invalid'
      expect(kind, vector.why).toBe(vector.kind)
    }
  })

  test('a keyed ask after hello is answered once with the address, never warned', async () => {
    const { channel, frames, warnings, send } = channelOver()
    const release = channel.serveSessions(issuer(Effect.succeed({ ok: true, url })))
    send({ v: 1, k: KEY, type: 'first_account_request', id: ID })
    send({ v: 1, k: KEY, type: 'hello', os: 'macos', ops: [] })
    send({ v: 1, k: 'f'.repeat(64), type: 'first_account_request', id: ID })
    send({ v: 1, k: KEY, type: 'first_account_request', id: ID })
    await Bun.sleep(10)
    const answers = frames.map((line) => JSON.parse(line)).filter((f) => f.type === 'first_account')
    expect(answers).toEqual([{ v: 1, k: KEY, type: 'first_account', id: ID, ok: true, url }])
    expect(Option.isSome(decodeDesktopFirstAccountAnswerFrame(answers[0]))).toBe(true)
    expect(warnings.join('\n')).not.toContain('ab'.repeat(32))
    await Effect.runPromise(release.end)
  })

  test('with no way to mint, or a defect minting, the answer is refused', async () => {
    for (const firstAccount of [undefined, Effect.die('boom')]) {
      const { frames, io } = recorder()
      await Effect.runPromise(
        answerFirstAccountRequest(issuer(firstAccount), { key: KEY, id: ID }, io)
      )
      expect(frames).toHaveLength(1)
      expect(JSON.parse(frames[0] ?? '')).toMatchObject({ ok: false, code: 'refused' })
    }
  })
})
