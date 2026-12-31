/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { boxesIn, childBox, descend, writeBox, writeFullBox } from './iso-bmff-boxes'
import { readIsoAudioTrack } from './iso-bmff-read'
import { writeM4a } from './iso-bmff-write'
import { concatBytes, latin1Bytes, RemuxRefusal, u32, uintBytes } from './media-bytes'

// ── builders: just enough ISO-BMFF to describe a video with one or two tracks ──

const n32 = (value: number) => uintBytes(value, 4)
const n16 = (value: number) => uintBytes(value, 2)
const zeros = (length: number) => new Uint8Array(length)
const box = (type: string, ...parts: Uint8Array[]) => writeBox(type, parts)
const full = (type: string, version: number, flags: number, ...parts: Uint8Array[]) =>
  writeFullBox(type, version, flags, parts)

/** An `esds` announcing `objectType` (0x40 = AAC). */
const esds = (objectType: number) => {
  const config = [0x04, 13, objectType, 0x15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  return full('esds', 0, 0, new Uint8Array([0x03, 3 + config.length, 0, 1, 0, ...config]))
}

/** A version-0 sound sample entry of `type`, carrying `children`. */
const soundEntry = (type: string, ...children: Uint8Array[]) =>
  box(
    type,
    zeros(6),
    n16(1),
    zeros(8),
    n16(1),
    n16(16),
    zeros(4),
    n32(16_000 * 65_536),
    ...children
  )

const videoEntry = () => box('avc1', zeros(6), n16(1), zeros(70))

interface TrackSpec {
  readonly id: number
  readonly handler: 'soun' | 'vide'
  readonly entry: Uint8Array
  readonly sizes: readonly number[]
  /** Samples per chunk runs: `[firstChunk, samplesPerChunk]`. */
  readonly stsc: readonly (readonly [number, number])[]
  readonly chunkOffsets: readonly number[]
  readonly uniformSize?: boolean
  readonly co64?: boolean
  readonly duration?: number
}

const trak = (spec: TrackSpec) => {
  const count = spec.sizes.length
  const stsz =
    spec.uniformSize === true
      ? full('stsz', 0, 0, n32(spec.sizes[0] ?? 0), n32(count))
      : full('stsz', 0, 0, n32(0), n32(count), ...spec.sizes.map(n32))
  const offsets = spec.co64
    ? full(
        'co64',
        0,
        0,
        n32(spec.chunkOffsets.length),
        ...spec.chunkOffsets.map((o) => uintBytes(o, 8))
      )
    : full('stco', 0, 0, n32(spec.chunkOffsets.length), ...spec.chunkOffsets.map(n32))
  const stbl = box(
    'stbl',
    full('stsd', 0, 0, n32(1), spec.entry),
    full('stts', 0, 0, ...(count === 0 ? [n32(0)] : [n32(1), n32(count), n32(1024)])),
    full(
      'stsc',
      0,
      0,
      n32(spec.stsc.length),
      ...spec.stsc.flatMap(([first, per]) => [n32(first), n32(per), n32(1)])
    ),
    stsz,
    offsets
  )
  return box(
    'trak',
    full('tkhd', 0, 3, zeros(8), n32(spec.id), zeros(68)),
    box(
      'mdia',
      full(
        'mdhd',
        0,
        0,
        zeros(8),
        n32(16_000),
        n32(spec.duration ?? count * 1024),
        n16(0x55_c4),
        n16(0)
      ),
      full('hdlr', 0, 0, n32(0), latin1Bytes(spec.handler), zeros(12), latin1Bytes('x\0')),
      box('minf', stbl)
    )
  )
}

const mvhd = () => full('mvhd', 0, 0, zeros(8), n32(1000), n32(2500), zeros(80))
const ftyp = () => box('ftyp', latin1Bytes('isom'), n32(0), latin1Bytes('isom'))

/** Sample `i` of a test: `size` bytes of the value `fill`, so its origin is readable in the output. */
const sample = (size: number, fill: number) => new Uint8Array(size).fill(fill)

/** A progressive file: ftyp, then mdat holding `payload`, then moov (moov LAST, as a `.mov` recorder leaves it). */
const moovLast = (payload: Uint8Array, traks: (dataStart: number) => Uint8Array[]) => {
  const head = ftyp()
  const dataStart = head.length + 8
  return concatBytes([head, box('mdat', payload), box('moov', mvhd(), ...traks(dataStart))])
}

/** A progressive file with moov FIRST: its size is measured before the offsets are known. */
const moovFirst = (payload: Uint8Array, traks: (dataStart: number) => Uint8Array[]) => {
  const head = ftyp()
  const probe = box('moov', mvhd(), ...traks(0))
  const dataStart = head.length + probe.length + 8
  return concatBytes([head, box('moov', mvhd(), ...traks(dataStart)), box('mdat', payload)])
}

/** The bytes of every sample the output M4A indexes, end to end, and its stco offset. */
const outputSamples = (m4a: Uint8Array) => {
  const track = readIsoAudioTrack(m4a)
  const parts = Array.from({ length: track.samples.length }, (_, i) =>
    m4a.subarray(track.samples.offsets[i]!, track.samples.offsets[i]! + track.samples.sizes[i]!)
  )
  return { track, bytes: concatBytes(parts) }
}

const AUDIO = [sample(5, 1), sample(7, 2), sample(3, 3), sample(6, 4)]
const AUDIO_BYTES = concatBytes(AUDIO)
const PICTURE = sample(40, 9)

describe('ISO-BMFF audio remux', () => {
  test('a moov after the mdat: the audio samples are found and copied, the picture left out', () => {
    // GIVEN: picture first, then four AAC samples in one chunk
    const file = moovLast(concatBytes([PICTURE, AUDIO_BYTES]), (at) => [
      trak({
        id: 1,
        handler: 'vide',
        entry: videoEntry(),
        sizes: [40],
        stsc: [[1, 1]],
        chunkOffsets: [at],
      }),
      trak({
        id: 2,
        handler: 'soun',
        entry: soundEntry('mp4a', esds(0x40)),
        sizes: AUDIO.map((s) => s.length),
        stsc: [[1, 4]],
        chunkOffsets: [at + 40],
      }),
    ])
    const track = readIsoAudioTrack(file)
    expect(track.hadVideo).toBe(true)
    // WHEN: written as an M4A
    const m4a = writeM4a(file, track)
    // THEN: ftyp, moov, one mdat of exactly the audio, and one sound track
    const top = boxesIn(m4a, 0, m4a.length)
    expect(top.map((b) => b.type)).toEqual(['ftyp', 'moov', 'mdat'])
    const mdat = top[2]!
    expect(m4a.subarray(mdat.payload, mdat.end)).toEqual(AUDIO_BYTES)
    const out = outputSamples(m4a)
    expect(out.bytes).toEqual(AUDIO_BYTES)
    expect(out.track.hadVideo).toBe(false)
    // AND: the one chunk offset points at the first byte of the mdat payload
    const stco = descend(m4a, top[1], ['trak', 'mdia', 'minf', 'stbl', 'stco'])!
    expect(u32(m4a, stco.payload + 8)).toBe(mdat.payload)
  })

  test('a moov before the mdat, with uniform sizes and samples spread over chunks by a multi-entry stsc', () => {
    const payload = concatBytes([
      sample(4, 1),
      sample(4, 2),
      PICTURE,
      sample(4, 3),
      sample(4, 4),
      sample(4, 5),
    ])
    const file = moovFirst(payload, (at) => [
      trak({
        id: 1,
        handler: 'soun',
        entry: soundEntry('mp4a', esds(0x40)),
        sizes: [4, 4, 4, 4, 4],
        uniformSize: true,
        // chunk 1 holds two samples, chunk 2 (after the picture) holds three
        stsc: [
          [1, 2],
          [2, 3],
        ],
        chunkOffsets: [at, at + 8 + 40],
      }),
    ])
    const out = outputSamples(writeM4a(file, readIsoAudioTrack(file)))
    expect(out.bytes).toEqual(concatBytes([1, 2, 3, 4, 5].map((v) => sample(4, v))))
    expect(out.track.samples.length).toBe(5)
  })

  test('co64 chunk offsets are read like stco ones', () => {
    const file = moovLast(AUDIO_BYTES, (at) => [
      trak({
        id: 1,
        handler: 'soun',
        entry: soundEntry('mp4a', esds(0x40)),
        sizes: AUDIO.map((s) => s.length),
        stsc: [[1, 4]],
        chunkOffsets: [at],
        co64: true,
      }),
    ])
    expect(outputSamples(writeM4a(file, readIsoAudioTrack(file))).bytes).toEqual(AUDIO_BYTES)
  })

  test('a 64-bit box size and a size of zero (to the end of the file) are both read', () => {
    const head = ftyp()
    const payload = AUDIO_BYTES
    // mdat with size==1 and a 64-bit size: its payload starts 16 bytes in
    const mdat64 = concatBytes([
      n32(1),
      latin1Bytes('mdat'),
      uintBytes(payload.length + 16, 8),
      payload,
    ])
    const dataStart = head.length + 16
    const moovBody = box(
      'moov',
      mvhd(),
      trak({
        id: 1,
        handler: 'soun',
        entry: soundEntry('mp4a', esds(0x40)),
        sizes: AUDIO.map((s) => s.length),
        stsc: [[1, 4]],
        chunkOffsets: [dataStart],
      })
    )
    // the moov is the last box and declares size 0: "to the end"
    const moovToEnd = concatBytes([n32(0), moovBody.subarray(4)])
    const file = concatBytes([head, mdat64, moovToEnd])
    expect(outputSamples(writeM4a(file, readIsoAudioTrack(file))).bytes).toEqual(AUDIO_BYTES)
  })

  test('two sound tracks: the first carrying AAC is copied, whatever comes before it', () => {
    const file = moovLast(concatBytes([sample(8, 7), AUDIO_BYTES]), (at) => [
      trak({
        id: 1,
        handler: 'soun',
        entry: soundEntry('ac-3'),
        sizes: [8],
        stsc: [[1, 1]],
        chunkOffsets: [at],
      }),
      trak({
        id: 2,
        handler: 'soun',
        entry: soundEntry('mp4a', esds(0x40)),
        sizes: AUDIO.map((s) => s.length),
        stsc: [[1, 4]],
        chunkOffsets: [at + 8],
      }),
    ])
    expect(outputSamples(writeM4a(file, readIsoAudioTrack(file))).bytes).toEqual(AUDIO_BYTES)
  })

  test('an mp4a whose esds is not AAC is refused, naming its object type', () => {
    const file = moovLast(AUDIO_BYTES, (at) => [
      trak({
        id: 1,
        handler: 'soun',
        entry: soundEntry('mp4a', esds(0x6b)),
        sizes: [5],
        stsc: [[1, 1]],
        chunkOffsets: [at],
      }),
    ])
    expect(() => readIsoAudioTrack(file)).toThrow(RemuxRefusal)
    expect(() => readIsoAudioTrack(file)).toThrow('mp4a (object type 0x6b)')
  })

  test('a video with no sound track is refused as holding no audio track', () => {
    const file = moovLast(PICTURE, (at) => [
      trak({
        id: 1,
        handler: 'vide',
        entry: videoEntry(),
        sizes: [40],
        stsc: [[1, 1]],
        chunkOffsets: [at],
      }),
    ])
    try {
      readIsoAudioTrack(file)
      throw new Error('expected a refusal')
    } catch (error) {
      expect(error).toBeInstanceOf(RemuxRefusal)
      expect((error as RemuxRefusal).reason).toBe('no-audio-track')
      expect((error as RemuxRefusal).hadVideo).toBe(true)
    }
  })

  test('a truncated file is refused as malformed, never read past its end', () => {
    const file = moovLast(AUDIO_BYTES, (at) => [
      trak({
        id: 1,
        handler: 'soun',
        entry: soundEntry('mp4a', esds(0x40)),
        sizes: AUDIO.map((s) => s.length),
        stsc: [[1, 4]],
        chunkOffsets: [at],
      }),
    ])
    const cut = file.subarray(0, file.length - 20)
    try {
      readIsoAudioTrack(cut)
      throw new Error('expected a refusal')
    } catch (error) {
      expect((error as RemuxRefusal).reason).toBe('malformed')
    }
  })

  test('a sample index pointing past the file is refused when written', () => {
    const file = moovLast(AUDIO_BYTES, (at) => [
      trak({
        id: 1,
        handler: 'soun',
        entry: soundEntry('mp4a', esds(0x40)),
        sizes: [5000],
        stsc: [[1, 1]],
        chunkOffsets: [at],
      }),
    ])
    expect(() => writeM4a(file, readIsoAudioTrack(file))).toThrow('outside the file')
  })
})

// ── fragmented MP4 ──

/** A fragmented file: an empty-sample moov with trex defaults, then one moof + mdat. */
const fragmented = (options: {
  readonly tfhdFlags: number
  readonly tfhdFields: readonly Uint8Array[]
  readonly trunFlags: number
  readonly trunSamples: readonly Uint8Array[]
  readonly trex: { readonly duration: number; readonly size: number }
  readonly payload: Uint8Array
}) => {
  const moov = box(
    'moov',
    mvhd(),
    trak({
      id: 1,
      handler: 'soun',
      entry: soundEntry('mp4a', esds(0x40)),
      sizes: [],
      stsc: [],
      chunkOffsets: [],
      duration: 0,
    }),
    box(
      'mvex',
      full('trex', 0, 0, n32(1), n32(1), n32(options.trex.duration), n32(options.trex.size), n32(0))
    )
  )
  const traf = (dataOffset: number) =>
    box(
      'traf',
      full('tfhd', 0, options.tfhdFlags, n32(1), ...options.tfhdFields),
      full('trun', 0, options.trunFlags, n32(AUDIO.length), n32(dataOffset), ...options.trunSamples)
    )
  const probe = box('moof', full('mfhd', 0, 0, n32(1)), traf(0))
  const moof = box('moof', full('mfhd', 0, 0, n32(1)), traf(probe.length + 8))
  return concatBytes([ftyp(), moov, moof, box('mdat', options.payload)])
}

describe('fragmented ISO-BMFF audio remux', () => {
  test('per-sample sizes and durations in the trun: the samples are synthesised into one indexed chunk', () => {
    const file = fragmented({
      tfhdFlags: 0x2_00_00,
      tfhdFields: [],
      trunFlags: 0x3_01,
      trunSamples: AUDIO.flatMap((s) => [n32(1024), n32(s.length)]),
      trex: { duration: 0, size: 0 },
      payload: AUDIO_BYTES,
    })
    const m4a = writeM4a(file, readIsoAudioTrack(file))
    const out = outputSamples(m4a)
    expect(out.bytes).toEqual(AUDIO_BYTES)
    expect(boxesIn(m4a, 0, m4a.length).some((b) => b.type === 'moof')).toBe(false)
    // the mdhd duration is the sum of the sample durations, not the source's zero
    const mdhd = descend(m4a, boxesIn(m4a, 0, m4a.length)[1], ['trak', 'mdia', 'mdhd'])!
    expect(u32(m4a, mdhd.payload + 16)).toBe(AUDIO.length * 1024)
  })

  test('sizes from the tfhd defaults when the trun carries none', () => {
    const payload = concatBytes([1, 2, 3, 4].map((v) => sample(6, v)))
    const file = fragmented({
      // default-base-is-moof + default duration + default size
      tfhdFlags: 0x2_00_18,
      tfhdFields: [n32(1024), n32(6)],
      trunFlags: 0x01,
      trunSamples: [],
      trex: { duration: 0, size: 0 },
      payload,
    })
    expect(outputSamples(writeM4a(file, readIsoAudioTrack(file))).bytes).toEqual(payload)
  })

  test('sizes from the trex when neither the tfhd nor the trun carries them', () => {
    const payload = concatBytes([1, 2, 3, 4].map((v) => sample(3, v)))
    const file = fragmented({
      tfhdFlags: 0x2_00_00,
      tfhdFields: [],
      trunFlags: 0x01,
      trunSamples: [],
      trex: { duration: 1024, size: 3 },
      payload,
    })
    const out = outputSamples(writeM4a(file, readIsoAudioTrack(file)))
    expect(out.bytes).toEqual(payload)
    expect(Array.from(out.track.samples.durations.subarray(0, 4))).toEqual([1024, 1024, 1024, 1024])
  })

  test('the stts of the output run-length encodes equal durations', () => {
    const file = fragmented({
      tfhdFlags: 0x2_00_00,
      tfhdFields: [],
      trunFlags: 0x3_01,
      trunSamples: AUDIO.flatMap((s, i) => [n32(i === 3 ? 512 : 1024), n32(s.length)]),
      trex: { duration: 0, size: 0 },
      payload: AUDIO_BYTES,
    })
    const m4a = writeM4a(file, readIsoAudioTrack(file))
    const stts = descend(m4a, boxesIn(m4a, 0, m4a.length)[1], [
      'trak',
      'mdia',
      'minf',
      'stbl',
      'stts',
    ])!
    expect(u32(m4a, stts.payload + 4)).toBe(2)
    expect([u32(m4a, stts.payload + 8), u32(m4a, stts.payload + 12)]).toEqual([3, 1024])
    expect([u32(m4a, stts.payload + 16), u32(m4a, stts.payload + 20)]).toEqual([1, 512])
  })
})

describe('the M4A header boxes', () => {
  test('ftyp brands the file M4A, and the track header carries id 1, flags 3 and full volume', () => {
    const file = moovLast(AUDIO_BYTES, (at) => [
      trak({
        id: 7,
        handler: 'soun',
        entry: soundEntry('mp4a', esds(0x40)),
        sizes: AUDIO.map((s) => s.length),
        stsc: [[1, 4]],
        chunkOffsets: [at],
      }),
    ])
    const m4a = writeM4a(file, readIsoAudioTrack(file))
    const [ftypBox, moov] = boxesIn(m4a, 0, m4a.length)
    expect(new TextDecoder().decode(m4a.subarray(ftypBox!.payload, ftypBox!.end))).toBe(
      'M4A \0\0\u0002\0M4A mp42isom'
    )
    const tkhd = descend(m4a, moov, ['trak', 'tkhd'])!
    expect(u32(m4a, tkhd.payload) & 0xff_ff_ff).toBe(3)
    expect(u32(m4a, tkhd.payload + 12)).toBe(1)
    expect(childBox(m4a, descend(m4a, moov, ['trak', 'mdia', 'minf']), 'smhd')).toBeDefined()
  })
})
