/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Audio fixtures for speech-to-text specs.
 *
 * `specs/fixtures/audio/reunion-lundi.wav` is a real, playable WAV — 2.5 s of 16 kHz
 * mono 16-bit PCM — holding a 440 Hz tone with 10 ms fades, NOT speech. The E2E speech
 * endpoint is the mock in `specs/containers/ai-server/server.ts`, which answers with a
 * SEEDED transcript and reads only the WAV header (for the duration it reports), so the
 * content never matters to an assertion. A tone keeps the fixture deterministic and
 * free of any voice licence.
 *
 * The file is committed rather than generated per test because the Chromium
 * fake-microphone flag (`--use-file-for-fake-audio-capture=<wav>`) needs a path on
 * disk.
 *
 * Regenerate it (byte-for-byte, the samples are integer-rounded):
 *
 *   bun run specs/fixtures/audio.ts
 */

const AUDIO_DIR = join(process.cwd(), 'specs', 'fixtures', 'audio')

/** Name of the committed French-meeting stand-in recording. */
export const MEETING_RECORDING = 'reunion-lundi.wav'

/** Duration, in seconds, encoded in {@link MEETING_RECORDING}'s header. */
export const MEETING_RECORDING_SECONDS = 2.5

/** Read a committed audio fixture as a Buffer, ready for a `multipart` upload. */
export function readAudioFixture(name: string): Buffer {
  return readFileSync(join(AUDIO_DIR, name))
}

/**
 * Build the tone WAV: 16 kHz mono 16-bit PCM, 440 Hz at 20 % full scale, with
 * 10 ms linear fades so the tone starts and stops without a click.
 */
function buildToneWav(seconds: number): Buffer {
  const sampleRate = 16_000
  const sampleCount = Math.round(sampleRate * seconds)
  const dataSize = sampleCount * 2
  const buffer = Buffer.alloc(44 + dataSize)
  buffer.write('RIFF', 0, 'ascii')
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVE', 8, 'ascii')
  buffer.write('fmt ', 12, 'ascii')
  buffer.writeUInt32LE(16, 16) // fmt chunk size
  buffer.writeUInt16LE(1, 20) // PCM
  buffer.writeUInt16LE(1, 22) // mono
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * 2, 28) // byte rate
  buffer.writeUInt16LE(2, 32) // block align
  buffer.writeUInt16LE(16, 34) // bits per sample
  buffer.write('data', 36, 'ascii')
  buffer.writeUInt32LE(dataSize, 40)
  const fadeSamples = sampleRate / 100
  for (let i = 0; i < sampleCount; i++) {
    const fade = Math.min(1, i / fadeSamples, (sampleCount - 1 - i) / fadeSamples)
    const value = Math.round(0.2 * 32_767 * fade * Math.sin((2 * Math.PI * 440 * i) / sampleRate))
    buffer.writeInt16LE(value, 44 + i * 2)
  }
  return buffer
}

// Regeneration entry point. `import.meta.main` is Bun's "run directly" flag and
// is falsy when Playwright imports this module, so specs never write the file.
// No top-level await: the module must stay importable by Playwright's loader.
if (import.meta.main) {
  writeFileSync(join(AUDIO_DIR, MEETING_RECORDING), buildToneWav(MEETING_RECORDING_SECONDS))
  console.log(`wrote ${join(AUDIO_DIR, MEETING_RECORDING)}`)
}
