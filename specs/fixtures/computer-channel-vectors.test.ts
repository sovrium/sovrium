/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The E2E desktop fake against the shared vectors of the ADR-115 D4 channel.
 *
 * The desktop app's Rust half replays the same file
 * (`desktop/src-tauri/src/computer_tests.rs`), so the fake the specs drive and the
 * shell people run cannot disagree on a line, a split or a reply without one of the two
 * suites going red. Only the cases the shell implements are in the file.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  classifyEngineLine,
  createLineSplitter,
  desktopArgRefusal,
  encodeFrame,
  grantsFrame,
  helloFrame,
  isChannelKey,
  isFolderName,
  isOpenFileType,
  isOpenUrl,
  OPEN_FILE_TYPES,
  keyMatches,
  replyFrame,
  type ComputerFailureCode,
  type DesktopAnswer,
  type DesktopOp,
  type DesktopOs,
  type FolderGrant,
  type RequestFrame,
} from './computer-desktop-core'

interface Vectors {
  readonly key: string
  readonly classify: readonly { line: string; kind: string; reason?: string }[]
  readonly args: readonly {
    op: string
    args: Record<string, unknown>
    offered: DesktopOp[]
    code: string | null
    rule: string | null
  }[]
  readonly clipboardTexts: readonly {
    repeat: string
    times: number
    code: string | null
  }[]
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
  readonly hello: readonly { os: DesktopOs; ops: DesktopOp[]; line: string }[]
  readonly grants: readonly { folders: FolderGrant[]; line: string }[]
  readonly openUrls: readonly { url: string; ok: boolean }[]
  readonly openFileTypes: readonly string[]
  readonly openFileNames: readonly { name: string; ok: boolean }[]
  readonly folderNames: readonly { name: string; ok: boolean }[]
  readonly keys: {
    readonly shape: readonly { text: string; key: boolean }[]
    readonly match: readonly { candidate: unknown; matches: boolean }[]
  }
}

const VECTORS_PATH = join(
  import.meta.dir,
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

describe('the shared channel vectors (ADR-115 D4)', () => {
  test('every stdout line is classified as the desktop classifies it', () => {
    for (const vector of nonEmpty('classify', vectors.classify)) {
      const got = classifyEngineLine(vector.line, vectors.key)
      const actual: { readonly line: string; readonly kind: string } = {
        line: vector.line,
        kind: got.kind,
      }
      expect(actual).toEqual({ line: vector.line, kind: vector.kind })
      if (got.kind === 'malformed' && vector.reason !== undefined) {
        expect(got.reason).toBe(vector.reason)
      }
    }
  })

  test('every request is refused, or not, as the desktop refuses it', () => {
    for (const vector of nonEmpty('args', vectors.args)) {
      const request: RequestFrame = {
        v: 1,
        k: vectors.key,
        type: 'request',
        id: '3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b',
        op: vector.op,
        args: vector.args,
      }
      const got = desktopArgRefusal(request, vector.offered)
      const actual: {
        readonly op: string
        readonly code: string | null
        readonly rule: string | null
      } = { op: vector.op, code: got?.code ?? null, rule: got?.violation.rule ?? null }
      expect(actual).toEqual({ op: vector.op, code: vector.code, rule: vector.rule })
    }
  })

  test('every clipboard text is held to the same 100,000 characters', () => {
    for (const vector of nonEmpty('clipboardTexts', vectors.clipboardTexts)) {
      const request: RequestFrame = {
        v: 1,
        k: vectors.key,
        type: 'request',
        id: '3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b',
        op: 'clipboard',
        args: { text: vector.repeat.repeat(vector.times) },
      }
      const got = desktopArgRefusal(request, ['clipboard'])
      const actual: { readonly times: number; readonly code: string | null } = {
        times: vector.times,
        code: got?.code ?? null,
      }
      expect(actual).toEqual({ times: vector.times, code: vector.code })
      if (got !== undefined) expect(got.violation.rule).toBe('clipboard-args')
    }
  })

  test('every byte stream splits into the same pieces, in order', () => {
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
        vector.chunksHex !== undefined
          ? vector.chunksHex.map((hex) => Buffer.from(hex, 'hex'))
          : (vector.chunks ?? []).map((text) => Buffer.from(text, 'utf8'))
      for (const chunk of chunks) splitter.push(chunk)
      splitter.end()
      expect(pieces).toEqual(vector.pieces)
    }
  })

  test('every reply is byte-identical to the desktop one', () => {
    for (const vector of nonEmpty('replies', vectors.replies)) {
      const answer: DesktopAnswer =
        vector.answer.kind === 'ok'
          ? { kind: 'ok' }
          : { kind: 'refuse', code: vector.answer.code, message: vector.answer.message }
      const frame = replyFrame(vectors.key, vector.id, answer)
      if (frame === undefined) throw new Error('a vector reply is never silent')
      expect(encodeFrame(frame)).toBe(`${vector.line}\n`)
    }
  })

  test('every hello is byte-identical to the desktop one', () => {
    for (const vector of nonEmpty('hello', vectors.hello)) {
      const frame = helloFrame(vectors.key, { os: vector.os, ops: vector.ops })
      expect(encodeFrame(frame)).toBe(`${vector.line}\n`)
    }
  })

  test('every grants frame is byte-identical to the desktop one', () => {
    for (const vector of nonEmpty('grants', vectors.grants)) {
      expect(encodeFrame(grantsFrame(vectors.key, vector.folders))).toBe(`${vector.line}\n`)
    }
  })

  test('every address is opened, or not, as the desktop decides', () => {
    for (const vector of nonEmpty('openUrls', vectors.openUrls)) {
      expect({ url: vector.url, ok: isOpenUrl(vector.url) }).toEqual(vector)
    }
  })

  test('the file types open opens are the shell list, read the same way', () => {
    expect(OPEN_FILE_TYPES).toEqual(nonEmpty('openFileTypes', vectors.openFileTypes))
    for (const vector of nonEmpty('openFileNames', vectors.openFileNames)) {
      expect({ name: vector.name, ok: isOpenFileType(vector.name) }).toEqual(vector)
    }
  })

  test('folder names follow the same grammar', () => {
    for (const vector of nonEmpty('folderNames', vectors.folderNames)) {
      expect({ name: vector.name, ok: isFolderName(vector.name) }).toEqual(vector)
    }
  })

  test('keys have the same shape and match the same candidates', () => {
    for (const vector of nonEmpty('keys.shape', vectors.keys.shape)) {
      expect({ text: vector.text, key: isChannelKey(vector.text) }).toEqual(vector)
    }
    for (const vector of nonEmpty('keys.match', vectors.keys.match)) {
      expect(keyMatches(vectors.key, vector.candidate)).toBe(vector.matches)
    }
  })
})
