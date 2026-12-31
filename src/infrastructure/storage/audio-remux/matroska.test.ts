/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  childElement,
  EBML_ID,
  elementIdBytes,
  elementsIn,
  floatValue,
  readVint,
  sizeBytes,
  stringValue,
  uintValue,
  writeElement,
  writeString,
  writeUint,
} from './ebml'
import { readIsoAudioTrack } from './iso-bmff-read'
import { writeMatroskaAacM4a } from './iso-bmff-write'
import { readMatroskaAudioTrack } from './matroska-read'
import { writeWebmAudio } from './matroska-write'
import { concatBytes, RemuxRefusal } from './media-bytes'

// ── builders ──

const el = (id: number, ...parts: Uint8Array[]) => writeElement(id, parts)
const CODEC_PRIVATE = 0x63_a2

/** An element of unknown size: its id, the 8-byte all-ones size, its payload. */
const unknownSize = (id: number, ...parts: Uint8Array[]) =>
  concatBytes([
    elementIdBytes(id),
    new Uint8Array([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]),
    ...parts,
  ])

const float32 = (id: number, value: number) => {
  const out = new Uint8Array(4)
  new DataView(out.buffer).setFloat32(0, value)
  return el(id, out)
}
const float64 = (id: number, value: number) => {
  const out = new Uint8Array(8)
  new DataView(out.buffer).setFloat64(0, value)
  return el(id, out)
}

const header = (docType: string) =>
  el(EBML_ID.header, writeUint(EBML_ID.ebmlVersion, 1), writeString(EBML_ID.docType, docType))

const trackEntry = (number: number, type: number, codec: string, codecPrivate?: Uint8Array) =>
  el(
    EBML_ID.trackEntry,
    writeUint(EBML_ID.trackNumber, number),
    writeUint(EBML_ID.trackType, type),
    writeString(EBML_ID.codecId, codec),
    ...(codecPrivate === undefined ? [] : [el(CODEC_PRIVATE, codecPrivate)])
  )

/** A SimpleBlock of `track` at `relative` ticks into its cluster, one frame of `frame`. */
const simpleBlock = (track: number, relative: number, frame: Uint8Array) =>
  el(
    EBML_ID.simpleBlock,
    new Uint8Array([0x80 | track, (relative >> 8) & 0xff, relative & 0xff, 0x80]),
    frame
  )

/** A BlockGroup around a Block of `track`, with a BlockDuration. */
const blockGroup = (track: number, relative: number, frame: Uint8Array, duration: number) =>
  el(
    EBML_ID.blockGroup,
    el(
      EBML_ID.block,
      new Uint8Array([0x80 | track, (relative >> 8) & 0xff, relative & 0xff, 0x00]),
      frame
    ),
    writeUint(EBML_ID.blockDuration, duration)
  )

const frame = (size: number, fill: number) => new Uint8Array(size).fill(fill)
const VOID = el(EBML_ID.void, new Uint8Array(6))
const CRC = el(EBML_ID.crc32, new Uint8Array(4))
const PRIVATE = new Uint8Array([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64, 1, 1, 0x38, 1])

/** A two-track Matroska file (video 1, audio 2), clusters written as given. */
const matroska = (options: {
  readonly docType?: string
  readonly info: readonly Uint8Array[]
  readonly audioCodec?: string
  readonly clusters: readonly Uint8Array[]
  readonly unknownSegment?: boolean
}) => {
  const body = [
    VOID,
    el(EBML_ID.info, CRC, ...options.info),
    el(
      EBML_ID.tracks,
      trackEntry(1, 1, 'V_VP8'),
      trackEntry(2, 2, options.audioCodec ?? 'A_OPUS', PRIVATE)
    ),
    ...options.clusters,
  ]
  const segment = options.unknownSegment
    ? unknownSize(EBML_ID.segment, ...body)
    : el(EBML_ID.segment, ...body)
  return concatBytes([header(options.docType ?? 'matroska'), segment])
}

const cluster = (timecode: number, ...blocks: Uint8Array[]) =>
  el(EBML_ID.cluster, writeUint(EBML_ID.timecode, timecode), ...blocks)

/** Read a written WebM back: its DocType, its tracks, its audio blocks per cluster, its Duration. */
const readBack = (webm: Uint8Array) => {
  const top = elementsIn(webm, 0, webm.length)
  const docType = childElement(webm, top[0], EBML_ID.docType)!
  const track = readMatroskaAudioTrack(webm)
  const segment = top[1]!
  const info = elementsIn(webm, segment.payload, segment.end).find((e) => e.id === EBML_ID.info)
  const duration = childElement(webm, info, EBML_ID.duration)!
  return {
    docType: stringValue(webm, docType),
    track,
    durationBytes: duration.end - duration.payload,
    duration: floatValue(webm, duration),
    blocks: track.clusters.flatMap((c) => c.blocks),
  }
}

describe('Matroska audio remux', () => {
  test('known sizes: every audio SimpleBlock is copied byte for byte, the video blocks dropped', () => {
    const audio = [simpleBlock(2, 0, frame(9, 1)), simpleBlock(2, 20, frame(7, 2))]
    const file = matroska({
      info: [writeUint(EBML_ID.timecodeScale, 1_000_000), float64(EBML_ID.duration, 2500)],
      clusters: [cluster(0, simpleBlock(1, 0, frame(30, 9)), audio[0]!, audio[1]!)],
    })
    const out = readBack(writeWebmAudio(readMatroskaAudioTrack(file)))
    expect(out.docType).toBe('webm')
    expect(out.track.hadVideo).toBe(false)
    expect(out.blocks).toEqual(audio)
    expect(out.duration).toBe(2500)
  })

  test('an unknown-size Segment and Clusters are read to where the next top-level element starts', () => {
    const file = matroska({
      unknownSegment: true,
      info: [float32(EBML_ID.duration, 40)],
      clusters: [
        unknownSize(
          EBML_ID.cluster,
          writeUint(EBML_ID.timecode, 0),
          simpleBlock(2, 0, frame(4, 1))
        ),
        unknownSize(
          EBML_ID.cluster,
          writeUint(EBML_ID.timecode, 20),
          simpleBlock(2, 0, frame(4, 2))
        ),
      ],
    })
    const out = readBack(writeWebmAudio(readMatroskaAudioTrack(file)))
    expect(out.track.clusters.map((c) => c.timecode)).toEqual([0, 20])
    expect(out.blocks).toHaveLength(2)
  })

  test('a BlockGroup of the audio track is copied whole, its BlockDuration kept', () => {
    const group = blockGroup(2, 0, frame(5, 3), 20)
    const file = matroska({
      info: [float64(EBML_ID.duration, 20)],
      clusters: [cluster(0, group, blockGroup(1, 0, frame(5, 9), 20))],
    })
    expect(readBack(writeWebmAudio(readMatroskaAudioTrack(file))).blocks).toEqual([group])
  })

  test('a 4-byte Duration is read, and always written back as an 8-byte float', () => {
    const file = matroska({
      info: [float32(EBML_ID.duration, 1250)],
      clusters: [cluster(0, simpleBlock(2, 0, frame(3, 1)))],
    })
    const out = readBack(writeWebmAudio(readMatroskaAudioTrack(file)))
    expect(out.duration).toBe(1250)
    expect(out.durationBytes).toBe(8)
  })

  test('a missing Duration is computed from the last audio block and its duration', () => {
    const file = matroska({
      info: [],
      clusters: [
        cluster(0, simpleBlock(2, 0, frame(3, 1))),
        cluster(1000, blockGroup(2, 480, frame(3, 2), 20)),
      ],
    })
    expect(readBack(writeWebmAudio(readMatroskaAudioTrack(file))).duration).toBe(1500)
  })

  test('a non-default TimecodeScale is carried over', () => {
    const file = matroska({
      info: [writeUint(EBML_ID.timecodeScale, 100_000), float64(EBML_ID.duration, 25_000)],
      clusters: [cluster(0, simpleBlock(2, 0, frame(3, 1)))],
    })
    const out = readBack(writeWebmAudio(readMatroskaAudioTrack(file)))
    expect(out.track.timecodeScale).toBe(100_000)
    expect((out.duration * out.track.timecodeScale) / 1e9).toBe(2.5)
  })

  test('the audio TrackEntry, CodecPrivate included, is copied exactly', () => {
    const file = matroska({
      info: [float64(EBML_ID.duration, 20)],
      clusters: [cluster(0, simpleBlock(2, 0, frame(3, 1)))],
    })
    const webm = writeWebmAudio(readMatroskaAudioTrack(file))
    expect(readMatroskaAudioTrack(webm).trackEntry).toEqual(trackEntry(2, 2, 'A_OPUS', PRIVATE))
  })

  test('Void and CRC-32 elements are skipped wherever they sit', () => {
    const file = matroska({
      info: [float64(EBML_ID.duration, 20)],
      clusters: [cluster(0, VOID, simpleBlock(2, 0, frame(3, 1)), CRC)],
    })
    expect(readBack(writeWebmAudio(readMatroskaAudioTrack(file))).blocks).toHaveLength(1)
  })

  test('Vorbis is copied too, and the output Cues point at every Cluster', () => {
    const file = matroska({
      audioCodec: 'A_VORBIS',
      info: [float64(EBML_ID.duration, 40)],
      clusters: [
        cluster(0, simpleBlock(2, 0, frame(3, 1))),
        cluster(20, simpleBlock(2, 0, frame(3, 2))),
      ],
    })
    const webm = writeWebmAudio(readMatroskaAudioTrack(file))
    const segment = elementsIn(webm, 0, webm.length)[1]!
    const children = elementsIn(webm, segment.payload, segment.end)
    const clusters = children.filter((e) => e.id === EBML_ID.cluster)
    const cues = children.find((e) => e.id === EBML_ID.cues)!
    const positions = elementsIn(webm, cues.payload, cues.end).map((point) => {
      const positionsEl = childElement(webm, point, EBML_ID.cueTrackPositions)
      return uintValue(webm, childElement(webm, positionsEl, EBML_ID.cueClusterPosition)!)
    })
    expect(positions).toEqual(clusters.map((c) => c.start - segment.payload))
  })

  test.each([['A_PCM/INT/LIT'], ['A_FLAC']])(
    'an audio track of %s is refused, naming the codec',
    (codec) => {
      const file = matroska({
        audioCodec: codec,
        info: [],
        clusters: [cluster(0, simpleBlock(2, 0, frame(3, 1)))],
      })
      try {
        readMatroskaAudioTrack(file)
        throw new Error('expected a refusal')
      } catch (error) {
        expect(error).toBeInstanceOf(RemuxRefusal)
        expect((error as RemuxRefusal).reason).toBe('unsupported-codec')
        expect((error as RemuxRefusal).codec).toBe(codec)
        expect((error as RemuxRefusal).hadVideo).toBe(true)
      }
    }
  )

  test('a file with no audio track is refused as holding none', () => {
    const file = concatBytes([
      header('webm'),
      el(
        EBML_ID.segment,
        el(EBML_ID.tracks, trackEntry(1, 1, 'V_VP8')),
        cluster(0, simpleBlock(1, 0, frame(3, 1)))
      ),
    ])
    expect(() => readMatroskaAudioTrack(file)).toThrow('holds no audio track')
  })
})

describe('EBML integers', () => {
  test('a size never encodes as the all-ones UNKNOWN marker', () => {
    // 127 in one byte would be 0xFF, which means "unknown": it takes two
    const encoded = sizeBytes(127)
    expect(encoded.length).toBe(2)
    expect(readVint(encoded, 0, false)).toEqual({ value: 127, length: 2, unknown: false })
  })

  test('an id keeps its length marker', () => {
    expect(readVint(elementIdBytes(EBML_ID.segment), 0, true).value).toBe(EBML_ID.segment)
  })
})

describe('AAC in Matroska', () => {
  const ASC = new Uint8Array([0x14, 0x08, 0x56, 0xe5, 0x00])
  const aacFile = (blocks: readonly Uint8Array[]) =>
    concatBytes([
      header('matroska'),
      el(
        EBML_ID.segment,
        el(EBML_ID.info, writeUint(EBML_ID.timecodeScale, 1_000_000)),
        el(
          EBML_ID.tracks,
          trackEntry(1, 1, 'V_MPEG4/ISO/AVC'),
          el(
            EBML_ID.trackEntry,
            writeUint(EBML_ID.trackNumber, 2),
            writeUint(EBML_ID.trackType, 2),
            writeString(EBML_ID.codecId, 'A_AAC'),
            el(CODEC_PRIVATE, ASC),
            el(
              EBML_ID.audio,
              float64(EBML_ID.samplingFrequency, 16_000),
              writeUint(EBML_ID.channels, 1)
            )
          )
        ),
        cluster(0, ...blocks)
      ),
    ])

  test('the track is read with its CodecPrivate, rate, channels and every frame where it lies', () => {
    const file = aacFile([
      simpleBlock(2, 0, frame(5, 7)),
      simpleBlock(1, 10, frame(9, 1)),
      simpleBlock(2, 64, frame(6, 8)),
    ])
    const track = readMatroskaAudioTrack(file)
    expect([track.codec, track.sampleRate, track.channels]).toEqual(['A_AAC', 16_000, 1])
    expect(Array.from(track.codecPrivate ?? [])).toEqual(Array.from(ASC))
    expect(track.frames.map((f) => [f.size, f.tick])).toEqual([
      [5, 0],
      [6, 64],
    ])
    expect(Array.from(file.subarray(track.frames[1]!.offset, track.frames[1]!.offset + 6))).toEqual(
      Array(6).fill(8)
    )
  })

  test('the M4A holds every frame byte for byte, timed from the block timestamps', () => {
    const file = aacFile([simpleBlock(2, 0, frame(5, 7)), simpleBlock(2, 64, frame(6, 8))])
    const m4a = writeMatroskaAacM4a(file, readMatroskaAudioTrack(file))
    const track = readIsoAudioTrack(m4a)
    expect(track.media.timescale).toBe(16_000)
    expect(Array.from(track.samples.sizes.subarray(0, track.samples.length))).toEqual([5, 6])
    // 64 ms at 16 kHz is 1024 samples; the last frame takes the usual 1024
    expect(Array.from(track.samples.durations.subarray(0, track.samples.length))).toEqual([
      1024, 1024,
    ])
  })

  test('laced AAC blocks are refused rather than copied as one frame', () => {
    const laced = el(EBML_ID.simpleBlock, new Uint8Array([0x82, 0, 0, 0x82]), frame(8, 1))
    const file = aacFile([laced])
    expect(() => writeMatroskaAacM4a(file, readMatroskaAudioTrack(file))).toThrow(RemuxRefusal)
  })

  const withHeader = (audio: readonly Uint8Array[], codecPrivate: Uint8Array = ASC) =>
    concatBytes([
      header('matroska'),
      el(
        EBML_ID.segment,
        el(
          EBML_ID.tracks,
          el(
            EBML_ID.trackEntry,
            writeUint(EBML_ID.trackNumber, 2),
            writeUint(EBML_ID.trackType, 2),
            writeString(EBML_ID.codecId, 'A_AAC'),
            el(CODEC_PRIVATE, codecPrivate),
            el(EBML_ID.audio, ...audio)
          )
        ),
        cluster(0, simpleBlock(2, 0, frame(5, 7)))
      ),
    ])
  const malformedReason = (file: Uint8Array): string | undefined => {
    try {
      readMatroskaAudioTrack(file)
      return undefined
    } catch (error) {
      return error instanceof RemuxRefusal ? error.reason : String(error)
    }
  }

  test.each([
    ['a fractional rate', [float64(EBML_ID.samplingFrequency, 22_050.5)]],
    ['a zero rate', [float64(EBML_ID.samplingFrequency, 0)]],
    ['a rate past 2^32 - 1', [float64(EBML_ID.samplingFrequency, 2 ** 32)]],
    ['a non-finite rate', [float64(EBML_ID.samplingFrequency, Number.POSITIVE_INFINITY)]],
    ['zero channels', [writeUint(EBML_ID.channels, 0)]],
    ['256 channels', [writeUint(EBML_ID.channels, 256)]],
  ])('%s is refused as a malformed file', (_label, audio) => {
    expect(malformedReason(withHeader(audio))).toBe('malformed')
  })

  test('a CodecPrivate longer than 1 KiB is refused as a malformed file', () => {
    const file = withHeader([float64(EBML_ID.samplingFrequency, 16_000)], new Uint8Array(1025))
    expect(malformedReason(file)).toBe('malformed')
  })

  test('a sane header at the limits is read', () => {
    const file = withHeader(
      [float64(EBML_ID.samplingFrequency, 96_000), writeUint(EBML_ID.channels, 255)],
      new Uint8Array(1024)
    )
    expect(malformedReason(file)).toBeUndefined()
  })
})
