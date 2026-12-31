/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { readIsoAudioTrack } from './iso-bmff-read'
import { readMatroskaAudioTrack } from './matroska-read'
import { RemuxRefusal } from './media-bytes'
import { detectContainer, remuxAudio } from './remux-audio'

/** The synthesised call recordings the E2E specs use (`specs/fixtures/audio/README.md`). */
const fixture = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(join(import.meta.dir, '../../../../specs/fixtures/audio', name)))

/** The AAC track of every ISO-BMFF fixture: 41 frames, 10 426 bytes (measured with ffprobe). */
const AAC_FRAMES = 41
const AAC_BYTES = 10_426

const refusalOf = (bytes: Uint8Array): RemuxRefusal => {
  try {
    remuxAudio(bytes)
  } catch (error) {
    if (error instanceof RemuxRefusal) return error
    throw error
  }
  throw new Error('expected a refusal')
}

describe('container detection from the bytes alone', () => {
  test.each([
    ['reunion-lundi.mp4', 'iso-bmff'],
    ['reunion-lundi.mov', 'iso-bmff'],
    ['reunion-lundi-fragmente.mp4', 'iso-bmff'],
    ['reunion-lundi.webm', 'matroska'],
    ['reunion-lundi.mkv', 'matroska'],
    ['reunion-lundi-aac.mkv', 'matroska'],
    ['reunion-lundi.wav', undefined],
  ])('%s is %s', (name, container) => {
    expect(detectContainer(fixture(name))).toBe(container as 'iso-bmff' | 'matroska' | undefined)
  })

  test('a file shorter than a header is no container', () => {
    expect(detectContainer(new Uint8Array([0x1a, 0x45]))).toBeUndefined()
  })
})

describe('the remux over real recordings', () => {
  test.each([
    ['reunion-lundi.mp4'],
    ['reunion-lundi.mov'],
    ['reunion-lundi-fragmente.mp4'],
    ['reunion-lundi-aac.mkv'],
  ])('%s gives an audio/mp4 .m4a carrying every AAC frame and no picture', (name) => {
    const audio = remuxAudio(fixture(name))
    expect([audio.mimeType, audio.extension, audio.hadVideo]).toEqual(['audio/mp4', 'm4a', true])
    const track = readIsoAudioTrack(audio.bytes)
    expect(track.hadVideo).toBe(false)
    expect(track.samples.length).toBe(AAC_FRAMES)
    expect(track.samples.sizes.subarray(0, track.samples.length).reduce((a, b) => a + b, 0)).toBe(
      AAC_BYTES
    )
  })

  test.each([
    ['reunion-lundi.webm', 'A_OPUS', 126],
    ['reunion-lundi.mkv', 'A_VORBIS', 80],
  ])('%s gives an audio/webm .webm holding every %s block', (name, _codec, blocks) => {
    const audio = remuxAudio(fixture(name))
    expect([audio.mimeType, audio.extension, audio.hadVideo]).toEqual(['audio/webm', 'webm', true])
    const track = readMatroskaAudioTrack(audio.bytes)
    expect(track.hadVideo).toBe(false)
    expect(track.clusters.flatMap((c) => c.blocks)).toHaveLength(blocks)
  })

  test('a round trip is stable: remuxing the output again copies the same samples', () => {
    const once = remuxAudio(fixture('reunion-lundi.mov'))
    const twice = remuxAudio(once.bytes)
    expect(twice.bytes).toEqual(once.bytes)
    const webmOnce = remuxAudio(fixture('reunion-lundi.webm'))
    expect(remuxAudio(webmOnce.bytes).bytes).toEqual(webmOnce.bytes)
  })

  test('AAC from Matroska carries the CodecPrivate as its esds decoder configuration', () => {
    const audio = remuxAudio(fixture('reunion-lundi-aac.mkv'))
    const config = [0x14, 0x08, 0x56, 0xe5, 0x00]
    const bytes = Array.from(audio.bytes)
    const at = bytes.findIndex((_, i) => config.every((byte, j) => bytes[i + j] === byte))
    expect(at).toBeGreaterThan(0)
    expect(readIsoAudioTrack(audio.bytes).media.timescale).toBe(16_000)
  })

  test('a video with no audio track is refused, saying it saw a picture', () => {
    const refusal = refusalOf(fixture('ecran-sans-son.mp4'))
    expect([refusal.reason, refusal.hadVideo]).toEqual(['no-audio-track', true])
  })

  test('PCM in Matroska is refused, naming the codec', () => {
    const refusal = refusalOf(fixture('reunion-lundi-pcm.mkv'))
    expect([refusal.reason, refusal.codec]).toEqual(['unsupported-codec', 'A_PCM/INT/LIT'])
  })

  test('a WAV file is not a video container', () => {
    expect(refusalOf(fixture('reunion-lundi.wav')).reason).toBe('not-a-container')
  })

  test.each([['reunion-lundi.mp4'], ['reunion-lundi.webm']])(
    'a truncated %s is refused as malformed',
    (name) => {
      const bytes = fixture(name)
      expect(refusalOf(bytes.subarray(0, Math.floor(bytes.length / 2))).reason).toBe('malformed')
    }
  )
})
