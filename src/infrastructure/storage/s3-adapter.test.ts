/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import * as adapter from './s3-adapter'
import * as bounded from './s3-bounded-download'
import * as listing from './s3-listing'
import type { S3StorageEnvConfig } from '@/domain/models/process-env/storage/storage'

const { createS3Client, s3GetSignedUrl } = adapter

/**
 * The adapter's calls run as Promises here, as a caller's fiber would run
 * them: `Effect.runPromise` rejects with the raw failure, so each assertion
 * reads the peer's own rejection exactly as the caller's mapping receives it.
 */
const s3Upload = (...args: Parameters<typeof adapter.s3Upload>) =>
  Effect.runPromise(adapter.s3Upload(...args))
const s3Delete = (...args: Parameters<typeof adapter.s3Delete>) =>
  Effect.runPromise(adapter.s3Delete(...args))
const s3List = (...args: Parameters<typeof listing.s3List>) =>
  Effect.runPromise(listing.s3List(...args))
const s3ListPage = (...args: Parameters<typeof listing.s3ListPage>) =>
  Effect.runPromise(listing.s3ListPage(...args))
const s3ValidateBucket = (...args: Parameters<typeof adapter.s3ValidateBucket>) =>
  Effect.runPromise(adapter.s3ValidateBucket(...args))
const s3DownloadWithin = (...args: Parameters<typeof bounded.s3DownloadWithin>) =>
  Effect.runPromise(bounded.s3DownloadWithin(...args))

/** The whole object at `key`: a bounded read under a cap no test object reaches. */
const s3Download = async (
  client: Parameters<typeof s3DownloadWithin>[0],
  bucket: string,
  key: string
): Promise<Uint8Array> => {
  const bytes = await s3DownloadWithin(client, bucket, key, Number.MAX_SAFE_INTEGER)
  if (bytes === undefined) throw new Error(`unexpected cap reached reading ${key}`)
  return bytes
}

/**
 * What this file pins: the observable behaviour of `s3-adapter.ts` over Bun's
 * native `Bun.S3Client`, whose client speaks `write/file/list/delete/presign`.
 * If one of these goes red, the adapter has changed observable behaviour and
 * the caller (`storage-service-live.ts`, the automation `file:*` actions, the
 * admin buckets dashboard, the quota check) changes with it.
 *
 * The seam. Every `s3*` function takes the client as its first parameter and
 * never constructs one, so a test can pass anything in. {@link FakeS3Store}
 * below implements the client shape the adapter uses over one in-memory object
 * map: `write`, `file(key).bytes()/.arrayBuffer()/.text()/.exists()/.delete()`,
 * `delete`/`unlink`, `exists`, `list`. Presigning is exercised against a REAL
 * client instead, because it is pure signing arithmetic with no network I/O —
 * so it is the one area where a fake would prove nothing.
 */

// ---------------------------------------------------------------------------
// Fake object store (dual-shape)
// ---------------------------------------------------------------------------

interface ListedEntry {
  readonly key: string
  /** Deliberately optional: Bun types `contents[].size` as `size?: number`. */
  readonly size?: number
}

interface ListRequest {
  readonly prefix?: string
  readonly continuationToken?: string
}

interface FakeS3StoreOptions {
  readonly bucket?: string
  /** `false` makes every operation on this bucket reject, as bad credentials would. */
  readonly accessible?: boolean
  /** Scripted pages, returned in order, each one truncated except the last. */
  readonly pages?: readonly (readonly ListedEntry[])[]
  /** Never stop paginating — used to prove the page ceiling actually bounds the walk. */
  readonly endlessPages?: boolean
  /** Always answer "truncated" with the same continuation token. */
  readonly stuckPages?: boolean
}

const toBytes = (data: unknown): Uint8Array => {
  if (data instanceof Uint8Array) return data
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  if (typeof data === 'string') return new TextEncoder().encode(data)
  throw new Error(`FakeS3Store: unsupported payload type ${typeof data}`)
}

const noSuchKey = (key: string): Error =>
  Object.assign(new Error(`The specified key does not exist: ${key}`), { name: 'NoSuchKey' })

class FakeS3Store {
  readonly bucket: string
  readonly listRequests: ListRequest[] = []
  /** Bytes handed out through `file(key).stream()`, all keys together. */
  streamedBytes = 0
  private readonly accessible: boolean
  private readonly objects = new Map<string, { content: Uint8Array; mimeType: string }>()
  private readonly pages?: readonly (readonly ListedEntry[])[]
  private readonly endlessPages: boolean
  private readonly stuckPages: boolean

  constructor(options: FakeS3StoreOptions = {}) {
    this.bucket = options.bucket ?? 'test-bucket'
    this.accessible = options.accessible ?? true
    this.pages = options.pages
    this.endlessPages = options.endlessPages ?? false
    this.stuckPages = options.stuckPages ?? false
  }

  /** Assertion helper — what the store actually holds, independent of shape. */
  read(key: string): { content: Uint8Array; mimeType: string } | undefined {
    return this.objects.get(key)
  }

  keys(): readonly string[] {
    return [...this.objects.keys()]
  }

  /**
   * Remove a key. Funnelled through one method so the single
   * `drizzle/enforce-delete-with-where` suppression lives here: `objects` is a
   * `Map`, not a Drizzle query builder, and `Map.delete` takes no `where`.
   */
  private drop(key: string): void {
    this.objects.delete(key)
  }

  private guard(bucket?: string): void {
    if (bucket !== undefined && bucket !== this.bucket) {
      throw Object.assign(new Error(`NoSuchBucket: ${bucket}`), { name: 'NoSuchBucket' })
    }
    if (!this.accessible) {
      throw Object.assign(new Error(`Access denied for bucket ${this.bucket}`), {
        name: 'AccessDenied',
      })
    }
  }

  private nextPage(request: ListRequest): {
    entries: readonly ListedEntry[]
    isTruncated: boolean
    nextToken?: string
  } {
    this.listRequests.push(request)

    if (this.stuckPages) {
      return { entries: [{ key: 'stuck/1.bin', size: 1 }], isTruncated: true, nextToken: 'p1' }
    }

    if (this.endlessPages) {
      const n = this.listRequests.length
      return {
        entries: [{ key: `endless/${n}.bin`, size: 1 }],
        isTruncated: true,
        nextToken: `p${n}`,
      }
    }

    if (this.pages) {
      const index = request.continuationToken ? Number(request.continuationToken.slice(1)) : 0
      const entries = this.pages[index] ?? []
      const isTruncated = index < this.pages.length - 1
      return {
        entries,
        isTruncated,
        ...(isTruncated ? { nextToken: `p${index + 1}` } : {}),
      }
    }

    const entries = [...this.objects.entries()]
      .filter(([key]) => !request.prefix || key.startsWith(request.prefix))
      .map(([key, value]) => ({ key, size: value.content.length }))
    return { entries, isTruncated: false }
  }

  // -- Bun.S3Client shape ---------------------------------------------------

  async write(key: string, data: unknown, options?: { bucket?: string; type?: string }) {
    this.guard(options?.bucket)
    // The adapter hands every write over as a stream it watches for progress.
    const content =
      data instanceof Response ? new Uint8Array(await data.arrayBuffer()) : toBytes(data)
    this.objects.set(key, { content, mimeType: options?.type ?? '' })
    return content.byteLength
  }

  file(key: string, options?: { bucket?: string }) {
    // Arrow functions, so `this` stays lexical and no alias is needed.
    const bytes = async (): Promise<Uint8Array> => {
      this.guard(options?.bucket)
      const found = this.objects.get(key)
      if (!found) throw noSuchKey(key)
      return found.content
    }
    return {
      bytes,
      stream: (): ReadableStream<Uint8Array> => {
        // Sixteen bytes a pull, counted, so a test can tell how much was read.
        const offset = { at: 0 }
        return new ReadableStream<Uint8Array>({
          pull: async (controller) => {
            const content = await bytes()
            const piece = content.subarray(offset.at, offset.at + 16)
            if (piece.length === 0) {
              controller.close()
              return
            }
            offset.at += piece.length
            this.streamedBytes += piece.length
            controller.enqueue(piece)
          },
        })
      },
      arrayBuffer: async (): Promise<ArrayBuffer> => {
        const content = await bytes()
        return content.buffer.slice(
          content.byteOffset,
          content.byteOffset + content.byteLength
        ) as ArrayBuffer
      },
      text: async (): Promise<string> => new TextDecoder().decode(await bytes()),
      exists: async (): Promise<boolean> => {
        this.guard(options?.bucket)
        return this.objects.has(key)
      },
      delete: async (): Promise<void> => {
        this.guard(options?.bucket)
        this.drop(key)
      },
    }
  }

  async delete(key: string, options?: { bucket?: string }): Promise<void> {
    this.guard(options?.bucket)
    this.drop(key)
  }

  async unlink(key: string, options?: { bucket?: string }): Promise<void> {
    return this.delete(key, options)
  }

  async exists(key: string, options?: { bucket?: string }): Promise<boolean> {
    this.guard(options?.bucket)
    return this.objects.has(key)
  }

  /**
   * `list` is the one operation whose bucket does NOT ride in the first
   * argument. `S3ListObjectsOptions` carries no `bucket` field, and a `bucket`
   * smuggled into it is silently ignored by the real client, which then lists
   * the client's DEFAULT bucket. Both positions are read here so the fake
   * cannot pass a call the real client would misroute.
   */
  async list(
    input?: { prefix?: string; maxKeys?: number; continuationToken?: string; bucket?: string },
    options?: { bucket?: string }
  ) {
    this.guard(input?.bucket ?? options?.bucket)
    const page = this.nextPage({
      prefix: input?.prefix,
      continuationToken: input?.continuationToken,
    })
    return {
      contents: page.entries.map((entry) => ({ key: entry.key, size: entry.size })),
      keyCount: page.entries.length,
      isTruncated: page.isTruncated,
      nextContinuationToken: page.nextToken,
      name: this.bucket,
    }
  }
}

/**
 * The adapter's client parameter, derived from the adapter itself rather than
 * named.
 */
type AdapterClient = Parameters<typeof s3DownloadWithin>[0]

const asClient = (store: FakeS3Store): AdapterClient => store as unknown as AdapterClient

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)
const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

const BUCKET = 'test-bucket'

// ---------------------------------------------------------------------------
// Object round-trip
// ---------------------------------------------------------------------------

describe('s3 adapter — object round-trip', () => {
  test('stores the content and the declared mime type under the given key', async () => {
    const store = new FakeS3Store()

    await s3Upload({
      client: asClient(store),
      bucket: BUCKET,
      key: 'reports/q3.txt',
      content: encode('Quarterly report contents'),
      mimeType: 'text/plain',
    })

    const stored = store.read('reports/q3.txt')
    expect(stored).toBeDefined()
    expect(decode(stored!.content)).toBe('Quarterly report contents')
    expect(stored!.mimeType).toBe('text/plain')
  })

  test('reads back the exact bytes that were uploaded', async () => {
    const store = new FakeS3Store()
    // Non-UTF8 bytes: a round-trip that silently goes through a string would
    // mangle these, and an attachment is arbitrary binary.
    const content = new Uint8Array([0x00, 0xff, 0x10, 0x80, 0x7f])

    await s3Upload({
      client: asClient(store),
      bucket: BUCKET,
      key: 'binary/blob.bin',
      content,
      mimeType: 'application/octet-stream',
    })
    const downloaded = await s3Download(asClient(store), BUCKET, 'binary/blob.bin')

    expect([...downloaded]).toEqual([...content])
  })

  test('a bounded read answers the bytes of an object within the cap', async () => {
    const store = new FakeS3Store()
    const content = encode('a short receipt')
    await s3Upload({ client: asClient(store), bucket: BUCKET, key: 'r.txt', content, mimeType: '' })
    const read = await s3DownloadWithin(asClient(store), BUCKET, 'r.txt', content.length)
    expect(read === undefined ? undefined : decode(read)).toBe('a short receipt')
  })

  test('a bounded read stops streaming an object past the cap', async () => {
    const store = new FakeS3Store()
    const content = new Uint8Array(64 * 1024).fill(1)
    await s3Upload({
      client: asClient(store),
      bucket: BUCKET,
      key: 'big.bin',
      content,
      mimeType: '',
    })
    expect(await s3DownloadWithin(asClient(store), BUCKET, 'big.bin', 100)).toBeUndefined()
    // What was streamed is the cap and the pieces queued ahead, never the object.
    expect(store.streamedBytes).toBeLessThan(1024)
  })

  test('a bounded read rejects for a key the store does not hold', async () => {
    const store = new FakeS3Store()
    await expect(s3DownloadWithin(asClient(store), BUCKET, 'missing.bin', 10)).rejects.toThrow()
  })

  test('rejects when downloading a key the store does not hold', async () => {
    const store = new FakeS3Store()

    // The rejection is what `storage-service-live` maps to `StorageError`, and
    // in turn what makes an absent file answer 404 instead of an empty body.
    await expect(s3Download(asClient(store), BUCKET, 'missing/file.txt')).rejects.toThrow()
  })

  test('deletes a key so a subsequent download rejects', async () => {
    const store = new FakeS3Store()
    await s3Upload({
      client: asClient(store),
      bucket: BUCKET,
      key: 'temp/scratch.txt',
      content: encode('disposable'),
      mimeType: 'text/plain',
    })

    await s3Delete(asClient(store), BUCKET, 'temp/scratch.txt')

    expect(store.keys()).not.toContain('temp/scratch.txt')
    await expect(s3Download(asClient(store), BUCKET, 'temp/scratch.txt')).rejects.toThrow()
  })

  test('deleting the bytes of an object erasure already uncatalogued removes them, and a second delete is not a failure', async () => {
    // Erasure deletes the catalog row inside its transaction and the bytes
    // after the commit, by key alone: the store must not need the row.
    const store = new FakeS3Store()
    await s3Upload({
      client: asClient(store),
      bucket: BUCKET,
      key: 'intake/mia/passport-scan.pdf',
      content: encode('scan'),
      mimeType: 'application/pdf',
    })

    await s3Delete(asClient(store), BUCKET, 'intake/mia/passport-scan.pdf')
    await expect(
      s3Delete(asClient(store), BUCKET, 'intake/mia/passport-scan.pdf')
    ).resolves.toBeUndefined()

    expect(store.keys()).not.toContain('intake/mia/passport-scan.pdf')
  })
})

// ---------------------------------------------------------------------------
// Listing and pagination
// ---------------------------------------------------------------------------

/** A store whose every page is truncated, holds one key, and hands back `tokens` in turn. */
const cyclingStore = (tokens: readonly string[]) => {
  const asked: (string | undefined)[] = []
  const client = asClient({
    list: async (input: { readonly continuationToken?: string }) => {
      asked.push(input.continuationToken)
      const n = asked.length
      return {
        contents: [{ key: `cycle/${n}.txt`, size: 1 }],
        isTruncated: true,
        nextContinuationToken: tokens[(n - 1) % tokens.length],
      }
    },
  } as unknown as FakeS3Store)
  return { client, asked }
}

describe('s3 adapter — listing and pagination', () => {
  test('returns every key across three pages by following the continuation token', async () => {
    const store = new FakeS3Store({
      pages: [
        [
          { key: 'uploads/a.txt', size: 1 },
          { key: 'uploads/b.txt', size: 2 },
        ],
        [{ key: 'uploads/c.txt', size: 3 }],
        [
          { key: 'uploads/d.txt', size: 4 },
          { key: 'uploads/e.txt', size: 5 },
        ],
      ],
    })

    const listed = await s3List(asClient(store), BUCKET, 'uploads/')

    // A single-page reader would answer only the first two keys and claim the
    // listing was complete; the continuation walk, bounded by `MAX_LIST_PAGES`,
    // reads them all.
    expect(listed.keys).toEqual([
      'uploads/a.txt',
      'uploads/b.txt',
      'uploads/c.txt',
      'uploads/d.txt',
      'uploads/e.txt',
    ])
    expect(listed.truncated).toBe(false)
    expect(store.listRequests).toHaveLength(3)
    expect(store.listRequests[1]?.continuationToken).toBeTruthy()
  })

  test('lists only the keys under the requested prefix', async () => {
    const store = new FakeS3Store()
    for (const key of ['invoices/2026.pdf', 'invoices/2025.pdf', 'avatars/alice.png']) {
      await s3Upload({
        client: asClient(store),
        bucket: BUCKET,
        key,
        content: encode(key),
        mimeType: 'application/octet-stream',
      })
    }

    const listed = await s3List(asClient(store), BUCKET, 'invoices/')

    expect([...listed.keys].sort()).toEqual(['invoices/2025.pdf', 'invoices/2026.pdf'])
    expect(listed.keys).not.toContain('avatars/alice.png')
  })

  test('lists every key when the prefix is empty', async () => {
    const store = new FakeS3Store()
    for (const key of ['invoices/2026.pdf', 'avatars/alice.png']) {
      await s3Upload({
        client: asClient(store),
        bucket: BUCKET,
        key,
        content: encode(key),
        mimeType: 'application/octet-stream',
      })
    }

    const listed = await s3List(asClient(store), BUCKET, '')

    expect([...listed.keys].sort()).toEqual(['avatars/alice.png', 'invoices/2026.pdf'])
  })

  test('reports an empty listing rather than failing when the bucket holds nothing', async () => {
    const store = new FakeS3Store()

    const listed = await s3List(asClient(store), BUCKET, 'nothing/')

    expect(listed.keys).toEqual([])
    expect(listed.truncated).toBe(false)
  })

  test('walks past a hundred pages: every key, never truncated', async () => {
    // A listing is filtered after it is read, so a ceiling before the filter
    // could hide the keys that sort after the ones it keeps. 101 truncated
    // pages, the last one closing the walk, must all be read.
    const pages = Array.from({ length: 101 }, (_, n) => [
      { key: `exports/${String(n).padStart(3, '0')}.txt`, size: 1 },
    ])
    const store = new FakeS3Store({ pages })

    const listed = await s3List(asClient(store), BUCKET, 'exports/')

    expect(listed.truncated).toBe(false)
    expect(listed.keys).toHaveLength(101)
    expect(listed.keys.at(-1)).toBe('exports/100.txt')
    expect(store.listRequests).toHaveLength(101)
  })

  test('reads a listing of 200 pages whole and in order', async () => {
    const pages = Array.from({ length: 200 }, (_, n) =>
      Array.from({ length: 5 }, (_, i) => ({
        key: `archive/${String(n * 5 + i).padStart(4, '0')}.txt`,
        size: 1,
      }))
    )
    const store = new FakeS3Store({ pages })

    const listed = await s3List(asClient(store), BUCKET, 'archive/')

    expect(listed.keys).toEqual(pages.flat().map((entry) => entry.key))
    expect(store.listRequests).toHaveLength(200)
  })

  test('reads one page after a key, and names the key the next page starts after', async () => {
    const asked: unknown[] = []
    const keys = ['a/1', 'a/2', 'a/3', 'a/4']
    const client = asClient({
      list: async (input: { readonly startAfter?: string; readonly maxKeys?: number }) => {
        asked.push(input)
        const rest = keys.filter((key) => input.startAfter === undefined || key > input.startAfter)
        const page = rest.slice(0, input.maxKeys)
        return { contents: page.map((key) => ({ key })), isTruncated: rest.length > page.length }
      },
    } as unknown as FakeS3Store)

    const first = await s3ListPage(client, BUCKET, { prefix: 'a/', after: undefined, size: 2 })
    const last = await s3ListPage(client, BUCKET, { prefix: 'a/', after: first.after, size: 2 })

    expect(first).toEqual({ keys: ['a/1', 'a/2'], after: 'a/2' })
    expect(last).toEqual({ keys: ['a/3', 'a/4'], after: undefined })
    expect(asked).toEqual([
      { prefix: 'a/', maxKeys: 2 },
      { prefix: 'a/', maxKeys: 2, startAfter: 'a/2' },
    ])
  })

  test('follows an empty truncated page to the keys after it', async () => {
    const asked: unknown[] = []
    const answers = [
      { contents: [], isTruncated: true, nextContinuationToken: 't1' },
      { contents: [{ key: 'a/1' }, { key: 'a/2' }], isTruncated: false },
    ]
    const client = asClient({
      list: async (input: unknown) => {
        asked.push(input)
        return answers[asked.length - 1]
      },
    } as unknown as FakeS3Store)

    const page = await s3ListPage(client, BUCKET, { prefix: 'a/', after: 'a/0', size: 2 })

    expect(page).toEqual({ keys: ['a/1', 'a/2'], after: undefined })
    expect(asked).toEqual([
      { prefix: 'a/', maxKeys: 2, startAfter: 'a/0' },
      { prefix: 'a/', maxKeys: 2, continuationToken: 't1' },
    ])
  })

  test('fails a page when the store repeats the token of an empty truncated page', async () => {
    const client = asClient({
      list: async () => ({ contents: [], isTruncated: true, nextContinuationToken: 't1' }),
    } as unknown as FakeS3Store)

    await expect(
      s3ListPage(client, BUCKET, { prefix: 'a/', after: undefined, size: 2 })
    ).rejects.toThrow('repeated its page token')
  })

  test('fails a page when the store cycles back to a token it already gave', async () => {
    let calls = 0
    const client = asClient({
      list: async () => {
        calls += 1
        return { contents: [], isTruncated: true, nextContinuationToken: calls % 2 ? 't1' : 't2' }
      },
    } as unknown as FakeS3Store)

    await expect(
      s3ListPage(client, BUCKET, { prefix: 'a/', after: undefined, size: 2 })
    ).rejects.toThrow('repeated its page token')
    expect(calls).toBe(3)
  })

  test('fails a page when the store answers empty truncated pages without end', async () => {
    let calls = 0
    const client = asClient({
      list: async () => {
        calls += 1
        return { contents: [], isTruncated: true, nextContinuationToken: `t${calls}` }
      },
    } as unknown as FakeS3Store)

    await expect(
      s3ListPage(client, BUCKET, { prefix: 'a/', after: undefined, size: 2 })
    ).rejects.toThrow('empty pages')
    expect(calls).toBe(100)
  })

  test('fails, rather than reading forever, when the store repeats its page token', async () => {
    const store = new FakeS3Store({ stuckPages: true })

    await expect(s3List(asClient(store), BUCKET, 'stuck/')).rejects.toThrow(
      'repeated its page token'
    )
    expect(store.listRequests).toHaveLength(2)
  })

  test('fails when the store cycles back to a token two pages back (t1, t2, t1)', async () => {
    const { client, asked } = cyclingStore(['t1', 't2'])

    await expect(s3List(client, BUCKET, 'cycle/')).rejects.toThrow('repeated its page token')
    expect(asked).toEqual([undefined, 't1', 't2'])
  })

  test('fails when the store cycles through three tokens', async () => {
    const { client, asked } = cyclingStore(['t1', 't2', 't3'])

    await expect(s3List(client, BUCKET, 'cycle/')).rejects.toThrow('repeated its page token')
    expect(asked).toHaveLength(4)
  })

  test('keeps walking while every token is new', async () => {
    const answers = ['t1', 't2', 't3', undefined]
    let calls = 0
    const client = asClient({
      list: async () => {
        const next = answers[calls]
        calls += 1
        return {
          contents: [{ key: `walk/${calls}.txt`, size: 1 }],
          isTruncated: next !== undefined,
          ...(next ? { nextContinuationToken: next } : {}),
        }
      },
    } as unknown as FakeS3Store)

    const listed = await s3List(client, BUCKET, 'walk/')

    expect(listed.keys).toEqual(['walk/1.txt', 'walk/2.txt', 'walk/3.txt', 'walk/4.txt'])
    expect(listed.truncated).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Bucket validation (startup gate)
// ---------------------------------------------------------------------------

describe('s3 adapter — bucket validation', () => {
  test('resolves for a bucket the credentials can reach', async () => {
    const store = new FakeS3Store({ accessible: true })

    await expect(s3ValidateBucket(asClient(store), BUCKET)).resolves.toBeUndefined()
  })

  test('rejects for a bucket the credentials cannot reach', async () => {
    // The probe is a bounded `list` (Bun exposes no bucket-level HEAD). What
    // must not change is that an unreachable bucket fails the BOOT rather than
    // surfacing on the first upload.
    const store = new FakeS3Store({ accessible: false })

    await expect(s3ValidateBucket(asClient(store), BUCKET)).rejects.toThrow()
  })

  test('rejects when the configured bucket does not exist', async () => {
    const store = new FakeS3Store({ bucket: 'the-real-bucket' })

    await expect(s3ValidateBucket(asClient(store), 'a-bucket-that-is-not-there')).rejects.toThrow()
  })
})

// ---------------------------------------------------------------------------
// Presigned URLs (real client — signing is pure arithmetic, no network)
// ---------------------------------------------------------------------------

const presignConfig: S3StorageEnvConfig = {
  provider: 's3',
  endpoint: 'http://127.0.0.1:9000',
  bucket: 'my-bucket',
  region: 'us-east-1',
  accessKeyId: 'minioadmin',
  secretAccessKey: 'minioadmin',
  forcePathStyle: true,
}

describe('s3 adapter — presigned URLs', () => {
  test('signs a path-style download URL carrying the bucket and the key', async () => {
    const client = createS3Client(presignConfig)

    const url = await s3GetSignedUrl(client, 'my-bucket', 'docs/report.txt', 900)

    // Path style is what MinIO and most self-hosted S3 gateways require, and
    // `STORAGE_S3_FORCE_PATH_STYLE=true` is the documented switch for it.
    expect(url).toContain('http://127.0.0.1:9000/my-bucket/docs/report.txt')
    expect(url).toContain('X-Amz-Algorithm=AWS4-HMAC-SHA256')
    expect(url).toContain('X-Amz-Signature=')
  })

  test('binds the requested lifetime into the signature as X-Amz-Expires', async () => {
    const client = createS3Client(presignConfig)

    const url = await s3GetSignedUrl(client, 'my-bucket', 'docs/report.txt', 900)

    // `file.signUrl`'s `expiresIn` is only meaningful if it reaches the URL —
    // a signer that ignored it would hand out links with the default lifetime.
    expect(new URL(url).searchParams.get('X-Amz-Expires')).toBe('900')
  })
})

// ---------------------------------------------------------------------------
// Key spelling
// ---------------------------------------------------------------------------

describe('s3 adapter — a key names exactly one object', () => {
  // Bun's client trims a leading or trailing `/` and turns `\` into `/` before
  // it signs, and some S3-compatible stores interpret dot segments. A key is
  // accepted only when it reaches the store spelled as the catalog spells it.
  const nonCanonical = [
    'victim.txt/',
    '/victim.txt',
    'folder\\victim.txt',
    'folder/../victim.txt',
    'folder/./victim.txt',
    'folder//victim.txt',
    '',
  ]

  test.each(nonCanonical)('refuses to write %j', async (key) => {
    const store = new FakeS3Store()
    await expect(
      s3Upload({
        client: asClient(store),
        bucket: BUCKET,
        key,
        content: encode('overwritten'),
        mimeType: 'text/plain',
      })
    ).rejects.toThrow('does not name exactly one stored object')
    expect(store.read(key)).toBeUndefined()
  })

  test.each(nonCanonical)('refuses to read, delete or sign %j', async (key) => {
    const store = new FakeS3Store()
    await expect(s3Download(asClient(store), BUCKET, key)).rejects.toThrow(
      'does not name exactly one stored object'
    )
    await expect(s3Delete(asClient(store), BUCKET, key)).rejects.toThrow(
      'does not name exactly one stored object'
    )
    await expect(s3GetSignedUrl(asClient(store), BUCKET, key, 60)).rejects.toThrow(
      'does not name exactly one stored object'
    )
  })
})
