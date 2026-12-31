/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An upload's memory stays bounded on every road down to the provider write.
 *
 * Each test streams a body several times larger than a fixed bound, generated
 * on the fly so the test itself never holds it, through the spool an upload
 * route writes it to, then through the provider's write: the local disk, and
 * an in-memory double of the S3 client (injected, never `mock.module()`). The
 * most bytes held at once is read off the live external memory after a full
 * collection, sampled while the bytes move; a control shows the same meter
 * sees a file held whole. The database provider keeps a file as one value: it
 * holds the file once, never once per layer.
 *
 * The meter reads a PROCESS-wide counter, so each measured road runs alone in a
 * process of its own: this file re-runs itself under `bun test`, with {@link
 * ROAD_ENV} naming the one road to measure. In the unit runner's isolated
 * workers, files share a process, and memory an earlier file left behind is
 * released while a later one measures: the control could then read a file held
 * whole as short of its size, and a bounded road could as well be read high by
 * memory it never held. A process of its own holds nothing but the road and the
 * bytes it needs to start.
 */

import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { localStageWrite } from './local-adapter'
import { localUploadCreateOnly } from './local-create-only'
import { s3Upload, s3UploadCreateOnly } from './s3-adapter'
import { contentBytes } from './upload-content'
import { openUploadSpool } from './upload-spool'

/** The file each road carries: 48 MiB, four times the bound. */
const FILE_BYTES = 48 * 1024 * 1024
const SLICE_BYTES = 64 * 1024
/** Each road moves 48 MiB through the disk: a loaded machine is slow, never wrong. */
const TEST_TIMEOUT_MS = 30_000
/** The most bytes any road may hold at once. */
const BOUND_BYTES = 12 * 1024 * 1024

/**
 * The bytes held outside the JavaScript heap's own objects (a typed array's
 * store) still alive after a full collection, read off `external`. Bun's
 * `arrayBuffers` figure counts a store only once it was handed out as an
 * `ArrayBuffer` (`new ArrayBuffer`, or a read of `.buffer`), so it misses a
 * `Uint8Array` allocated directly.
 */
const liveBytes = (): number => {
  Bun.gc(true)
  return process.memoryUsage().external
}

/**
 * The live bytes once nothing is left to release: a collection hands some
 * stores back on a later turn of the event loop, so the reading is taken when
 * two collections a turn apart agree. Taken as the base, it leaves no memory
 * the process held before the road to be released while the road is measured.
 */
const settledLiveBytes = async (): Promise<number> => {
  const reading = { last: liveBytes() }
  for (let round = 0; round < 20; round += 1) {
    await Bun.sleep(1)
    const next = liveBytes()
    if (next === reading.last) return next
    reading.last = next
  }
  return reading.last
}

/** The most live bytes above where it started, sampled on a timer while the bytes move. */
const startMeter = async () => {
  const base = await settledLiveBytes()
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

/** Slice `index` of the generated file: a pattern no two slices share. */
const sliceAt = (index: number): Uint8Array => {
  const slice = new Uint8Array(SLICE_BYTES)
  const view = new DataView(slice.buffer)
  // One word per 4 bytes, so the fill is cheap and every slice differs.
  for (let offset = 0; offset < SLICE_BYTES; offset += 4) {
    view.setUint32(offset, (index * 2_654_435_761 + offset) >>> 0)
  }
  return slice
}

/** The SHA-256 of the generated file, computed slice by slice. */
const generatedDigest = (): string => {
  const hash = createHash('sha256')
  Array.from({ length: FILE_BYTES / SLICE_BYTES }, (_, index) => index).forEach((index) =>
    hash.update(sliceAt(index))
  )
  return hash.digest('hex')
}

/** Spool the generated file as an upload route does: slice by slice, sampled as it goes. */
const spoolGenerated = async (directory: string, sample: () => void) => {
  const spool = await openUploadSpool(directory)
  for (let index = 0; index < FILE_BYTES / SLICE_BYTES; index += 1) {
    await spool.write(sliceAt(index))
    if (index % 16 === 0) sample()
  }
  return { spool, blob: await spool.finish() }
}

/** The SHA-256 of a stream, read slice by slice; and the largest slice it was handed in one go. */
const digestStream = async (stream: ReadableStream<Uint8Array>) => {
  const hash = createHash('sha256')
  const seen = { largest: 0, bytes: 0 }
  for await (const slice of stream) {
    hash.update(slice)
    seen.largest = Math.max(seen.largest, slice.length)
    seen.bytes += slice.length
  }
  return { digest: hash.digest('hex'), ...seen }
}

const fileDigest = async (path: string): Promise<string> =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex')

/** The one road a run of this file measures; unset in the run that spawns them. */
const ROAD_ENV = 'SOVRIUM_UPLOAD_MEMORY_ROAD'
const measuredRoad = process.env[ROAD_ENV]
const REPOSITORY_ROOT = join(import.meta.dir, '..', '..', '..')
/** Starting a test process, then moving 48 MiB through the disk, on a loaded machine. */
const ROAD_PROCESS_TIMEOUT_MS = 90_000

/** Run `road` in a process of its own, where nothing but the road moves the meter. */
const runRoadAlone = async (road: string): Promise<void> => {
  const child = Bun.spawn(
    [process.execPath, 'test', import.meta.path, `--timeout=${TEST_TIMEOUT_MS}`],
    {
      cwd: REPOSITORY_ROOT,
      env: { ...process.env, [ROAD_ENV]: road },
      stdout: 'pipe',
      stderr: 'pipe',
      // Never outlive the test that waits on it.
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
  // The road ran, and was the only test that did.
  expect(stderr).toMatch(/^\s*1 pass$/m)
  expect(stderr).toMatch(/^\s*0 fail$/m)
}

/** A measured road: run here when this process is the road's own, spawned into one otherwise. */
const measured = (name: string, road: string, body: () => Promise<void>): void => {
  if (measuredRoad === undefined) test(name, () => runRoadAlone(road), ROAD_PROCESS_TIMEOUT_MS)
  else if (measuredRoad === road) test(name, body, TEST_TIMEOUT_MS)
}

describe('an upload streamed to its provider holds a bounded amount of memory', () => {
  const state = { root: '', digest: '' }

  beforeAll(async () => {
    if (measuredRoad === undefined) return
    state.root = await mkdtemp(join(tmpdir(), 'sovrium-upload-memory-'))
    state.digest = generatedDigest()
  })

  afterAll(async () => {
    if (state.root === '') return
    await rm(state.root, { recursive: true, force: true })
  })

  measured('to the local disk: spooled, then staged and moved into place', 'local', async () => {
    const meter = await startMeter()
    const { spool, blob } = await spoolGenerated(join(state.root, 'spool'), meter.sample)
    const staged = await localStageWrite(join(state.root, 'store'), 'exports/archive.bin', blob)
    await staged.commit()
    const created = await localUploadCreateOnly(
      join(state.root, 'store'),
      'exports/archive-copy.bin',
      blob,
      async () => true
    )
    await spool.discard()
    const peak = meter.stop()

    expect(peak).toBeLessThan(BOUND_BYTES)
    expect(created).toBe('written')
    const stored = join(state.root, 'store', 'exports', 'archive.bin')
    expect((await stat(stored)).size).toBe(FILE_BYTES)
    expect(await fileDigest(stored)).toBe(state.digest)
    expect(await fileDigest(join(state.root, 'store', 'exports', 'archive-copy.bin'))).toBe(
      state.digest
    )
  })

  measured('to S3: spooled, then sent as a stream the client reads in parts', 's3', async () => {
    const meter = await startMeter()
    const received: { digest: string; largest: number; bytes: number }[] = []
    // The double reads what the adapter hands its `write` as a stream, keeping none of it.
    const client = {
      write: async (_key: string, data: unknown) => {
        if (!(data instanceof Response) || data.body === null) {
          throw new TypeError('a spooled upload must reach the client as a stream')
        }
        received.push(await digestStream(data.body))
        meter.sample()
        return 0
      },
    } as unknown as Bun.S3Client
    const { spool, blob } = await spoolGenerated(join(state.root, 'spool'), meter.sample)
    await Effect.runPromise(
      s3Upload({ client, bucket: 'b', key: 'exports/archive.bin', content: blob, mimeType: 'x' })
    )
    await spool.discard()
    const peak = meter.stop()

    expect(peak).toBeLessThan(BOUND_BYTES)
    expect(received).toHaveLength(1)
    expect(received[0]?.bytes).toBe(FILE_BYTES)
    expect(received[0]?.digest).toBe(state.digest)
    expect(received[0]?.largest).toBeLessThan(BOUND_BYTES)
  })

  measured(
    'to S3 create-only: the conditional PUT streams the spooled file',
    's3-create-only',
    async () => {
      const meter = await startMeter()
      const sent: { digest: string; bytes: number }[] = []
      const client = {
        exists: async () => false,
        presign: () => 'https://store.invalid/exports/archive.bin',
      } as unknown as Bun.S3Client
      const { spool, blob } = await spoolGenerated(join(state.root, 'spool'), meter.sample)
      const outcome = await Effect.runPromise(
        s3UploadCreateOnly(
          {
            client,
            bucket: 'b',
            key: 'exports/archive.bin',
            content: blob,
            mimeType: 'x',
            recordSend: async () => true,
          },
          async (_url, init) => {
            if (!(init.body instanceof ReadableStream))
              throw new TypeError('the PUT must stream the spooled file')
            sent.push(await digestStream(init.body))
            return new Response(null, { status: 200 })
          }
        )
      )
      await spool.discard()
      const peak = meter.stop()

      expect(outcome).toBe('written')
      expect(peak).toBeLessThan(BOUND_BYTES)
      expect(sent[0]?.bytes).toBe(FILE_BYTES)
      expect(sent[0]?.digest).toBe(state.digest)
    }
  )
})

describe('the database provider holds a file once', () => {
  measured(
    'a spooled upload read for the database is held once, and the meter sees it',
    'database',
    async () => {
      const root = await mkdtemp(join(tmpdir(), 'sovrium-upload-held-'))
      try {
        const meter = await startMeter()
        const { spool, blob } = await spoolGenerated(root, meter.sample)
        const held = await contentBytes(blob)
        meter.sample()
        const peak = meter.stop()
        // The control: a file held whole is seen whole, so the bounds above are real.
        expect(peak).toBeGreaterThanOrEqual(FILE_BYTES)
        // Held once: never a second copy alongside it.
        expect(peak).toBeLessThan(2 * FILE_BYTES)
        expect(held.length).toBe(FILE_BYTES)
        await spool.discard()
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test.skipIf(measuredRoad !== undefined)(
    'bytes already in memory are handed on as they are, never copied',
    async () => {
      const bytes = new Uint8Array(1024).fill(7)
      expect(await contentBytes(bytes)).toBe(bytes)
    },
    TEST_TIMEOUT_MS
  )

  test.skipIf(measuredRoad !== undefined)(
    'a spooled upload is read once, and only as one value',
    async () => {
      const reads: string[] = []
      const payload = new Uint8Array(4096).fill(3)
      class CountingBlob extends Blob {
        override bytes() {
          reads.push('bytes')
          return super.bytes()
        }
        override arrayBuffer() {
          reads.push('arrayBuffer')
          return super.arrayBuffer()
        }
        override stream() {
          reads.push('stream')
          return super.stream()
        }
        override text() {
          reads.push('text')
          return super.text()
        }
      }
      const held = await contentBytes(new CountingBlob([payload]))
      expect(reads).toEqual(['bytes'])
      expect(held).toEqual(payload)
    },
    TEST_TIMEOUT_MS
  )
})
