/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The engine's framing against the shared vectors of the ADR-115 D4 channel.
 *
 * The desktop's Rust half (`desktop/src-tauri/src/computer_tests.rs`) and the
 * E2E harness's desktop fake (`specs/fixtures/computer-channel-vectors.test.ts`)
 * replay the same file. The engine reads what the desktop writes — `hello`,
 * `reply`, the keys, the byte stream however it is cut — and writes what the
 * desktop classifies, so a request or a `folders` frame it encodes must be
 * byte-identical to the vector line the desktop reads as one.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  createLineSplitter,
  encodeFolders,
  encodeRequest,
  grantShapeRefusal,
  isChannelKey,
  keyMatches,
  readDesktopLine,
} from './computer-desktop-frames'
import type { ComputerFailureCode } from '@/domain/models/app/automations/actions/computer/computer-failure-service'

interface Vectors {
  readonly key: string
  readonly classify: readonly { line: string; kind: string }[]
  readonly split: readonly {
    max: number
    chunks?: string[]
    chunksHex?: string[]
    pieces: ({ line: string } | { oversize: number })[]
  }[]
  readonly replies: readonly {
    id: string
    answer: { kind: 'ok' } | { kind: 'refuse'; code: ComputerFailureCode; message: string }
    line: string
  }[]
  readonly hello: readonly { os: string; ops: string[]; line: string }[]
  readonly keys: {
    readonly shape: readonly { text: string; key: boolean }[]
    readonly match: readonly { candidate: unknown; matches: boolean }[]
  }
}

const VECTORS_PATH = join(
  import.meta.dir,
  '..',
  '..',
  '..',
  'desktop',
  'src-tauri',
  'computer-channel-vectors.json'
)

const vectors = JSON.parse(readFileSync(VECTORS_PATH, 'utf8')) as Vectors

/** A table that went empty would make its test pass vacuously. */
const nonEmpty = <T>(name: string, items: readonly T[]): readonly T[] => {
  if (items.length === 0) throw new Error(`the vectors' ${name} table is empty`)
  return items
}

describe('the shared vectors, read by the engine', () => {
  test('a key has the shape of 64 lower-case hexadecimal characters', () => {
    for (const { text, key } of nonEmpty('keys.shape', vectors.keys.shape)) {
      expect(isChannelKey(text)).toBe(key)
    }
  })

  test('a key matches only itself', () => {
    for (const { candidate, matches } of nonEmpty('keys.match', vectors.keys.match)) {
      expect(keyMatches(vectors.key, candidate)).toBe(matches)
    }
  })

  test('every hello line is accepted, with its key, system and operations', () => {
    for (const hello of nonEmpty('hello', vectors.hello)) {
      expect(readDesktopLine(hello.line, undefined)).toEqual({
        kind: 'hello',
        key: vectors.key,
        os: hello.os,
        ops: hello.ops,
      })
    }
  })

  test('every reply line settles its request as the vector answers', () => {
    for (const reply of nonEmpty('replies', vectors.replies)) {
      const read = readDesktopLine(reply.line, vectors.key)
      expect(read).toEqual({
        kind: 'reply',
        reply:
          reply.answer.kind === 'ok'
            ? { id: reply.id, ok: true }
            : {
                id: reply.id,
                ok: false,
                code: reply.answer.code,
                // On the wire a refusal's message starts with its code (ADR-115 D2).
                message: reply.answer.message.startsWith(reply.answer.code)
                  ? reply.answer.message
                  : `${reply.answer.code}: ${reply.answer.message}`,
              },
      })
    }
  })

  test('a reply under another key is never acted on', () => {
    const [reply] = nonEmpty('replies', vectors.replies)
    expect(readDesktopLine(String(reply?.line), 'f'.repeat(64))).toEqual({ kind: 'unkeyed' })
  })

  test('the byte stream is split into the vector lines, however it is cut', () => {
    for (const vector of nonEmpty('split', vectors.split)) {
      const pieces: ({ line: string } | { oversize: number })[] = []
      const splitter = createLineSplitter(
        {
          onLine: (line) => pieces.push({ line }),
          onOversize: (bytes) => pieces.push({ oversize: bytes }),
        },
        vector.max
      )
      const chunks =
        vector.chunksHex?.map((hex) => Buffer.from(hex, 'hex')) ??
        (vector.chunks ?? []).map((chunk) => Buffer.from(chunk, 'utf8'))
      for (const chunk of chunks) splitter.feed(chunk)
      splitter.finish()
      expect(pieces).toEqual(vector.pieces)
    }
  })

  test('a request and a folders frame the engine writes are the lines the desktop classifies', () => {
    const lines = nonEmpty('classify', vectors.classify)
    const request = lines.find(
      (vector) => vector.kind === 'request' && vector.line.startsWith('{"v":1,')
    )
    const folders = lines.filter((vector) => vector.kind === 'folders')
    expect(
      encodeRequest(vectors.key, '3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b', 'notify', {
        title: 'Invoice ready',
      })
    ).toBe(`${String(request?.line)}\n`)
    expect(folders.map((vector) => `${vector.line}\n`)).toEqual([
      encodeFolders(vectors.key, ['invoices', 'scans']),
      encodeFolders(vectors.key, []),
    ])
  })
})

describe('readDesktopLine', () => {
  test('before hello, only a hello is a frame', () => {
    expect(readDesktopLine('{"v":1,"type":"reply","id":"x","ok":true}', undefined)).toEqual({
      kind: 'unkeyed',
    })
    expect(readDesktopLine('not json', undefined)).toEqual({ kind: 'unkeyed' })
  })

  test('after hello, a second hello and a reply with an unknown code are malformed', () => {
    const key = vectors.key
    expect(
      readDesktopLine(`{"v":1,"k":"${key}","type":"hello","os":"macos","ops":[]}`, key)
    ).toEqual({ kind: 'malformed', reason: 'a second hello' })
    expect(
      readDesktopLine(`{"v":1,"k":"${key}","type":"reply","id":"a","ok":false,"code":"nope"}`, key)
    ).toEqual({ kind: 'malformed', reason: 'reply.code is not a code of the family' })
  })

  test('a keyed grants frame it cannot read is told apart, so its grants are cleared', () => {
    const key = vectors.key
    expect(readDesktopLine(`{"v":1,"k":"${key}","type":"grants","folders":"x"}`, key)).toEqual({
      kind: 'unreadable-grants',
      reason: 'grants.folders is not a list of folders',
    })
    expect(readDesktopLine(`{"v":2,"k":"${key}","type":"grants","folders":[]}`, key)).toEqual({
      kind: 'unreadable-grants',
      reason: 'v is 2, not 1',
    })
    expect(
      readDesktopLine(`{"v":1,"k":"${'f'.repeat(64)}","type":"grants","folders":"x"}`, key)
    ).toEqual({ kind: 'unkeyed' })
  })
})

describe('grantShapeRefusal', () => {
  test('keeps a grant with a folder name and an absolute path', () => {
    expect(grantShapeRefusal({ name: 'invoices', path: '/Users/camille/Invoices' })).toBeUndefined()
  })

  test('refuses a name outside the folder grammar and a relative path', () => {
    expect(grantShapeRefusal({ name: 'Invoices/..', path: '/Users/camille/Invoices' })).toBe(
      'its name is not a folder name'
    )
    expect(grantShapeRefusal({ name: 'invoices', path: 'Invoices' })).toBe(
      'its path is not absolute'
    )
  })
})
