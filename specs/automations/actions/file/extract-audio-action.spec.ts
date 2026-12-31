/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, findAutomationRunsByName } from '@/specs/fixtures'
import { readAudioFixture } from '@/specs/fixtures/audio'
import {
  findRunSteps,
  getLatestRunByName,
  respondWithStepOutput,
} from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import {
  BUNDLE_BYTES,
  BUNDLE_KEY,
  CONTRACT_KEY,
  CONTRACT_TEXT,
  type DeskFixtures,
  MISSING_KEY,
  seedStaffFiles,
  seenOf,
  staffFileDeskApp,
  startFileDesk,
} from './staff-file-desk'
import type { AppEncoded } from '@/domain/models/app'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for File Extract Audio Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-FILE-EXTRACTAUDIO
 * Source: docs/user-stories/as-developer/automations/actions/file.md
 *
 * Scenario: a small consultancy records its client calls as video. Each call
 * is uploaded as it came out of the recorder — an MP4 from a video-call app, a
 * `.mov` from a Mac, a WebM from a browser, an `.mkv` from a screen recorder —
 * and `file/extractAudio` copies the sound out of it, so the audio can be
 * transcribed or attached on its own.
 *
 * The fixtures are in `specs/fixtures/audio/` (README there): 2.5 s of the
 * same 440 Hz tone as `reunion-lundi.wav`, under a 160×120 test pattern. The
 * extraction is a REMUX, so every assertion on the output reads the STORED
 * BYTES back and parses the container: the audio samples must arrive exactly
 * as the source carried them, in a file holding no video track. A step that
 * copied the video through, renamed it, or wrote an empty container fails.
 */

// ── what the fixtures hold, measured with ffprobe on the committed files ──

/** The recorded length of every fixture, and how far an output may stray from it. */
const CALL_SECONDS = 2.5
const DURATION_TOLERANCE_SECONDS = 0.15

/** The AAC track of the MP4, `.mov` and fragmented MP4 fixtures: 41 frames, 10 426 bytes. */
const AAC_FRAMES = 41
const AAC_BYTES = 10_426

/** Opus frames in the WebM fixture's audio track, one per SimpleBlock. */
const OPUS_BLOCKS = 126

/** Vorbis frames in the `.mkv` fixture's audio track, one per SimpleBlock. */
const VORBIS_BLOCKS = 80

/** The read limit every `file` source shares (100 MiB). */
const FILE_READ_LIMIT_BYTES = 104_857_600

// ── ISO-BMFF (MP4 / M4A / MOV): just enough of the box tree to say what a file holds ──

interface Box {
  readonly type: string
  readonly start: number
  readonly end: number
}

/** The boxes laid end to end in `bytes[from, to)`; a size that overruns is a malformed file. */
const boxesIn = (bytes: Buffer, from: number, to: number): readonly Box[] => {
  const boxes: Box[] = []
  let at = from
  while (at + 8 <= to) {
    const small = bytes.readUInt32BE(at)
    const type = bytes.toString('latin1', at + 4, at + 8)
    const header = small === 1 ? 16 : 8
    const size = small === 1 ? Number(bytes.readBigUInt64BE(at + 8)) : small === 0 ? to - at : small
    if (size < header || at + size > to) throw new Error(`malformed ${type} box at ${String(at)}`)
    boxes.push({ type, start: at + header, end: at + size })
    at += size
  }
  return boxes
}

const childBox = (bytes: Buffer, parent: Box | undefined, type: string): Box | undefined =>
  parent && boxesIn(bytes, parent.start, parent.end).find((box) => box.type === type)

/** An `mdhd` duration in seconds: version 0 has 32-bit fields, version 1 64-bit ones. */
const mediaSeconds = (bytes: Buffer, mdhd: Box): number => {
  const v1 = bytes.readUInt8(mdhd.start) === 1
  const timescale = bytes.readUInt32BE(mdhd.start + (v1 ? 20 : 12))
  const duration = v1
    ? Number(bytes.readBigUInt64BE(mdhd.start + 24))
    : bytes.readUInt32BE(mdhd.start + 16)
  return timescale === 0 ? 0 : duration / timescale
}

interface IsoBmffTrack {
  readonly handler: string
  readonly sampleEntry: string
  readonly durationSeconds: number
  readonly sampleCount: number
  readonly sampleBytes: number
}

const readIsoBmffTrack = (bytes: Buffer, trak: Box): IsoBmffTrack => {
  const mdia = childBox(bytes, trak, 'mdia')
  const hdlr = childBox(bytes, mdia, 'hdlr')
  const mdhd = childBox(bytes, mdia, 'mdhd')
  const stbl = childBox(bytes, childBox(bytes, mdia, 'minf'), 'stbl')
  const stsd = childBox(bytes, stbl, 'stsd')
  const stsz = childBox(bytes, stbl, 'stsz')
  if (!hdlr || !mdhd || !stsd || !stsz) throw new Error('a trak without hdlr, mdhd, stsd or stsz')
  const uniformSize = bytes.readUInt32BE(stsz.start + 4)
  const sampleCount = bytes.readUInt32BE(stsz.start + 8)
  const sampleBytes =
    uniformSize !== 0
      ? uniformSize * sampleCount
      : Array.from({ length: sampleCount }, (_, i) =>
          bytes.readUInt32BE(stsz.start + 12 + i * 4)
        ).reduce((sum, size) => sum + size, 0)
  return {
    handler: bytes.toString('latin1', hdlr.start + 8, hdlr.start + 12),
    sampleEntry: bytes.toString('latin1', stsd.start + 12, stsd.start + 16),
    durationSeconds: mediaSeconds(bytes, mdhd),
    sampleCount,
    sampleBytes,
  }
}

interface IsoBmffFile {
  readonly firstBox: string
  readonly tracks: readonly IsoBmffTrack[]
  readonly mdatPayloadBytes: number
  readonly fragmented: boolean
}

/** Parse an MP4 / M4A / MOV file's box tree far enough to say what it holds. */
const readIsoBmff = (bytes: Buffer): IsoBmffFile => {
  const top = boxesIn(bytes, 0, bytes.length)
  const moov = top.find((box) => box.type === 'moov')
  if (!moov) throw new Error('no moov box')
  return {
    firstBox: top[0]?.type ?? '',
    tracks: boxesIn(bytes, moov.start, moov.end)
      .filter((box) => box.type === 'trak')
      .map((trak) => readIsoBmffTrack(bytes, trak)),
    mdatPayloadBytes: top
      .filter((box) => box.type === 'mdat')
      .reduce((sum, box) => sum + (box.end - box.start), 0),
    fragmented: top.some((box) => box.type === 'moof'),
  }
}

/**
 * The AudioSpecificConfig of every AAC fixture (AAC-LC, 16 kHz, mono, with
 * ffmpeg's explicit no-SBR extension): the `esds` payload of the MP4s and the
 * CodecPrivate of the AAC `.mkv`, as ffprobe reports their extradata.
 */
const AAC_AUDIO_SPECIFIC_CONFIG = [0x14, 0x08, 0x56, 0xe5, 0x00] as const

/**
 * What the `mp4a` sample entry of a one-track M4A tells a player about its AAC
 * stream: the channel count and rate in the entry itself, and the
 * AudioSpecificConfig carried as the DecoderSpecificInfo (tag 0x05) of its
 * `esds`. A remux that copied every frame but wrote a wrong or empty config
 * would produce a file no decoder can open, so the frames alone prove nothing.
 */
interface AacSampleEntry {
  readonly channels: number
  readonly sampleRate: number
  readonly audioSpecificConfig: readonly number[]
}

/** A descriptor size: up to four bytes, seven bits each, the high bit set on all but the last. */
const descriptorSize = (bytes: Buffer, at: number): { size: number; length: number } => {
  const lengths = [1, 2, 3, 4]
  const length = lengths.find((n) => (bytes.readUInt8(at + n - 1) & 0x80) === 0) ?? lengths.length
  const size = Array.from(bytes.subarray(at, at + length)).reduce(
    (acc, byte) => acc * 128 + (byte & 0x7f),
    0
  )
  return { size, length }
}

/** The skip past an ES_Descriptor's optional fields, read from its flags byte. */
const esOptionalBytes = (bytes: Buffer, flagsAt: number): number => {
  const flags = bytes.readUInt8(flagsAt)
  const dependsOn = flags & 0x80 ? 2 : 0
  const url = flags & 0x40 ? 1 + bytes.readUInt8(flagsAt + 1 + dependsOn) : 0
  const ocr = flags & 0x20 ? 2 : 0
  return dependsOn + url + ocr
}

/** Read the first track's `mp4a` sample entry and the AAC config its `esds` carries. */
const readAacSampleEntry = (bytes: Buffer): AacSampleEntry => {
  const moov = boxesIn(bytes, 0, bytes.length).find((box) => box.type === 'moov')
  const mdia = childBox(bytes, childBox(bytes, moov, 'trak'), 'mdia')
  const stsd = childBox(bytes, childBox(bytes, childBox(bytes, mdia, 'minf'), 'stbl'), 'stsd')
  if (!stsd) throw new Error('no stsd box')
  // stsd: version/flags (4) and entry count (4), then the first sample entry
  const [entry] = boxesIn(bytes, stsd.start + 8, stsd.end)
  if (!entry) throw new Error('an stsd with no sample entry')
  // AudioSampleEntry: 6 reserved + data reference (2), 8 reserved, channel
  // count (2), sample size (2), pre_defined (2), reserved (2), rate (16.16)
  const esds = boxesIn(bytes, entry.start + 28, entry.end).find((box) => box.type === 'esds')
  if (!esds) throw new Error('an mp4a sample entry without esds')
  // esds: version/flags (4), then ES_Descriptor 0x03 → DecoderConfigDescriptor 0x04 → 0x05
  const es = esds.start + 4
  if (bytes.readUInt8(es) !== 0x03) throw new Error('esds without an ES_Descriptor')
  const esBody = es + 1 + descriptorSize(bytes, es + 1).length
  // ES_ID (2), then the flags byte
  const decoderConfig = esBody + 3 + esOptionalBytes(bytes, esBody + 2)
  if (bytes.readUInt8(decoderConfig) !== 0x04) throw new Error('esds without a decoder config')
  // objectTypeIndication (1), streamType (1), bufferSizeDB (3), maxBitrate (4), avgBitrate (4)
  const specific = decoderConfig + 1 + descriptorSize(bytes, decoderConfig + 1).length + 13
  if (bytes.readUInt8(specific) !== 0x05) throw new Error('esds without a DecoderSpecificInfo')
  const info = descriptorSize(bytes, specific + 1)
  const start = specific + 1 + info.length
  return {
    channels: bytes.readUInt16BE(entry.start + 16),
    sampleRate: bytes.readUInt32BE(entry.start + 24) >>> 16,
    audioSpecificConfig: Array.from(bytes.subarray(start, start + info.size)),
  }
}

// ── EBML (WebM / Matroska): just enough of the element tree to say what a file holds ──

const EBML = {
  header: 0x1a_45_df_a3,
  docType: 0x42_82,
  segment: 0x18_53_80_67,
  info: 0x15_49_a9_66,
  timecodeScale: 0x2a_d7_b1,
  duration: 0x44_89,
  tracks: 0x16_54_ae_6b,
  trackEntry: 0xae,
  trackNumber: 0xd7,
  trackType: 0x83,
  codecId: 0x86,
  cluster: 0x1f_43_b6_75,
  simpleBlock: 0xa3,
  blockGroup: 0xa0,
  block: 0xa1,
} as const

/** A variable-length integer at `at`: an id keeps its length marker, a size drops it. */
const readVint = (bytes: Buffer, at: number, keepMarker: boolean) => {
  const first = bytes.readUInt8(at)
  const length = Math.clz32(first) - 23
  if (length < 1 || length > 8) throw new Error(`bad EBML integer at ${String(at)}`)
  const value = Array.from({ length: length - 1 }, (_, i) => bytes.readUInt8(at + 1 + i)).reduce(
    (acc, byte) => acc * 256 + byte,
    keepMarker ? first : first & (0xff >> length)
  )
  return { value, length, unknownSize: !keepMarker && value === 2 ** (7 * length) - 1 }
}

interface Element {
  readonly id: number
  readonly start: number
  readonly end: number
}

/** The elements laid end to end in `bytes[from, to)`. An unknown size is refused: the output must be seekable. */
const elementsIn = (bytes: Buffer, from: number, to: number): readonly Element[] => {
  const elements: Element[] = []
  let at = from
  while (at < to) {
    const id = readVint(bytes, at, true)
    const size = readVint(bytes, at + id.length, false)
    const hex = id.value.toString(16)
    if (size.unknownSize) throw new Error(`element 0x${hex} has an unknown size`)
    const start = at + id.length + size.length
    if (start + size.value > to) throw new Error(`element 0x${hex} overruns its parent`)
    elements.push({ id: id.value, start, end: start + size.value })
    at = start + size.value
  }
  return elements
}

const readUint = (bytes: Buffer, el: Element | undefined): number =>
  el === undefined
    ? Number.NaN
    : Array.from(bytes.subarray(el.start, el.end)).reduce((acc, byte) => acc * 256 + byte, 0)

interface MatroskaFile {
  readonly docType: string
  readonly durationSeconds: number
  readonly tracks: readonly {
    readonly number: number
    readonly type: number
    readonly codecId: string
  }[]
  readonly blocksByTrack: Readonly<Record<string, number>>
}

/** Parse a WebM / Matroska file far enough to say what it holds. */
const readMatroska = (bytes: Buffer): MatroskaFile => {
  const top = elementsIn(bytes, 0, bytes.length)
  const header = top.find((el) => el.id === EBML.header)
  const segment = top.find((el) => el.id === EBML.segment)
  if (!header || !segment) throw new Error('no EBML header or Segment')
  const docType = elementsIn(bytes, header.start, header.end).find((el) => el.id === EBML.docType)
  const inSegment = elementsIn(bytes, segment.start, segment.end)
  const info = inSegment.find((el) => el.id === EBML.info)
  const infoEls = info ? elementsIn(bytes, info.start, info.end) : []
  const scaleEl = infoEls.find((el) => el.id === EBML.timecodeScale)
  const durationEl = infoEls.find((el) => el.id === EBML.duration)
  const ticks =
    durationEl === undefined
      ? 0
      : durationEl.end - durationEl.start === 4
        ? bytes.readFloatBE(durationEl.start)
        : bytes.readDoubleBE(durationEl.start)
  const tracksEl = inSegment.find((el) => el.id === EBML.tracks)
  const tracks = (tracksEl ? elementsIn(bytes, tracksEl.start, tracksEl.end) : [])
    .filter((el) => el.id === EBML.trackEntry)
    .map((entry) => {
      const fields = elementsIn(bytes, entry.start, entry.end)
      const field = (id: number) => fields.find((el) => el.id === id)
      const codec = field(EBML.codecId)
      return {
        number: readUint(bytes, field(EBML.trackNumber)),
        type: readUint(bytes, field(EBML.trackType)),
        codecId: codec ? bytes.toString('latin1', codec.start, codec.end) : '',
      }
    })
  const blocks = inSegment
    .filter((el) => el.id === EBML.cluster)
    .flatMap((cluster) => elementsIn(bytes, cluster.start, cluster.end))
    .flatMap((el) =>
      el.id === EBML.simpleBlock
        ? [el]
        : el.id === EBML.blockGroup
          ? elementsIn(bytes, el.start, el.end).filter((b) => b.id === EBML.block)
          : []
    )
  const blocksByTrack = blocks.reduce<Record<string, number>>((counts, block) => {
    const track = String(readVint(bytes, block.start, false).value)
    return { ...counts, [track]: (counts[track] ?? 0) + 1 }
  }, {})
  return {
    docType: docType ? bytes.toString('latin1', docType.start, docType.end) : '',
    durationSeconds: (ticks * (scaleEl ? readUint(bytes, scaleEl) : 1_000_000)) / 1e9,
    tracks,
    blocksByTrack,
  }
}

// ── the consultancy's app ──

/** The calls table: the recorded video, and the audio a run attaches. */
const REUNIONS_TABLE = {
  id: 1,
  name: 'reunions',
  fields: [
    { id: 1, name: 'titre', type: 'single-line-text' },
    { id: 2, name: 'video', type: 'single-attachment' },
    { id: 3, name: 'audio', type: 'single-attachment' },
  ],
}

/**
 * The consultancy's app. `extraire-audio` extracts the video at the key it is
 * sent into the destination it is sent; `extraire-audio-temporaire` names no
 * destination; `rattacher-audio-visio` uploads a call itself into the
 * built-in bucket the `audio` field stores into, extracts its audio (written
 * in its source's bucket) and attaches the audio to the call's record — all
 * three behind a webhook nobody signs in to.
 */
const studioApp = (name: string): AppEncoded =>
  ({
    name,
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [REUNIONS_TABLE],
    automations: [
      {
        name: 'extraire-audio',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'extraire',
            type: 'file',
            operator: 'extractAudio',
            props: { source: '{{trigger.data.key}}', destination: '{{trigger.data.destination}}' },
          },
          respondWithStepOutput('{{steps.extraire}}'),
        ],
      },
      {
        name: 'extraire-audio-temporaire',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'extraire',
            type: 'file',
            operator: 'extractAudio',
            props: { source: '{{trigger.data.key}}' },
          },
          respondWithStepOutput('{{steps.extraire}}'),
        ],
      },
      {
        name: 'rattacher-audio-visio',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'deposer',
            type: 'file',
            operator: 'upload',
            props: {
              source: '{{trigger.data.video}}',
              path: 'reunions/visio-{{trigger.data.id}}.mp4',
              bucket: 'system',
              contentType: 'video/mp4',
            },
          },
          {
            name: 'extraire',
            type: 'file',
            operator: 'extractAudio',
            props: {
              source: '{{steps.deposer.key}}',
              destination: 'reunions/visio-{{trigger.data.id}}.m4a',
            },
          },
          {
            name: 'rattacher',
            type: 'record',
            operator: 'update',
            props: {
              table: 'reunions',
              data: { audio: '{{steps.extraire.key}}' },
              filter: {
                conditions: [{ field: 'id', operator: 'equals', value: '{{trigger.data.id}}' }],
              },
            },
          },
          respondWithStepOutput('{{steps.extraire}}'),
        ],
      },
    ],
  }) as AppEncoded

/** Upload a video fixture to the built-in bucket, as the signed-in admin, and return its key. */
const uploadCall = async (
  request: APIRequestContext,
  fixture: string,
  mimeType: string
): Promise<string> => {
  const upload = await request.post('/api/buckets/system/files', {
    multipart: { file: { name: fixture, mimeType, buffer: readAudioFixture(fixture) } },
  })
  expect(upload.status()).toBe(201)
  return ((await upload.json()) as { key: string }).key
}

/** What a successful extraction answers: the step's output. */
interface ExtractedAudio {
  readonly key?: string
  readonly mimeType?: string
  readonly extension?: string
  readonly size?: number
}

/** Run one of the webhook automations and return the extraction step's output. */
const extract = async (
  request: APIRequestContext,
  automation: string,
  data: Readonly<Record<string, unknown>>
): Promise<ExtractedAudio> => {
  const response = await request.post(`/api/automations/${automation}/webhook`, { data })
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { output?: ExtractedAudio }
  return body.output ?? {}
}

/** Run `extraire-audio`, wait for its run to fail, and return the `extraire` step's error. */
const extractionError = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  data: Readonly<Record<string, unknown>>
): Promise<string> => {
  await request.post('/api/automations/extraire-audio/webhook', { data })
  await expect
    .poll(async () => (await findAutomationRunsByName(executeQuery, 'extraire-audio'))[0]?.status)
    .toBe('failed')
  const run = await getLatestRunByName(executeQuery, 'extraire-audio')
  const step = (await findRunSteps(executeQuery, run.id)).find((s) => s.actionName === 'extraire')
  expect(step?.status).toBe('failed')
  return JSON.stringify(step?.error)
}

/**
 * Rewrite the size the storage catalog holds for one stored object, on the
 * Postgres catalog the E2E suite runs against.
 */
const setCatalogSize = async (
  executeQuery: ExecuteQueryFn,
  key: string,
  size: number
): Promise<void> => {
  await executeQuery(
    `UPDATE system.file_storage_metadata SET size = ${String(size)} WHERE key = '${key}'`
  )
  const check = await executeQuery(
    `SELECT size FROM system.file_storage_metadata WHERE key = '${key}'`
  )
  // POSITIVE CONTROL: the row exists and holds the inflated size — an UPDATE
  // that matched nothing would leave the spec measuring nothing
  expect(check.rows).toHaveLength(1)
  expect(Number((check.rows[0] as { size: number | string }).size)).toBe(size)
}

/** An `extractAudio` config, with `formatLine` appended to its props (009). */
const buildExtractAudioConfig = (formatLine: string): string =>
  [
    'name: studio-app',
    'automations:',
    '  - name: extraire-audio',
    '    trigger:',
    '      type: webhook',
    '      method: POST',
    '    actions:',
    '      - name: extraire',
    '        type: file',
    '        operator: extractAudio',
    '        props:',
    '          source: reunions/lundi.mp4',
    ...(formatLine === '' ? [] : [formatLine]),
    '',
  ].join('\n')

/** The extension and type an MP4-family extraction must report. */
const M4A = { mimeType: 'audio/mp4', extension: 'm4a' } as const

/** The extension and type a Matroska-family extraction must report. */
const WEBM_AUDIO = { mimeType: 'audio/webm', extension: 'webm' } as const

/**
 * APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-012, as one callable body shared by
 * its @spec test and the regression. `expect`-prefixed so the progress
 * analyser reads the assertions it holds.
 */
const expectFieldStoredVideoRefusedAlike = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  storage,
}: DeskFixtures): Promise<void> => {
  // GIVEN: the staff office, whose desk extracts the audio of the video at the
  // key its user types; Hugo's recorded interview is attached to his record in
  // `contracts`, and the weekly team call sits in `exports`, which no field
  // stores into; Nadia is a member
  const video = readAudioFixture('reunion-lundi.mp4')
  await startServerWithSchema(
    staffFileDeskApp({
      type: 'file',
      operator: 'extractAudio',
      props: { source: '{{trigger.data.key}}' },
    })
  )
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await seedStaffFiles(storage, executeQuery, {
    contract: { key: 'contracts/hugo-benali-entretien.mp4', bytes: video, mimeType: 'video/mp4' },
    rota: { key: 'exports/point-hebdo.mp4', bytes: video, mimeType: 'video/mp4' },
  })
  await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

  // WHEN: she extracts, by key, Hugo's interview and a key nothing holds
  // (temporary storage outlives a reboot, so what an earlier boot left there is the baseline)
  const tempBefore = (await storage.listFiles('tmp/automations/')).map((file) => file.key)
  const interview = await startFileDesk(request, { key: 'contracts/hugo-benali-entretien.mp4' })
  const missing = await startFileDesk(request, { key: MISSING_KEY })

  // THEN: both runs fail with Resource not found, word for word alike
  expect({ status: interview.status, error: interview.error }).toEqual({
    status: 'failed',
    error: 'Resource not found',
  })
  expect(seenOf(missing)).toEqual(seenOf(interview))

  // AND: no audio was written for either
  expect((await storage.listFiles('tmp/automations/')).map((file) => file.key)).toEqual(tempBefore)

  // WHEN (control): she extracts the weekly call, which no field stores
  const weekly = await startFileDesk(request, { key: 'exports/point-hebdo.mp4' })

  // THEN (control): its audio is written, as an `.m4a`
  expect(weekly.status).toBe('completed')
  const key = String(weekly.output?.['key'])
  expect(key).toMatch(/\.m4a$/)
  const audio = readIsoBmff((await storage.getFile(key)).content)
  expect(audio.tracks.map((t) => t.handler)).toEqual(['soun'])
}

/**
 * APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-013, as one callable body shared by
 * its @spec test and the regression.
 */
const expectAudioDestinationOverwriteRefused = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
  storage,
}: DeskFixtures): Promise<void> => {
  // GIVEN: the staff office, whose desk extracts the audio of the weekly call
  // and writes it at the destination its user types; Hugo's signed contract is
  // stored in `contracts`, and the control plane's deploy bundle sits in the
  // same store with no catalog row; Nadia is a member
  await startServerWithSchema(
    staffFileDeskApp({
      type: 'file',
      operator: 'extractAudio',
      props: { source: 'exports/point-hebdo.mp4', destination: '{{trigger.data.destination}}' },
    })
  )
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await seedStaffFiles(storage, executeQuery, {
    rota: {
      key: 'exports/point-hebdo.mp4',
      bytes: readAudioFixture('reunion-lundi.mp4'),
      mimeType: 'video/mp4',
    },
  })
  await storage.uploadFile(BUNDLE_KEY, BUNDLE_BYTES, 'application/gzip')
  await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

  // WHEN: she writes the audio over Hugo's contract, then over the bundle
  const contract = await startFileDesk(request, { destination: CONTRACT_KEY })
  const bundle = await startFileDesk(request, { destination: BUNDLE_KEY })

  // THEN: both fail with Resource not found, word for word alike, naming no key
  expect({ status: contract.status, error: contract.error }).toEqual({
    status: 'failed',
    error: 'Resource not found',
  })
  expect(seenOf(bundle)).toEqual(seenOf(contract))

  // AND: neither file changed
  expect((await storage.getFile(CONTRACT_KEY)).content.toString()).toBe(CONTRACT_TEXT)
  expect((await storage.getFile(BUNDLE_KEY)).content.toString()).toBe(BUNDLE_BYTES)

  // WHEN (control): she writes the audio at a destination nothing holds
  const freeKey = 'exports/point-hebdo.m4a'
  const fresh = await startFileDesk(request, { destination: freeKey })

  // THEN (control): the audio is written there
  expect(fresh).toMatchObject({ status: 'completed', output: { key: freeKey, ...M4A } })

  // WHEN: she writes it there again, in a run that did not write that file
  const again = await startFileDesk(request, { destination: freeKey })

  // THEN: the rule is the run's own writes, not who wrote the file before
  expect(seenOf(again)).toEqual(seenOf(contract))

  // WHEN (admin control): Inès, an admin, writes the audio over the bundle
  await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
  const admin = await startFileDesk(request, { destination: BUNDLE_KEY })

  // THEN (admin control): her audio is written, as a run nobody started writes it
  expect(admin).toMatchObject({ status: 'completed', output: { key: BUNDLE_KEY } })
  expect(readIsoBmff((await storage.getFile(BUNDLE_KEY)).content).tracks).toHaveLength(1)
}

test.describe('US-AUTOMATIONS-ACTIONS-FILE-EXTRACTAUDIO: Extract Audio Action', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-001: An MP4 video carrying AAC gives an .m4a at destination holding exactly one audio track, as long as the video, and the step output reports its key, audio/mp4, m4a and its stored size',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: the consultancy's app, and Monday's client call uploaded as the
      // MP4 its video-call app recorded (H.264 picture + AAC sound)
      await startServerWithSchema(studioApp('studio-mp4-app'))
      await createAuthenticatedAdmin()
      const key = await uploadCall(request, 'reunion-lundi.mp4', 'video/mp4')

      // WHEN: its audio is extracted into the calls' audio folder
      const output = await extract(request, 'extraire-audio', {
        key,
        destination: 'reunions/audio/lundi.m4a',
      })

      // THEN: the step reports an `.m4a` at that key, and the size it reports
      // is the size of the bytes it stored
      const stored = await storage.getFile('reunions/audio/lundi.m4a')
      expect(output).toMatchObject({
        key: 'reunions/audio/lundi.m4a',
        ...M4A,
        size: stored.content.length,
      })
      expect(stored.mimeType).toBe('audio/mp4')

      // AND: the stored file is an MP4 audio file — `ftyp` first, one track,
      // and that track is sound carrying AAC (`mp4a`), not the picture
      const audio = readIsoBmff(stored.content)
      expect(audio.firstBox).toBe('ftyp')
      expect(audio.tracks.map((t) => [t.handler, t.sampleEntry])).toEqual([['soun', 'mp4a']])

      // AND: it is a remux — every AAC frame of the source, byte for byte, and
      // nothing else in its media data
      expect(audio.tracks[0]?.sampleCount).toBe(AAC_FRAMES)
      expect(audio.tracks[0]?.sampleBytes).toBe(AAC_BYTES)
      expect(audio.mdatPayloadBytes).toBe(AAC_BYTES)

      // AND: it lasts as long as the call
      expect(audio.tracks[0]?.durationSeconds).toBeGreaterThan(
        CALL_SECONDS - DURATION_TOLERANCE_SECONDS
      )
      expect(audio.tracks[0]?.durationSeconds).toBeLessThan(
        CALL_SECONDS + DURATION_TOLERANCE_SECONDS
      )

      // AND: it is a fraction of the video it came from
      expect(stored.content.length).toBeLessThan(readAudioFixture('reunion-lundi.mp4').length / 3)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-002: A QuickTime .mov whose index follows its media gives an .m4a holding exactly one audio track, as long as the video',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: the same call recorded on a Mac — a `.mov` whose `moov` index
      // comes AFTER its media data, the layout a recorder that writes as it
      // goes leaves behind
      await startServerWithSchema(studioApp('studio-mov-app'))
      await createAuthenticatedAdmin()
      const key = await uploadCall(request, 'reunion-lundi.mov', 'video/quicktime')

      // WHEN: its audio is extracted
      const output = await extract(request, 'extraire-audio', {
        key,
        destination: 'reunions/audio/lundi-mac.m4a',
      })

      // THEN: an `.m4a` is reported, and stored as one AAC sound track carrying
      // every frame of the source, as long as the call
      expect(output).toMatchObject({ key: 'reunions/audio/lundi-mac.m4a', ...M4A })
      const audio = readIsoBmff((await storage.getFile('reunions/audio/lundi-mac.m4a')).content)
      expect(audio.tracks.map((t) => [t.handler, t.sampleEntry])).toEqual([['soun', 'mp4a']])
      expect(audio.tracks[0]?.sampleBytes).toBe(AAC_BYTES)
      expect(Math.abs((audio.tracks[0]?.durationSeconds ?? 0) - CALL_SECONDS)).toBeLessThan(
        DURATION_TOLERANCE_SECONDS
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-003: A fragmented MP4, the shape a browser recorder writes, gives an .m4a holding exactly one audio track, as long as the video',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: the call as a browser recorder writes an MP4 — an empty `moov`
      // up front, then the media in `moof` + `mdat` fragments
      await startServerWithSchema(studioApp('studio-fragmented-app'))
      await createAuthenticatedAdmin()
      const source = readIsoBmff(readAudioFixture('reunion-lundi-fragmente.mp4'))
      // POSITIVE CONTROL: the fixture really is fragmented, with no sample in its `moov`
      expect(source.fragmented).toBe(true)
      expect(source.tracks.every((t) => t.sampleCount === 0)).toBe(true)
      const key = await uploadCall(request, 'reunion-lundi-fragmente.mp4', 'video/mp4')

      // WHEN: its audio is extracted
      const output = await extract(request, 'extraire-audio', {
        key,
        destination: 'reunions/audio/lundi-navigateur.m4a',
      })

      // THEN: the `.m4a` carries the fragments' AAC frames in one sound track,
      // indexed in its own `moov` so a player can read it from the start
      expect(output).toMatchObject({ key: 'reunions/audio/lundi-navigateur.m4a', ...M4A })
      const audio = readIsoBmff(
        (await storage.getFile('reunions/audio/lundi-navigateur.m4a')).content
      )
      expect(audio.tracks.map((t) => t.handler)).toEqual(['soun'])
      expect(audio.tracks[0]?.sampleCount).toBe(AAC_FRAMES)
      expect(audio.tracks[0]?.sampleBytes).toBe(AAC_BYTES)
      expect(Math.abs((audio.tracks[0]?.durationSeconds ?? 0) - CALL_SECONDS)).toBeLessThan(
        DURATION_TOLERANCE_SECONDS
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-004: A WebM video carrying Opus gives a .webm (audio/webm) holding exactly one Opus track and no video track, as long as the video',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: the call recorded in a browser as WebM (VP8 picture + Opus sound)
      await startServerWithSchema(studioApp('studio-webm-app'))
      await createAuthenticatedAdmin()
      const key = await uploadCall(request, 'reunion-lundi.webm', 'video/webm')

      // WHEN: its audio is extracted
      const output = await extract(request, 'extraire-audio', {
        key,
        destination: 'reunions/audio/lundi.webm',
      })

      // THEN: a `.webm` is reported, its reported size is its stored size
      const stored = await storage.getFile('reunions/audio/lundi.webm')
      expect(output).toMatchObject({
        key: 'reunions/audio/lundi.webm',
        ...WEBM_AUDIO,
        size: stored.content.length,
      })
      expect(stored.mimeType).toBe('audio/webm')

      // AND: the stored file is a WebM whose only track is Opus sound
      // (TrackType 2), and every block in it belongs to that track
      const audio = readMatroska(stored.content)
      expect(audio.docType).toBe('webm')
      expect(audio.tracks.map((t) => [t.type, t.codecId])).toEqual([[2, 'A_OPUS']])
      expect(audio.blocksByTrack).toEqual({ [String(audio.tracks[0]?.number)]: OPUS_BLOCKS })

      // AND: it lasts as long as the call
      expect(Math.abs(audio.durationSeconds - CALL_SECONDS)).toBeLessThan(
        DURATION_TOLERANCE_SECONDS
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-005: A Matroska .mkv video carrying Vorbis gives a .webm (audio/webm) holding exactly one Vorbis track, as long as the video',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: the call from a screen recorder, as Matroska (H.264 + Vorbis)
      await startServerWithSchema(studioApp('studio-mkv-app'))
      await createAuthenticatedAdmin()
      const key = await uploadCall(request, 'reunion-lundi.mkv', 'video/x-matroska')

      // WHEN: its audio is extracted
      const output = await extract(request, 'extraire-audio', {
        key,
        destination: 'reunions/audio/lundi-ecran.webm',
      })

      // THEN: a `.webm` is reported — WebM is the Matroska profile an audio
      // player reads, and Vorbis is one of its codecs — holding one Vorbis
      // track and every Vorbis frame of the source
      expect(output).toMatchObject({ key: 'reunions/audio/lundi-ecran.webm', ...WEBM_AUDIO })
      const audio = readMatroska((await storage.getFile('reunions/audio/lundi-ecran.webm')).content)
      expect(audio.docType).toBe('webm')
      expect(audio.tracks.map((t) => [t.type, t.codecId])).toEqual([[2, 'A_VORBIS']])
      expect(audio.blocksByTrack).toEqual({ [String(audio.tracks[0]?.number)]: VORBIS_BLOCKS })
      expect(Math.abs(audio.durationSeconds - CALL_SECONDS)).toBeLessThan(
        DURATION_TOLERANCE_SECONDS
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-006: Without destination the audio is written under tmp/automations/ with the extension of its container',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: the consultancy's app, with the MP4 and the WebM of the call
      await startServerWithSchema(studioApp('studio-temp-app'))
      await createAuthenticatedAdmin()
      const mp4 = await uploadCall(request, 'reunion-lundi.mp4', 'video/mp4')
      const webm = await uploadCall(request, 'reunion-lundi.webm', 'video/webm')

      // WHEN: each is extracted with no destination
      const fromMp4 = await extract(request, 'extraire-audio-temporaire', { key: mp4 })
      const fromWebm = await extract(request, 'extraire-audio-temporaire', { key: webm })

      // THEN: each lands in temporary storage, named after its container
      expect(fromMp4).toMatchObject(M4A)
      expect(fromMp4.key).toMatch(/^tmp\/automations\/.+\.m4a$/)
      expect(fromWebm).toMatchObject(WEBM_AUDIO)
      expect(fromWebm.key).toMatch(/^tmp\/automations\/.+\.webm$/)

      // AND: what is stored there is the audio, not a copy of the video
      const m4a = readIsoBmff((await storage.getFile(String(fromMp4.key))).content)
      expect(m4a.tracks.map((t) => t.handler)).toEqual(['soun'])
      const weba = readMatroska((await storage.getFile(String(fromWebm.key))).content)
      expect(weba.tracks.map((t) => t.type)).toEqual([2])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-007: A video with no audio track fails the step with an error saying it holds no audio track, and nothing is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, storage }) => {
      // GIVEN: a screen capture made with the microphone off — an MP4 whose
      // only track is the picture
      await startServerWithSchema(studioApp('studio-silent-app'))
      await createAuthenticatedAdmin()
      const key = await uploadCall(request, 'ecran-sans-son.mp4', 'video/mp4')

      // WHEN: its audio is extracted
      const error = await extractionError(request, executeQuery, {
        key,
        destination: 'reunions/audio/ecran.m4a',
      })

      // THEN: the step fails, and says the video holds no audio track
      expect(error).toMatch(/no audio track/i)

      // AND: nothing was written at the destination
      await expect(storage.assertFileExists('reunions/audio/ecran.m4a')).rejects.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-008: A video whose audio codec cannot be carried into an audio container fails the step with an error naming the codec, and nothing is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, storage }) => {
      // GIVEN: a Matroska capture whose sound is raw PCM — a codec neither an
      // `.m4a` nor a WebM carries, so no remux can keep it as it is
      await startServerWithSchema(studioApp('studio-pcm-app'))
      await createAuthenticatedAdmin()
      const key = await uploadCall(request, 'reunion-lundi-pcm.mkv', 'video/x-matroska')

      // WHEN: its audio is extracted
      const error = await extractionError(request, executeQuery, {
        key,
        destination: 'reunions/audio/lundi-pcm.webm',
      })

      // THEN: the step fails, naming the codec it found, so the author knows
      // what to re-record or convert
      expect(error).toContain('A_PCM/INT/LIT')

      // AND: nothing was written at the destination
      await expect(storage.assertFileExists('reunions/audio/lundi-pcm.webm')).rejects.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-009: A format prop is refused at validation, naming the property and listing source and destination as what is accepted',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: two configs differing only in a `format: mp3` line, which a remux cannot honour
      const withFormat = await createTempConfigFile(
        buildExtractAudioConfig('          format: mp3'),
        'yaml'
      )
      const without = await createTempConfigFile(buildExtractAudioConfig(''), 'yaml')

      try {
        // WHEN: both are validated
        const refused = await captureCliCommand('validate', [withFormat])
        const accepted = await captureCliCommand('validate', [without])
        const output = `${refused.stdout}${refused.stderr}`

        // THEN: the `format` config is refused, naming the property and
        // listing what the step accepts instead — never accepted and ignored
        expect(refused.exitCode).not.toBe(0)
        expect(output).toContain('Validation failed')
        expect(output).toContain("Unknown property 'format'")
        expect(output).toMatch(
          /Accepted here: .*source.*destination|Accepted here: .*destination.*source/
        )

        // AND: the same config without `format` validates — without this
        // positive control a validator refusing every extractAudio step would
        // satisfy the assertions above
        expect(accepted.exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(withFormat)
        await cleanupTempConfigFile(without)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-010: A video whose catalogued size is above the 100 MiB file-read limit fails the step with an error naming that limit before it is downloaded, and nothing is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, storage }) => {
      // GIVEN: the MP4 of the call is stored — 74 KB of real bytes, far under
      // the limit — and its catalog row claims 2 GB, the stand-in for a long
      // recording without shipping one through the test. A step that
      // downloaded first and measured the bytes would find 74 KB and extract them.
      await startServerWithSchema(studioApp('studio-oversize-app'))
      await createAuthenticatedAdmin()
      const key = await uploadCall(request, 'reunion-lundi.mp4', 'video/mp4')
      expect(readAudioFixture('reunion-lundi.mp4').length).toBeLessThan(FILE_READ_LIMIT_BYTES)
      await setCatalogSize(executeQuery, key, 2_000_000_000)

      // WHEN: its audio is extracted
      const error = await extractionError(request, executeQuery, {
        key,
        destination: 'reunions/audio/longue.m4a',
      })

      // THEN: the step fails from the catalogued size, naming the limit
      expect(error).toMatch(/100 MiB|104857600|104 857 600|104,857,600/)

      // AND: nothing was written
      await expect(storage.assertFileExists('reunions/audio/longue.m4a')).rejects.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-011: A run nobody started uploads a recorded call, extracts its audio and attaches it to a record, and the record attachment serves the audio',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: Monday's call is filed as a record, and the video-call app's
      // webhook hands the recording over once the call ends
      await startServerWithSchema(studioApp('studio-attach-app'))
      await createAuthenticatedAdmin()
      const created = await request.post('/api/tables/reunions/records', {
        data: { fields: { titre: 'Point client Dupont — lundi' } },
      })
      expect(created.status()).toBe(201)
      const { id } = (await created.json()) as { id: number }
      const video = `data:video/mp4;base64,${readAudioFixture('reunion-lundi.mp4').toString('base64')}`

      // WHEN: the webhook stores the recording, extracts its audio and
      // attaches the audio to the call's record, in a run nobody started
      const output = await extract(request, 'rattacher-audio-visio', { id, video })

      // THEN: the audio the run wrote is what the record now holds
      expect(output).toMatchObject({ key: `reunions/visio-${String(id)}.m4a`, ...M4A })
      const read = await request.get(`/api/tables/reunions/records/${String(id)}`)
      expect(read.status()).toBe(200)
      const record = (await read.json()) as { fields: Record<string, unknown> }
      const attachment = record.fields['audio'] as {
        key?: string
        url?: string
        signedUrl?: string
      }
      expect(attachment?.key).toBe(output.key)

      // AND: the attachment's link serves the audio itself
      const link = attachment?.signedUrl ?? attachment?.url
      expect(link).toBeDefined()
      const served = await request.get(String(link))
      expect(served.status()).toBe(200)
      const audio = readIsoBmff(Buffer.from(await served.body()))
      expect(audio.tracks.map((t) => t.handler)).toEqual(['soun'])

      // AND: the run kept the video it uploaded, untouched
      expect(
        readIsoBmff((await storage.getFile(`reunions/visio-${String(id)}.mp4`)).content).tracks
      ).toHaveLength(2)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-012: A run someone started by hand extracts no audio from a video stored in a table field bucket when named by key, and fails with Resource not found exactly as for a key nothing holds; nothing is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      storage,
    }) => {
      // GIVEN: a member's hand-started desk extracts the audio of the video at the key she types
      // WHEN: she names Hugo's field-stored interview, a key nothing holds, then the weekly call
      // THEN: the first two fail alike with Resource not found and write nothing; the weekly call is extracted
      await expectFieldStoredVideoRefusedAlike({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        storage,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-013: A run someone started by hand writes its extracted audio over no file the run did not write and fails with Resource not found; the file there is unchanged, and an admin who started it writes as a run nobody started does',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      storage,
    }) => {
      // GIVEN: a member's hand-started desk writes the weekly call's audio at the destination she types
      // WHEN: she targets Hugo's contract, the deploy bundle, a free key, then that key again
      // THEN: every taken key answers Resource not found and keeps its bytes, and an admin's audio is written
      await expectAudioDestinationOverwriteRefused({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        storage,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-014: A Matroska .mkv video carrying AAC, the default recording of a screen recorder, gives an .m4a (audio/mp4) holding exactly one AAC track with every frame of the source and its decoder configuration, as long as the video',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: the consultancy's app, and Monday's call uploaded as the `.mkv`
      // a screen recorder writes by default: H.264 picture, AAC sound
      await startServerWithSchema(studioApp('studio-mkv-aac-app'))
      await createAuthenticatedAdmin()
      const video = readAudioFixture('reunion-lundi-aac.mkv')

      // POSITIVE CONTROL: the fixture really is Matroska, and its sound really
      // is AAC — not the Vorbis of `reunion-lundi.mkv`, which already extracts
      const source = readMatroska(video)
      expect(source.docType).toBe('matroska')
      expect(source.tracks.map((t) => t.codecId).toSorted()).toEqual(['A_AAC', 'V_MPEG4/ISO/AVC'])

      const key = await uploadCall(request, 'reunion-lundi-aac.mkv', 'video/x-matroska')

      // WHEN: its audio is extracted into the calls' audio folder
      const output = await extract(request, 'extraire-audio', {
        key,
        destination: 'reunions/audio/lundi-obs.m4a',
      })

      // THEN: an `.m4a` is reported — AAC belongs in an MP4 audio file, which
      // every speech endpoint and every browser reads — and its reported size
      // is the size of the bytes it stored
      const stored = await storage.getFile('reunions/audio/lundi-obs.m4a')
      expect(output).toMatchObject({
        key: 'reunions/audio/lundi-obs.m4a',
        ...M4A,
        size: stored.content.length,
      })
      expect(stored.mimeType).toBe('audio/mp4')

      // AND: the stored file is an MP4 audio file holding one AAC sound track,
      // and no picture
      const audio = readIsoBmff(stored.content)
      expect(audio.firstBox).toBe('ftyp')
      expect(audio.tracks.map((t) => [t.handler, t.sampleEntry])).toEqual([['soun', 'mp4a']])

      // AND: it is a remux, not a re-encode — every AAC frame the Matroska
      // blocks carried, byte for byte, and nothing else in its media data
      expect(audio.tracks[0]?.sampleCount).toBe(AAC_FRAMES)
      expect(audio.tracks[0]?.sampleBytes).toBe(AAC_BYTES)
      expect(audio.mdatPayloadBytes).toBe(AAC_BYTES)

      // AND: a decoder can open it — the sample entry carries the source's
      // rate and channel count, and the AudioSpecificConfig the `.mkv` held as
      // its CodecPrivate, unchanged
      expect(readAacSampleEntry(stored.content)).toEqual({
        channels: 1,
        sampleRate: 16_000,
        audioSpecificConfig: [...AAC_AUDIO_SPECIFIC_CONFIG],
      })

      // AND: it lasts as long as the call, and is a fraction of the video
      expect(Math.abs((audio.tracks[0]?.durationSeconds ?? 0) - CALL_SECONDS)).toBeLessThan(
        DURATION_TOLERANCE_SECONDS
      )
      expect(stored.content.length).toBeLessThan(video.length / 3)

      // WHEN (control): the MP4 recording of the same call is extracted
      const mp4Key = await uploadCall(request, 'reunion-lundi.mp4', 'video/mp4')
      await extract(request, 'extraire-audio', {
        key: mp4Key,
        destination: 'reunions/audio/lundi-visio.m4a',
      })

      // THEN (control): the AAC extracted from an MP4 reads the same through
      // the same parser, so the comparison above measures the remux
      const fromMp4 = (await storage.getFile('reunions/audio/lundi-visio.m4a')).content
      expect(readAacSampleEntry(fromMp4).audioSpecificConfig).toEqual([
        ...AAC_AUDIO_SPECIFIC_CONFIG,
      ])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  // ONE test for the whole file. Three boots: the studio app (001 to 011,
  // contiguous), then the staff desk twice, each a different app.

  test(
    'APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-REGRESSION: A recorded call audio is extracted from every container, refused when it cannot be, and attached',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      storage,
    }) => {
      test.setTimeout(120_000)
      await startServerWithSchema(studioApp('studio-regression-app'))
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-001: an MP4 gives a one-track .m4a carrying every AAC frame', async () => {
        const key = await uploadCall(request, 'reunion-lundi.mp4', 'video/mp4')
        const output = await extract(request, 'extraire-audio', {
          key,
          destination: 'reunions/audio/lundi.m4a',
        })
        const stored = await storage.getFile('reunions/audio/lundi.m4a')
        expect(output).toMatchObject({
          key: 'reunions/audio/lundi.m4a',
          ...M4A,
          size: stored.content.length,
        })
        const audio = readIsoBmff(stored.content)
        expect(audio.tracks.map((t) => [t.handler, t.sampleEntry])).toEqual([['soun', 'mp4a']])
        expect(audio.tracks[0]?.sampleBytes).toBe(AAC_BYTES)
        expect(audio.mdatPayloadBytes).toBe(AAC_BYTES)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-002: a .mov indexed after its media gives a one-track .m4a', async () => {
        const key = await uploadCall(request, 'reunion-lundi.mov', 'video/quicktime')
        await extract(request, 'extraire-audio', {
          key,
          destination: 'reunions/audio/lundi-mac.m4a',
        })
        const audio = readIsoBmff((await storage.getFile('reunions/audio/lundi-mac.m4a')).content)
        expect(audio.tracks.map((t) => t.handler)).toEqual(['soun'])
        expect(audio.tracks[0]?.sampleBytes).toBe(AAC_BYTES)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-003: a fragmented MP4 gives an indexed one-track .m4a', async () => {
        const key = await uploadCall(request, 'reunion-lundi-fragmente.mp4', 'video/mp4')
        await extract(request, 'extraire-audio', {
          key,
          destination: 'reunions/audio/lundi-navigateur.m4a',
        })
        const audio = readIsoBmff(
          (await storage.getFile('reunions/audio/lundi-navigateur.m4a')).content
        )
        expect(audio.tracks[0]?.sampleCount).toBe(AAC_FRAMES)
        expect(audio.tracks[0]?.sampleBytes).toBe(AAC_BYTES)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-004: a WebM gives a one-track Opus .webm', async () => {
        const key = await uploadCall(request, 'reunion-lundi.webm', 'video/webm')
        const output = await extract(request, 'extraire-audio', {
          key,
          destination: 'reunions/audio/lundi.webm',
        })
        expect(output).toMatchObject({ key: 'reunions/audio/lundi.webm', ...WEBM_AUDIO })
        const audio = readMatroska((await storage.getFile('reunions/audio/lundi.webm')).content)
        expect(audio.tracks.map((t) => [t.type, t.codecId])).toEqual([[2, 'A_OPUS']])
        expect(audio.blocksByTrack).toEqual({ [String(audio.tracks[0]?.number)]: OPUS_BLOCKS })
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-005: an .mkv carrying Vorbis gives a one-track .webm', async () => {
        const key = await uploadCall(request, 'reunion-lundi.mkv', 'video/x-matroska')
        const output = await extract(request, 'extraire-audio', {
          key,
          destination: 'reunions/audio/lundi-ecran.webm',
        })
        expect(output).toMatchObject(WEBM_AUDIO)
        const audio = readMatroska(
          (await storage.getFile('reunions/audio/lundi-ecran.webm')).content
        )
        expect(audio.tracks.map((t) => [t.type, t.codecId])).toEqual([[2, 'A_VORBIS']])
        expect(Math.abs(audio.durationSeconds - CALL_SECONDS)).toBeLessThan(
          DURATION_TOLERANCE_SECONDS
        )
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-014: an .mkv carrying AAC gives a one-track .m4a with every frame and the source decoder configuration', async () => {
        const key = await uploadCall(request, 'reunion-lundi-aac.mkv', 'video/x-matroska')
        const output = await extract(request, 'extraire-audio', {
          key,
          destination: 'reunions/audio/lundi-obs.m4a',
        })
        const stored = await storage.getFile('reunions/audio/lundi-obs.m4a')
        expect(output).toMatchObject({ ...M4A, size: stored.content.length })
        const audio = readIsoBmff(stored.content)
        expect(audio.tracks.map((t) => [t.handler, t.sampleEntry])).toEqual([['soun', 'mp4a']])
        expect(audio.tracks[0]?.sampleCount).toBe(AAC_FRAMES)
        expect(audio.mdatPayloadBytes).toBe(AAC_BYTES)
        expect(readAacSampleEntry(stored.content)).toEqual({
          channels: 1,
          sampleRate: 16_000,
          audioSpecificConfig: [...AAC_AUDIO_SPECIFIC_CONFIG],
        })
        expect(Math.abs((audio.tracks[0]?.durationSeconds ?? 0) - CALL_SECONDS)).toBeLessThan(
          DURATION_TOLERANCE_SECONDS
        )
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-006: with no destination the audio lands in temporary storage', async () => {
        const key = await uploadCall(request, 'reunion-lundi.mp4', 'video/mp4')
        const output = await extract(request, 'extraire-audio-temporaire', { key })
        expect(output.key).toMatch(/^tmp\/automations\/.+\.m4a$/)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-007: a video with no audio track fails and writes nothing', async () => {
        const key = await uploadCall(request, 'ecran-sans-son.mp4', 'video/mp4')
        const error = await extractionError(request, executeQuery, {
          key,
          destination: 'reunions/audio/ecran.m4a',
        })
        expect(error).toMatch(/no audio track/i)
        await expect(storage.assertFileExists('reunions/audio/ecran.m4a')).rejects.toThrow()
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-008: a PCM sound track fails naming its codec', async () => {
        const key = await uploadCall(request, 'reunion-lundi-pcm.mkv', 'video/x-matroska')
        const error = await extractionError(request, executeQuery, {
          key,
          destination: 'reunions/audio/lundi-pcm.webm',
        })
        expect(error).toContain('A_PCM/INT/LIT')
        await expect(storage.assertFileExists('reunions/audio/lundi-pcm.webm')).rejects.toThrow()
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-009: a format prop is refused at validation', async () => {
        const config = await createTempConfigFile(
          [
            'name: studio-app',
            'automations:',
            '  - name: extraire-audio',
            '    trigger: { type: webhook, method: POST }',
            '    actions:',
            '      - name: extraire',
            '        type: file',
            '        operator: extractAudio',
            '        props: { source: reunions/lundi.mp4, format: mp3 }',
            '',
          ].join('\n'),
          'yaml'
        )
        try {
          const refused = await captureCliCommand('validate', [config])
          expect(refused.exitCode).not.toBe(0)
          expect(`${refused.stdout}${refused.stderr}`).toContain("Unknown property 'format'")
        } finally {
          await cleanupTempConfigFile(config)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-010: a video catalogued above 100 MiB is refused before download', async () => {
        const key = await uploadCall(request, 'reunion-lundi.mp4', 'video/mp4')
        await setCatalogSize(executeQuery, key, 2_000_000_000)
        const error = await extractionError(request, executeQuery, {
          key,
          destination: 'reunions/audio/longue.m4a',
        })
        expect(error).toMatch(/100 MiB|104857600|104 857 600|104,857,600/)
        await expect(storage.assertFileExists('reunions/audio/longue.m4a')).rejects.toThrow()
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-011: a run nobody started attaches the audio it extracted from its own upload', async () => {
        const created = await request.post('/api/tables/reunions/records', {
          data: { fields: { titre: 'Point client Dupont — lundi' } },
        })
        const { id } = (await created.json()) as { id: number }
        const video = `data:video/mp4;base64,${readAudioFixture('reunion-lundi.mp4').toString('base64')}`
        const output = await extract(request, 'rattacher-audio-visio', { id, video })
        const read = await request.get(`/api/tables/reunions/records/${String(id)}`)
        const record = (await read.json()) as { fields: Record<string, unknown> }
        const attachment = record.fields['audio'] as {
          key?: string
          url?: string
          signedUrl?: string
        }
        expect(attachment?.key).toBe(output.key)
        const served = await request.get(String(attachment?.signedUrl ?? attachment?.url))
        expect(served.status()).toBe(200)
        expect(readIsoBmff(Buffer.from(await served.body())).tracks.map((t) => t.handler)).toEqual([
          'soun',
        ])
      })

      // ── Story 2: a run someone started by hand, on the staff office (own app, fresh database)
      {
        const reboot = ((schema, options) =>
          startServerWithSchema(schema, {
            ...options,
            freshDatabase: true,
          })) as typeof startServerWithSchema

        await test.step('APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-012: a hand-started run refuses a field-stored video as it refuses a missing key', async () => {
          await expectFieldStoredVideoRefusedAlike({
            request,
            startServerWithSchema: reboot,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            signIn,
            storage,
          })
        })

        await test.step('APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-013: a hand-started run writes its audio over no file it did not write', async () => {
          await expectAudioDestinationOverwriteRefused({
            request,
            startServerWithSchema: reboot,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            signIn,
            storage,
          })
        })
      }
    }
  )
})
