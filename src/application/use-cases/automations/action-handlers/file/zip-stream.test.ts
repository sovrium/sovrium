/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Chunk, Effect, Stream } from 'effect'
import { readZipEntries } from './zip-read'
import { closingOf, zipStreamOf, type ZipPart } from './zip-stream'

const encoder = new TextEncoder()

const PARTS: readonly ZipPart[] = [
  { name: 'records/projects.json', bytes: encoder.encode('{"name":"Quartzite"}\n'.repeat(50)) },
  { name: 'files/1-devis été.txt', bytes: encoder.encode('1,200 euros'), packed: true },
  { name: 'files/2-empty.txt', bytes: new Uint8Array() },
]

const written = (parts: Stream.Stream<ZipPart>) =>
  Effect.runPromise(Stream.runCollect(zipStreamOf(parts)))

describe('zipStreamOf', () => {
  test('its bytes read back as the files given, in their order', async () => {
    const archive = Buffer.concat(await written(Stream.fromIterable(PARTS)))
    expect(readZipEntries(new Uint8Array(archive))).toEqual(
      PARTS.map(({ name, bytes }) => ({ name, bytes }))
    )
  })

  test('the system unzip accepts it, and one of no file too', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'sovrium-zip-stream-'))
    try {
      const file = join(folder, 'a.zip')
      writeFileSync(file, Buffer.concat(await written(Stream.fromIterable(PARTS))))
      const checked = Bun.spawnSync(['unzip', '-tqq', file])
      expect(checked.exitCode, checked.stderr.toString()).toBe(0)
      expect(readZipEntries(new Uint8Array(Buffer.concat(await written(Stream.empty))))).toEqual([])
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  test('a file goes out before the next one is asked for', async () => {
    const asked: string[] = []
    const lazy = Stream.fromIterable(PARTS).pipe(
      Stream.rechunk(1),
      Stream.tap(({ name }) => Effect.sync(() => asked.push(name)))
    )
    await Effect.runPromise(Stream.runCollect(Stream.take(zipStreamOf(lazy), 1)))
    expect(asked).toEqual(['records/projects.json'])
  })

  test('a failure writes no closing list, so the bytes before it are no archive', async () => {
    const chunks: Uint8Array[] = []
    const failing = Stream.concat(Stream.fromIterable(PARTS), Stream.fail('gone'))
    const outcome = await Effect.runPromise(
      Effect.result(
        Stream.runForEach(zipStreamOf(failing), (chunk) => Effect.sync(() => chunks.push(chunk)))
      )
    )
    expect(outcome._tag).toBe('Failure')
    expect(Buffer.concat(chunks).includes(Buffer.from([0x50, 0x4b, 0x05, 0x06]))).toBe(false)
  })
})

/** The four bytes each record opens with. */
const signatures = (parts: readonly Uint8Array[]) =>
  parts.map((bytes) => new DataView(bytes.buffer).getUint32(0, true))

describe('closingOf', () => {
  const part = {
    name: encoder.encode('a.txt'),
    method: 0 as const,
    crc: 0,
    compressedSize: 3,
    size: 3,
    at: 0,
  }

  test('a small archive ends with the plain record alone', () => {
    expect(signatures(closingOf({ written: Chunk.of(part), offset: 38 }))).toEqual([
      0x02_01_4b_50, 0x06_05_4b_50,
    ])
  })

  test('past 65,535 files the 64-bit count is written', () => {
    const many = Chunk.fromIterable(Array.from({ length: 70_000 }, () => part))
    const closing = closingOf({ written: many, offset: 38 })
    const [wide, locator, end] = closing.slice(-3).map((bytes) => new DataView(bytes.buffer))
    expect(wide?.getUint32(0, true)).toBe(0x06_06_4b_50)
    expect(wide?.getBigUint64(32, true)).toBe(70_000n)
    expect(locator?.getUint32(0, true)).toBe(0x07_06_4b_50)
    expect(end?.getUint16(10, true)).toBe(0xff_ff)
  })

  test('a file past 4 GB says where it is in 64 bits', () => {
    const at = 5_000_000_000
    const [line, wide] = closingOf({ written: Chunk.of({ ...part, at }), offset: at + 38 })
    const view = new DataView(line!.buffer)
    expect(view.getUint32(42, true)).toBe(0xff_ff_ff_ff)
    expect(view.getUint16(30, true)).toBe(12)
    expect(view.getBigUint64(46 + part.name.length + 4, true)).toBe(BigInt(at))
    expect(new DataView(wide!.buffer).getBigUint64(48, true)).toBe(BigInt(at + 38))
  })
})
