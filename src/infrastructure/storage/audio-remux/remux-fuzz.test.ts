/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { EBML_ID, elementIdBytes, writeElement } from './ebml'
import { writeBox, writeFullBox } from './iso-bmff-boxes'
import { readIsoAudioTrack } from './iso-bmff-read'
import { concatBytes, latin1Bytes, MAX_AUDIO_FRAMES, RemuxRefusal, uintBytes } from './media-bytes'
import { remuxAudio } from './remux-audio'

/**
 * The remux reads uploads nobody vetted. Whatever the bytes, it must answer
 * with an audio file or a {@link RemuxRefusal} — never another throw, never a
 * hang, and never an allocation sized from a number the file merely declares.
 * Deterministic: every mutation comes from a seeded generator.
 */

const FIXTURES = join(import.meta.dir, '../../../../specs/fixtures/audio')
const fixtures = readdirSync(FIXTURES)
  .filter((name) => !name.endsWith('.md'))
  .map((name) => ({ name, bytes: new Uint8Array(readFileSync(join(FIXTURES, name))) }))

/** mulberry32: a tiny seeded generator, so a failing case replays. */
const generator = (seed: number) => {
  let state = seed
  return (): number => {
    state = (state + 0x6d_2b_79_f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

/** What the remux made of `bytes`: `ok` with the output size, a refusal, or the stray throw. */
const outcome = (bytes: Uint8Array): { kind: 'ok'; size: number } | { kind: string } => {
  try {
    return { kind: 'ok', size: remuxAudio(bytes).bytes.length }
  } catch (error) {
    if (error instanceof RemuxRefusal) return { kind: 'refused' }
    return { kind: `threw ${String(error)}` }
  }
}

/** Every stray throw and every output larger than its input allows, labelled. */
const strays = (cases: readonly { label: string; bytes: Uint8Array }[]): readonly string[] =>
  cases.flatMap(({ label, bytes }) => {
    const result = outcome(bytes)
    if (result.kind === 'refused') return []
    if ('size' in result) return result.size <= bytes.length + 4096 ? [] : [`${label}: grew`]
    return [`${label}: ${result.kind}`]
  })

describe('the remux over damaged copies of every fixture', () => {
  test.each(fixtures.map((fixture) => [fixture.name, fixture.bytes] as const))(
    '%s truncated anywhere is read or refused',
    (_, bytes) => {
      const cases = Array.from({ length: Math.ceil(bytes.length / 61) }, (__, i) => ({
        label: `cut at ${String(i * 61)}`,
        bytes: bytes.subarray(0, i * 61),
      }))
      expect(strays(cases)).toEqual([])
    }
  )

  test.each(fixtures.map((fixture, i) => [fixture.name, fixture.bytes, i] as const))(
    '%s with random bytes overwritten is read or refused',
    (_, bytes, seed) => {
      const random = generator(seed + 1)
      const cases = Array.from({ length: 600 }, (__, i) => {
        const copy = bytes.slice()
        const at = Math.floor(random() * (copy.length - 8))
        // Half the cases flip single bytes; half write a run of 0x00 or 0xff,
        // which turns any size field it lands on into 0, 1 or a huge value.
        if (i % 2 === 0) {
          copy[at] = Math.floor(random() * 256)
          copy[Math.floor(random() * copy.length)] = Math.floor(random() * 256)
        } else {
          copy.fill(random() < 0.5 ? 0xff : 0x00, at, at + 1 + Math.floor(random() * 8))
        }
        return { label: `mutation ${String(i)} at ${String(at)}`, bytes: copy }
      })
      expect(strays(cases)).toEqual([])
    }
  )
})

// ── hand-made bombs: a few bytes declaring an enormous amount ──

const u32 = (value: number) => uintBytes(value, 4)
const aacEntry = readIsoAudioTrack(
  fixtures.find((fixture) => fixture.name === 'reunion-lundi.mp4')!.bytes
).stsd

/** An MP4 whose one AAC track is indexed by `stbl` (and, when given, fragmented by `fragments`). */
const isoFile = (
  stbl: readonly Uint8Array[],
  fragments: readonly Uint8Array[] = [],
  edts: readonly Uint8Array[] = []
) => {
  const trak = writeBox('trak', [
    writeFullBox('tkhd', 0, 3, [u32(0), u32(0), u32(1), new Uint8Array(68)]),
    ...edts,
    writeBox('mdia', [
      writeFullBox('mdhd', 0, 0, [u32(0), u32(0), u32(48_000), u32(0), u32(0)]),
      writeFullBox('hdlr', 0, 0, [u32(0), latin1Bytes('soun'), new Uint8Array(13)]),
      writeBox('minf', [writeBox('stbl', [aacEntry, ...stbl])]),
    ]),
  ])
  const mvex = writeBox('mvex', [
    writeFullBox('trex', 0, 0, [u32(1), u32(1), u32(1024), u32(0), u32(0)]),
  ])
  const mvhd = writeFullBox('mvhd', 0, 0, [u32(0), u32(0), u32(1000), u32(0), new Uint8Array(80)])
  return concatBytes([
    writeBox('ftyp', [latin1Bytes('isom'), u32(0)]),
    writeBox('moov', [mvhd, trak, mvex]),
    ...fragments,
    writeBox('mdat', [new Uint8Array(4096)]),
  ])
}

const trunOf = (tfhdFlags: number, defaults: readonly number[], count: number) =>
  writeBox('moof', [
    writeBox('traf', [
      writeFullBox('tfhd', 0, tfhdFlags, [u32(1), ...defaults.map(u32)]),
      writeFullBox('trun', 0, 0, [u32(count)]),
    ]),
  ])

/** The refusal `bytes` earn, failing the test on success or on a stray throw. */
const refusal = (bytes: Uint8Array): string => {
  try {
    remuxAudio(bytes)
  } catch (error) {
    if (error instanceof RemuxRefusal) return error.message
    throw error
  }
  throw new Error('expected a refusal')
}

/** Run `read` and return what it took, in milliseconds. */
const timed = (read: () => void): number => {
  const start = performance.now()
  read()
  return performance.now() - start
}

describe('declared sizes the remux never allocates from', () => {
  test('a fragment run declaring 2^31 samples is refused before one is read', () => {
    const bytes = isoFile([], [trunOf(0x08 | 0x10, [1024, 0], 0x7f_ff_ff_ff)])
    expect(timed(() => refusal(bytes))).toBeLessThan(500)
    expect(refusal(bytes)).toContain(`more than ${String(MAX_AUDIO_FRAMES)}`)
  })

  test('a fragment whose default sample size is 4 GiB is refused, not allocated', () => {
    expect(refusal(isoFile([], [trunOf(0x08 | 0x10, [1024, 0xff_ff_ff_ff], 3)]))).toContain(
      'outside the file'
    )
  })

  test('a uniform stsz declaring more samples than the frame bound is refused', () => {
    const stsz = writeFullBox('stsz', 0, 0, [u32(0), u32(MAX_AUDIO_FRAMES + 1)])
    expect(refusal(isoFile([stsz]))).toContain('audio samples')
  })

  test('sample sizes that sum past the file are refused before the output is sized', () => {
    const big = 50_000_000
    const stbl = [
      writeFullBox('stsz', 0, 0, [u32(0), u32(2), u32(big), u32(big)]),
      writeFullBox('stco', 0, 0, [u32(2), u32(0), u32(0)]),
      writeFullBox('stsc', 0, 0, [u32(1), u32(1), u32(1), u32(1)]),
    ]
    expect(refusal(isoFile(stbl))).toContain('outside the file')
  })

  test('stsc runs that each restart at chunk 1 cost their length, not length x chunks', () => {
    const chunks = 40_000
    const runs = Array.from({ length: 40_000 }, (_, i) =>
      concatBytes([u32(i % 2 === 0 ? 1 : 0xff_ff_ff_f0), u32(0), u32(1)])
    )
    const stbl = [
      writeFullBox('stsz', 0, 0, [u32(1), u32(1)]),
      writeFullBox('stco', 0, 0, [u32(chunks), new Uint8Array(chunks * 4)]),
      writeFullBox('stsc', 0, 0, [u32(runs.length), ...runs]),
    ]
    const bytes = isoFile(stbl)
    expect(timed(() => refusal(bytes))).toBeLessThan(500)
  })

  test('an elst declaring more edits than its box holds is refused', () => {
    const stbl = [
      writeFullBox('stsz', 0, 0, [u32(8), u32(1)]),
      writeFullBox('stco', 0, 0, [u32(1), u32(0)]),
      writeFullBox('stsc', 0, 0, [u32(1), u32(1), u32(1), u32(1)]),
    ]
    const edts = writeBox('edts', [writeFullBox('elst', 0, 0, [u32(0xff_ff_ff_ff)])])
    expect(refusal(isoFile(stbl, [], [edts]))).toContain('elst table overruns')
  })

  test('a box with a 64-bit size of 2^53 is refused', () => {
    const bytes = concatBytes([
      u32(1),
      latin1Bytes('moov'),
      uintBytes(2 ** 53 - 1, 8),
      new Uint8Array(16),
    ])
    expect(refusal(bytes)).toContain('overruns')
  })

  test('a flood of empty boxes is refused once it passes the list bound', () => {
    const empty = concatBytes([u32(8), latin1Bytes('free')])
    const flood = new Uint8Array(empty.length * 1_100_000)
    for (let i = 0; i < 1_100_000; i++) flood.set(empty, i * empty.length)
    expect(refusal(flood)).toContain('boxes side by side')
  })

  const ebmlHead = writeElement(EBML_ID.header, [])

  test.each([
    ['2^56 - 2', [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xfe], 'too large'],
    ['2^40', [0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00], 'overruns'],
  ])('an EBML element declaring %s bytes is refused', (_, size, reason) => {
    const bytes = concatBytes([
      ebmlHead,
      elementIdBytes(EBML_ID.segment),
      new Uint8Array(size),
      new Uint8Array(32),
    ])
    expect(refusal(bytes)).toContain(reason)
  })

  test('a flood of 2-byte Void elements is refused once it passes the list bound', () => {
    const voids = new Uint8Array(2 * 1_100_000)
    for (let i = 0; i < voids.length; i += 2) voids.set([0xec, 0x80], i)
    const bytes = concatBytes([ebmlHead, writeElement(EBML_ID.segment, [voids])])
    expect(refusal(bytes)).toContain('elements side by side')
  })

  test('nested unknown sizes are refused, not followed', () => {
    const unknown = new Uint8Array([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])
    const bytes = concatBytes([
      ebmlHead,
      elementIdBytes(EBML_ID.segment),
      unknown,
      elementIdBytes(EBML_ID.cluster),
      unknown,
      elementIdBytes(EBML_ID.blockGroup),
      unknown,
      new Uint8Array(64),
    ])
    expect(strays([{ label: 'nested unknown', bytes }])).toEqual([])
  })
})
