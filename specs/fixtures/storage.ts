/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  DeleteBucketCommand,
  ListObjectsV2Command,
  CreateBucketCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3'
import { describeUnparsableS3Answer } from './s3-unparsable-answer'

/**
 * Storage Test Helper for E2E Testing
 *
 * Provides utilities to interact with a MinIO S3-compatible storage server.
 * MinIO runs as a Docker container started in global-setup.ts.
 *
 * Each test gets isolation via a unique prefix (like Mailpit's testId pattern).
 *
 * @example
 * ```typescript
 * const storage = new StorageTestHelper({ testId: 'test123' })
 *
 * // Upload a file
 * await storage.uploadFile('avatar.png', pngBuffer, 'image/png')
 *
 * // Verify it exists
 * await storage.assertFileExists('avatar.png')
 *
 * // Download and verify content
 * const file = await storage.getFile('avatar.png')
 * expect(file.mimeType).toBe('image/png')
 *
 * // List files
 * const files = await storage.listFiles()
 * expect(files).toHaveLength(1)
 * ```
 */
/**
 * Records the storage-catalog row a real upload would have created, so a
 * seeded object is bound to a bucket the way an API-uploaded one is.
 */
export type CatalogRowWriter = (row: {
  readonly key: string
  readonly mimeType: string
  readonly size: number
  readonly bucket: string
}) => Promise<void>

export class StorageTestHelper {
  private readonly client: S3Client
  private readonly recordCatalogRow?: CatalogRowWriter
  /** Per-test dedicated bucket name (e.g. "test-s1a2b3"). */
  readonly bucket: string
  private readonly endpoint: string
  /** Unique test ID — also used as the bucket name suffix. */
  readonly testId: string

  constructor(options?: {
    endpoint?: string
    bucket?: string
    accessKey?: string
    secretKey?: string
    testId?: string
    recordCatalogRow?: CatalogRowWriter
  }) {
    this.recordCatalogRow = options?.recordCatalogRow
    this.endpoint = options?.endpoint ?? `http://127.0.0.1:${process.env.MINIO_PORT ?? '9000'}`
    this.testId = options?.testId ?? generateStorageTestId()
    // Bucket-per-test isolation, mirroring the Postgres template-clone pattern.
    // Each test gets a dedicated bucket on shared MinIO; no path-prefix needed.
    this.bucket = options?.bucket ?? `test-${this.testId}`

    this.client = new S3Client({
      endpoint: this.endpoint,
      region: 'us-east-1',
      credentials: {
        accessKeyId: options?.accessKey ?? 'minioadmin',
        secretAccessKey: options?.secretKey ?? 'minioadmin',
      },
      forcePathStyle: true,
    })
    // An answer the client cannot parse says which request it was and what came back
    // (an `@aws-sdk` XML parse error alone carries only node_modules frames).
    const endpoint = this.endpoint
    this.client.middlewareStack.add(
      (next, context) => async (args) => {
        try {
          return await next(args)
        } catch (error) {
          throw describeUnparsableS3Answer(error, { commandName: context.commandName, endpoint })
        }
      },
      { step: 'deserialize', name: 'sovriumDescribeUnparsableAnswer', priority: 'high' }
    )
  }

  /**
   * Create the per-test bucket. Idempotent — safe to call when the bucket
   * already exists (e.g., from a previous failed run).
   */
  async setup(): Promise<void> {
    try {
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }))
    } catch (error) {
      // Bucket already exists — fine, we'll reuse it.
      const code = (error as { name?: string }).name
      if (code !== 'BucketAlreadyOwnedByYou' && code !== 'BucketAlreadyExists') throw error
    }
  }

  /**
   * Delete every object then the bucket itself. Tolerates absent buckets so
   * teardown is safe after a failed setup.
   */
  async teardown(): Promise<void> {
    try {
      // Sweep all objects (paginated) then drop the bucket.
      let continuationToken: string | undefined = undefined
      let list: any
      do {
        list = await this.client.send(
          new ListObjectsV2Command({
            Bucket: this.bucket,
            ContinuationToken: continuationToken,
          })
        )
        const contents: ReadonlyArray<{ Key?: string }> = list.Contents ?? []
        const objects = contents.map((o) => ({ Key: o.Key! }))
        if (objects.length > 0) {
          await this.client.send(
            new DeleteObjectsCommand({
              Bucket: this.bucket,
              Delete: { Objects: objects, Quiet: true },
            })
          )
        }
        continuationToken = list.IsTruncated ? list.NextContinuationToken : undefined
      } while (continuationToken)

      await this.client.send(new DeleteBucketCommand({ Bucket: this.bucket }))
    } catch (error) {
      const code = (error as { name?: string }).name
      // NoSuchBucket means setup failed or teardown ran twice — both benign.
      if (code !== 'NoSuchBucket') {
        // Don't throw from teardown — we don't want cleanup errors to mask test failures.
        console.warn(`[storage-fixture] teardown of ${this.bucket} failed:`, error)
      }
    }
  }

  /**
   * Get the object key as-is. The bucket itself provides isolation, so no
   * additional prefixing is needed.
   */
  private prefixedKey(key: string): string {
    return key
  }

  /**
   * Upload a file to the test storage.
   *
   * @param key - File key (path within test prefix)
   * @param content - File content as Buffer or string
   * @param mimeType - MIME type of the file
   */
  async uploadFile(
    key: string,
    content: Buffer | string,
    mimeType: string,
    bucket?: string
  ): Promise<void> {
    const body = typeof content === 'string' ? Buffer.from(content) : content
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: this.prefixedKey(key),
        Body: body,
        ContentType: mimeType,
      })
    )
    // Writing the object alone reproduces an out-of-band write: bytes in the
    // store with no catalog row, which the server refuses to serve because it
    // cannot tell which bucket owns them. Naming a bucket here records the
    // binding a real upload would have written, so the seed behaves like one.
    if (bucket !== undefined && this.recordCatalogRow) {
      await this.recordCatalogRow({ key, mimeType, size: body.byteLength, bucket })
    }
  }

  /**
   * Download a file from the test storage.
   *
   * @param key - File key (path within test prefix)
   * @returns File content and MIME type
   */
  async getFile(key: string): Promise<{ content: Buffer; mimeType: string }> {
    const result = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: this.prefixedKey(key),
      })
    )

    const body = result.Body
    if (!body) throw new Error(`File not found: ${key}`)

    const chunks: Uint8Array[] = []
    // @ts-expect-error -- AWS SDK body is AsyncIterable in Node.js
    for await (const chunk of body) {
      chunks.push(chunk)
    }

    return {
      content: Buffer.concat(chunks),
      mimeType: result.ContentType ?? 'application/octet-stream',
    }
  }

  /**
   * Delete a file from the test storage.
   */
  async deleteFile(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: this.prefixedKey(key),
      })
    )
  }

  /**
   * List all files in the test prefix.
   */
  async listFiles(prefix?: string): Promise<readonly StorageFileInfo[]> {
    const result = await this.client.send(
      new ListObjectsV2Command({
        Bucket: this.bucket,
        ...(prefix ? { Prefix: prefix } : {}),
      })
    )

    return (result.Contents ?? []).map((obj) => ({
      key: obj.Key ?? '',
      size: obj.Size ?? 0,
      lastModified: obj.LastModified ?? new Date(),
    }))
  }

  /**
   * Assert that a file exists in the test storage.
   */
  async assertFileExists(key: string): Promise<void> {
    try {
      await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: this.prefixedKey(key),
        })
      )
    } catch {
      throw new Error(`Expected file "${key}" to exist in bucket "${this.bucket}"`)
    }
  }

  /**
   * Assert that a file does NOT exist in the test storage.
   */
  async assertFileNotExists(key: string): Promise<void> {
    try {
      await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: this.prefixedKey(key),
        })
      )
      throw new Error(`Expected file "${key}" to NOT exist in bucket "${this.bucket}"`)
    } catch (error) {
      if (error instanceof Error && error.message.includes('NOT exist')) throw error
      // File not found — this is expected
    }
  }

  /**
   * Get the direct URL for a file (for assertion or browser testing).
   */
  getFileUrl(key: string): string {
    return `${this.endpoint}/${this.bucket}/${this.prefixedKey(key)}`
  }

  /**
   * Env vars to configure the Sovrium server under test to use this fixture's
   * bucket. Uses the canonical `STORAGE_S3_*` names.
   */
  getEnv() {
    return {
      STORAGE_PROVIDER: 's3',
      STORAGE_S3_ENDPOINT: this.endpoint,
      STORAGE_S3_BUCKET: this.bucket,
      STORAGE_S3_REGION: 'us-east-1',
      STORAGE_S3_ACCESS_KEY_ID: 'minioadmin',
      STORAGE_S3_SECRET_ACCESS_KEY: 'minioadmin',
      STORAGE_S3_FORCE_PATH_STYLE: 'true',
    }
  }
}

// ============================================================================
// Types
// ============================================================================

export interface StorageFileInfo {
  readonly key: string
  readonly size: number
  readonly lastModified: Date
}

// ============================================================================
// Helpers
// ============================================================================

export function generateStorageTestId(): string {
  const timestamp = Date.now().toString(36)
  const random = Math.random().toString(36).substring(2, 8)
  return `s${timestamp}${random}`
}

// ============================================================================
// Global MinIO lifecycle (called from global-setup.ts)
// ============================================================================

/**
 * The S3-compatible server image every E2E storage test runs against — the ONE
 * place it is named. `specs/ci/setup-shared-containers.ts` (CI) imports it, and
 * `startGlobalMinio` below (local testcontainers fallback) uses it.
 *
 * Pinned to a dated release, NEVER a floating tag: a freshly-pulled newer build can
 * change startup timing or the `/minio/health/live` endpoint and silently break the
 * readiness probe. Bump deliberately and verify in CI.
 *
 * Publisher: `pgsty/minio` is a community-maintained fork of the MinIO server (same
 * `minio server` entrypoint, same S3 API and health endpoints). The upstream
 * `minio/minio` Docker Hub repository no longer exists. Multi-arch index digest at pin
 * time, for provenance:
 * sha256:b6bfe7239bfc83fb90d31612d9704d86039dd714f7904b3f1ad68f211e602372
 */
export const MINIO_IMAGE = 'pgsty/minio:RELEASE.2026-08-04T00-00-00Z'

/** The port of the MinIO this run attached to, once attached. */
let minioPort: number | null = null

/**
 * Attach this run to the machine's ONE local MinIO, starting it if none is up.
 *
 * The container is REUSED across runs and worktrees (`.withReuse()`: testcontainers
 * finds it by a hash of its create options, and starts it again if it was stopped), the
 * pattern Mailpit already follows by name and CI follows with its shared container. A
 * container per run, stopped by the global teardown, would leak every time a run is
 * killed or hangs, since the teardown never runs then, and leaked containers starve the
 * Docker VM.
 *
 * Sharing is safe because no spec reads a bucket it did not create: every
 * `StorageTestHelper` works in its own bucket, `test-<timestamp><random>`, and
 * deletes it at teardown; the `test` bucket created below is only made to exist.
 * Two runs starting at the same instant can still each create a container (the
 * reuse lock is per process); the next run reuses one of them.
 */
export async function startGlobalMinio(): Promise<{ port: number }> {
  if (minioPort !== null) return { port: minioPort }

  const { GenericContainer } = await import('testcontainers')

  // Keep these options stable: the reuse hash is computed from them, so any
  // change here starts one new shared container and leaves the old one idle.
  const container = await new GenericContainer(MINIO_IMAGE)
    .withExposedPorts(9000, 9001)
    .withCommand(['server', '/data', '--console-address', ':9001'])
    .withEnvironment({
      MINIO_ROOT_USER: 'minioadmin',
      MINIO_ROOT_PASSWORD: 'minioadmin',
    })
    .withReuse()
    .start()

  const port = container.getMappedPort(9000)
  minioPort = port

  // Create the test bucket
  const client = new S3Client({
    endpoint: `http://127.0.0.1:${port}`,
    region: 'us-east-1',
    credentials: { accessKeyId: 'minioadmin', secretAccessKey: 'minioadmin' },
    forcePathStyle: true,
  })

  try {
    await client.send(new CreateBucketCommand({ Bucket: 'test' }))
  } catch {
    // Bucket may already exist
  }

  return { port }
}

/**
 * Detach this run from the shared MinIO. The container is NOT stopped: a
 * concurrent run in another worktree may be using it, and the next run reuses
 * it. Each spec's own bucket was already deleted by its helper.
 */
export function stopGlobalMinio(): Promise<void> {
  minioPort = null
  return Promise.resolve()
}
