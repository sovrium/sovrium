/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A form's multipart post is read as it arrives: its memory stays bounded
 * whatever the file weighs, a file past its field's cap stops the read while
 * the rest is still to come, and the fields read as a parsed form reads them.
 *
 * The memory reading is of a PROCESS-wide counter, so that test runs in a
 * process of its own (this file re-runs itself under `bun test` with
 * {@link ROAD_ENV} set), as the bucket upload's bound is measured
 * (`upload-memory-bound.test.ts`).
 */

import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { DEFAULT_UPLOAD_SPOOL_MAX_BYTES } from '@/domain/models/process-env/upload-spool'
import { processUploadLedger } from '@/infrastructure/storage/upload-ledger-live'
import { openUploadSpool } from '@/infrastructure/storage/upload-spool'
import { createFileCount } from './multipart-file-count'
import { SpooledFormFile } from './spooled-form-file'
import { readMultipartFormBody, withFormSpools } from './streamed-multipart-body'
import type { FormBodyRead } from './streamed-multipart-body'

const BOUNDARY = 'sovrium-form-test-boundary'
const SLICE_BYTES = 64 * 1024
/** The file the measured submission carries: 48 MiB, four times the bound. */
const FILE_BYTES = 48 * 1024 * 1024
/** The most bytes the read may hold at once. */
const BOUND_BYTES = 12 * 1024 * 1024
const TEST_TIMEOUT_MS = 30_000
const encoder = new TextEncoder()

/** Slice `index` of a generated file: a pattern no two slices share. */
const sliceAt = (index: number): Uint8Array => {
  const slice = new Uint8Array(SLICE_BYTES)
  const view = new DataView(slice.buffer)
  for (let offset = 0; offset < SLICE_BYTES; offset += 4) {
    view.setUint32(offset, (index * 2_654_435_761 + offset) >>> 0)
  }
  return slice
}

const generatedDigest = (bytes: number): string => {
  const hash = createHash('sha256')
  Array.from({ length: bytes / SLICE_BYTES }, (_, index) => index).forEach((index) =>
    hash.update(sliceAt(index))
  )
  return hash.digest('hex')
}

/**
 * A multipart body made on the fly: two text fields (one repeated), then one
 * file part of `fileBytes` generated slice by slice, pulled only as the
 * reader asks. `pulled` counts the bytes handed to the reader.
 */
const streamedSubmission = (field: string, fileBytes: number) => {
  const head = encoder.encode(
    [
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="email"\r\n\r\nclara@lemonde.example`,
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="tags"\r\n\r\npress`,
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="tags"\r\n\r\nportrait`,
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${field}"; filename="huge.bin"\r\nContent-Type: application/octet-stream\r\n\r\n`,
    ].join('\r\n')
  )
  const tail = encoder.encode(`\r\n--${BOUNDARY}--\r\n`)
  const slices = fileBytes / SLICE_BYTES
  const state = { next: -1, pulled: 0 }
  const body = new ReadableStream<Uint8Array>({
    pull: (controller) => {
      const chunk = state.next === -1 ? head : state.next < slices ? sliceAt(state.next) : tail
      state.pulled += chunk.length
      controller.enqueue(chunk)
      if (state.next === slices) controller.close()
      state.next += 1
    },
  })
  return { body, pulled: () => state.pulled }
}

/** What the route saw of the post: the outcome, and the file's size and digest when one arrived. */
interface Seen {
  readonly read: FormBodyRead['kind']
  readonly email?: unknown
  readonly tags?: unknown
  readonly spooled?: boolean
  readonly size?: number
  readonly digest?: string
}

const digestOf = async (stream: ReadableStream<Uint8Array>): Promise<string> => {
  const hash = createHash('sha256')
  for await (const slice of stream) hash.update(slice)
  return hash.digest('hex')
}

/** The process's own ledger and spools, as a form route resolves them. */
const receivers = { ledger: processUploadLedger, spools: { open: openUploadSpool } }

/** A route that reads the post with `cap` on its file field, and says what it saw. */
const routeWith = (cap: number | undefined, onFile: () => void = () => undefined) =>
  new Hono().post(
    '/submit',
    withFormSpools(async (c) => {
      const read = await readMultipartFormBody(c, () => cap, receivers)
      if (read.kind !== 'read') return c.json({ read: read.kind } satisfies Seen)
      const file = read.fields['headshot']
      onFile()
      if (!(file instanceof SpooledFormFile)) return c.json({ read: read.kind } satisfies Seen)
      return c.json({
        read: read.kind,
        email: read.fields['email'],
        tags: read.fields['tags'],
        spooled: true,
        size: file.size,
        digest: await digestOf(file.content.stream()),
      } satisfies Seen)
    })
  )

const post = (route: Hono, body: ReadableStream<Uint8Array>) =>
  route.request(
    new Request('http://forms.example/submit', {
      method: 'POST',
      body,
      headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
      duplex: 'half',
    } as RequestInit)
  )

/** A multipart body of text fields only, as a form with no file picked posts it. */
const textOnlyBody = (fields: Readonly<Record<string, string>>): ReadableStream<Uint8Array> => {
  const parts = Object.entries(fields).map(
    ([name, value]) =>
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
  )
  const bytes = encoder.encode(`${parts.join('')}--${BOUNDARY}--\r\n`)
  return new Blob([bytes]).stream()
}

/** A route that reads a text-only post and says how long its `comment` answer arrived. */
const textRoute = new Hono().post(
  '/submit',
  withFormSpools(async (c) => {
    const read = await readMultipartFormBody(c, () => undefined, receivers)
    if (read.kind !== 'read') return c.json({ read: read.kind })
    const comment = read.fields['comment']
    return c.json({ read: read.kind, length: typeof comment === 'string' ? comment.length : 0 })
  })
)

/** The live bytes outside the heap's own objects after a full collection (`external`, as Bun counts it). */
const liveBytes = (): number => {
  Bun.gc(true)
  return process.memoryUsage().external
}

const ROAD_ENV = 'SOVRIUM_FORM_BODY_MEMORY_ROAD'
const measuredRoad = process.env[ROAD_ENV]
const REPOSITORY_ROOT = join(import.meta.dir, '..', '..', '..', '..')
const ROAD_PROCESS_TIMEOUT_MS = 90_000

/** Run a measured road in a process of its own, where nothing else moves the meter. */
const runRoadAlone = async (road: string): Promise<void> => {
  const child = Bun.spawn(
    [process.execPath, 'test', import.meta.path, `--timeout=${TEST_TIMEOUT_MS}`],
    {
      cwd: REPOSITORY_ROOT,
      env: { ...process.env, [ROAD_ENV]: road },
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: ROAD_PROCESS_TIMEOUT_MS - 5000,
    }
  )
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  if (exitCode !== 0) {
    throw new Error(
      `the ${road} road failed in its own process (exit ${exitCode}):\n${stdout}${stderr}`
    )
  }
  expect(stderr).toMatch(/^\s*1 pass$/m)
  expect(stderr).toMatch(/^\s*0 fail$/m)
}

/** A meter of the most live bytes above where it started, sampled on a timer and on demand. */
const startMeter = () => {
  const base = liveBytes()
  const state = { peak: 0 }
  const sample = (): void => {
    state.peak = Math.max(state.peak, liveBytes() - base)
  }
  const timer = setInterval(sample, 25)
  return {
    sample,
    stop: (): number => {
      clearInterval(timer)
      sample()
      return state.peak
    },
  }
}

const memoryRoad = async (): Promise<void> => {
  const meter = startMeter()
  const submission = streamedSubmission('headshot', FILE_BYTES)
  const answer = await post(routeWith(undefined, meter.sample), submission.body)
  const peak = meter.stop()
  const seen = (await answer.json()) as Seen
  expect(seen).toMatchObject({ read: 'read', spooled: true, size: FILE_BYTES })
  expect(seen.digest).toBe(generatedDigest(FILE_BYTES))
  expect(peak).toBeLessThan(BOUND_BYTES)
}

/** The control: the same post parsed whole is seen whole, so the bound above is real. */
const controlRoad = async (): Promise<void> => {
  const meter = startMeter()
  const route = new Hono().post('/submit', async (c) => {
    const parsed = await c.req.parseBody()
    meter.sample()
    return c.json({ size: (parsed['headshot'] as File).size })
  })
  const answer = await post(route, streamedSubmission('headshot', FILE_BYTES).body)
  const peak = meter.stop()
  expect(((await answer.json()) as { readonly size: number }).size).toBe(FILE_BYTES)
  expect(peak).toBeGreaterThanOrEqual(FILE_BYTES)
}

/** A measured road: run here when this process is the road's own, spawned into one otherwise. */
const measured = (name: string, road: string, body: () => Promise<void>): void => {
  if (measuredRoad === undefined) {
    test(name, () => runRoadAlone(road), ROAD_PROCESS_TIMEOUT_MS)
  } else if (measuredRoad === road) test(name, body, TEST_TIMEOUT_MS)
}

/** A body that never ends: a read that went on past a refused part would hang. */
const arriving = (text: string) =>
  new ReadableStream<Uint8Array>({
    start: (controller) => controller.enqueue(encoder.encode(text)),
  })

describe('a form post read as it arrives', () => {
  measured('holds a bounded amount of memory whatever the file weighs', 'memory', memoryRoad)
  measured('the meter sees a post parsed whole, so the bound is real', 'control', controlRoad)

  test.skipIf(measuredRoad !== undefined)(
    'stops reading at the first file past its field cap, long before the rest arrives',
    async () => {
      const submission = streamedSubmission('headshot', 4 * 1024 * 1024)
      const answer = await post(routeWith(64 * 1024), submission.body)
      expect(((await answer.json()) as Seen).read).toBe('too-large')
      expect(submission.pulled()).toBeLessThan(1024 * 1024)
    },
    TEST_TIMEOUT_MS
  )

  test.skipIf(measuredRoad !== undefined)(
    'reads the fields as a parsed form does: a repeated key as a list, the file whole',
    async () => {
      const submission = streamedSubmission('headshot', 4 * SLICE_BYTES)
      const answer = await post(routeWith(1024 * 1024), submission.body)
      const seen = (await answer.json()) as Seen
      expect(seen).toMatchObject({
        read: 'read',
        email: 'clara@lemonde.example',
        tags: ['press', 'portrait'],
        size: 4 * SLICE_BYTES,
        digest: generatedDigest(4 * SLICE_BYTES),
      })
    },
    TEST_TIMEOUT_MS
  )

  test.skipIf(measuredRoad !== undefined)(
    'reads as many answers as a post carries in time with their number, whatever their names',
    async () => {
      const names = Array.from({ length: 100_000 }, (_, at) => `f${at}`)
      const answers = Object.fromEntries(
        ['constructor', '__proto__', ...names].map((name) => [name, 'x'])
      )
      const seen: Record<string, unknown>[] = []
      const route = new Hono().post(
        '/submit',
        withFormSpools(async (c) => {
          const read = await readMultipartFormBody(c, () => undefined, receivers)
          if (read.kind === 'read') seen.push(read.fields)
          return c.json({ read: read.kind })
        })
      )
      const answer = await post(route, textOnlyBody(answers))
      expect(((await answer.json()) as Seen).read).toBe('read')
      const [fields = {}] = seen
      expect(Object.keys(fields).length).toBe(names.length + 2)
      expect(Object.hasOwn(fields, '__proto__')).toBe(true)
      expect(fields['constructor']).toBe('x')
      expect(fields[names.at(-1)!]).toBe('x')
    },
    20_000
  )

  test.skipIf(measuredRoad !== undefined)(
    'keeps a text answer longer than a bucket field, up to what a JSON post carries',
    async () => {
      // 200 KiB of text: past the 64 KiB a bucket upload's field keeps, under the 1 MiB body limit.
      const answer = 'a'.repeat(200 * 1024)
      const body = textOnlyBody({ comment: answer })
      const seen = (await (await post(textRoute, body)).json()) as {
        readonly read: string
        readonly length?: number
      }
      expect(seen).toEqual({ read: 'read', length: answer.length })
    },
    TEST_TIMEOUT_MS
  )

  test.skipIf(measuredRoad !== undefined)(
    'stops at text answers past what a JSON post of the form may carry, and says so',
    async () => {
      const longOne = textOnlyBody({ comment: 'a'.repeat(1024 * 1024 + 1) })
      expect(((await (await post(textRoute, longOne)).json()) as Seen).read).toBe('text-too-large')
      const many = textOnlyBody(
        Object.fromEntries(
          Array.from({ length: 20 }, (_, index) => [`answer${index}`, 'b'.repeat(60 * 1024)])
        )
      )
      expect(((await (await post(textRoute, many)).json()) as Seen).read).toBe('text-too-large')
    },
    TEST_TIMEOUT_MS
  )

  test.skipIf(measuredRoad !== undefined)(
    'is an upload in progress only once a file arrives: a form without one is never refused',
    async () => {
      const before = processUploadLedger.reserved()
      // Another upload holds the whole spool cap, so no new upload may start.
      const other = processUploadLedger.open({ address: '198.51.100.7' })
      if (typeof other === 'string') throw new TypeError(other)
      other.reserve(DEFAULT_UPLOAD_SPOOL_MAX_BYTES)
      try {
        const text = (await (await post(textRoute, textOnlyBody({ comment: 'hi' }))).json()) as Seen
        expect(text.read).toBe('read')
        const withFile = streamedSubmission('headshot', 4 * SLICE_BYTES)
        expect(
          ((await (await post(routeWith(undefined), withFile.body)).json()) as Seen).read
        ).toBe('refused')
        expect(processUploadLedger.reserved() - before).toBe(DEFAULT_UPLOAD_SPOOL_MAX_BYTES)
      } finally {
        other.release()
      }
    },
    TEST_TIMEOUT_MS
  )

  test.skipIf(measuredRoad !== undefined)(
    'stops at the first file part past its field number, before a byte of it is kept',
    async () => {
      const filePart = (name: string, filename: string): string =>
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"; filename="${filename}"\r\nContent-Type: image/png\r\n\r\nbytes\r\n`
      const read: unknown[] = []
      const route = new Hono().post(
        '/submit',
        withFormSpools(async (c) => {
          const takesFile = createFileCount(new Map([['photos', 2]]))
          read.push(await readMultipartFormBody(c, () => undefined, receivers, { takesFile }))
          return c.body(null)
        })
      )
      const two = filePart('photos[0]', 'a.png') + filePart('photos[1]', 'b.png')
      await post(route, arriving(two + filePart('photos[1]', 'c.png')))
      await post(route, arriving(filePart('extra', 'a.png')))
      expect(read).toEqual([
        { kind: 'field-full', field: 'photos', takes: 2 },
        { kind: 'undeclared-file' },
      ])
      // An input left empty names no file: it is no answer, and none of the field's number.
      const empty = filePart('photos', '').repeat(3) + filePart('extra', '')
      await post(route, new Blob([`${empty}${two}--${BOUNDARY}--\r\n`]).stream())
      expect(read[2]).toMatchObject({ kind: 'read' })
      const { fields } = read[2] as { readonly fields: Record<string, unknown> }
      expect(Object.keys(fields)).toEqual(['photos[0]', 'photos[1]'])
    },
    TEST_TIMEOUT_MS
  )

  test.skipIf(measuredRoad !== undefined)(
    'answers a body that breaks the multipart format as unreadable',
    async () => {
      const broken = new ReadableStream<Uint8Array>({
        start: (controller) => {
          controller.enqueue(encoder.encode(`--${BOUNDARY}\r\nnot a header line\r\n\r\n`))
          controller.close()
        },
      })
      const answer = await post(routeWith(undefined), broken)
      expect(((await answer.json()) as Seen).read).toBe('unreadable')
    },
    TEST_TIMEOUT_MS
  )
})
