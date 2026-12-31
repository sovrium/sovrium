# Storage Service - S3/Local/Bytea Adapters

## Overview

The storage service provides file storage abstraction with three backend adapters: S3-compatible object storage, local filesystem, and PostgreSQL bytea columns. It uses the port/adapter pattern with an Effect Context.Tag for dependency injection, enabling seamless switching between storage backends via environment variables.

**Packages**: `Bun.S3Client` (built into the runtime — no npm package), `sharp` (image transforms)
**Default Provider**: `local` (development), `s3` (production)

> The S3 adapter (`src/infrastructure/storage/s3-adapter.ts`) runs on Bun's native
> `Bun.S3Client`. `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` were
> production dependencies until the swap; the presigner is gone entirely and
> `@aws-sdk/client-s3` survives only as a **devDependency**, used by
> `specs/fixtures/storage.ts` and `specs/ci/setup-shared-containers.ts` for the
> bucket-level and batch operations Bun exposes no equivalent of
> (`CreateBucket`, `DeleteBucket`, `DeleteObjects`, `HeadObject`). Nothing under
> `src/` imports it, so the shipped binary no longer embeds the AWS SDK.
>
> Two call-shape traps, both measured against a request-recording endpoint
> rather than read off the types. `list` takes the bucket in its **second**
> argument; a `bucket` passed inside the first (`S3ListObjectsOptions`) argument
> is silently ignored and the client's DEFAULT bucket is listed instead. And
> `presign` is **synchronous** — the adapter's functions stay `async` only to
> keep the port's signatures stable.

## Configuration

### Environment Variables

| Variable                   | Required | Default     | Purpose                                    |
| -------------------------- | -------- | ----------- | ------------------------------------------ |
| `STORAGE_PROVIDER`         | No       | `local`     | Storage backend: `s3`, `local`, or `bytea` |
| `STORAGE_ENDPOINT`         | S3 only  | --          | S3-compatible endpoint URL                 |
| `STORAGE_BUCKET`           | S3 only  | --          | S3 bucket name                             |
| `STORAGE_REGION`           | S3 only  | `us-east-1` | AWS region                                 |
| `STORAGE_ACCESS_KEY`       | S3 only  | --          | S3 access key ID                           |
| `STORAGE_SECRET_KEY`       | S3 only  | --          | S3 secret access key                       |
| `STORAGE_FORCE_PATH_STYLE` | No       | `false`     | Use path-style URLs (required for MinIO)   |

### Configuration Files

| File                                                | Purpose          | Key Settings                           |
| --------------------------------------------------- | ---------------- | -------------------------------------- |
| `src/domain/models/process-env/storage/storage.ts`  | Domain model     | `StorageEnvSchema`: s3, local, bytea   |
| `src/application/ports/services/storage-service.ts` | Application port | `StorageService` Context.Tag interface |
| `src/application/ports/services/storage-service.ts` | Repository port  | Metadata + bytea persistence           |
| `src/infrastructure/storage/`                       | Implementations  | S3, local, bytea adapters              |

### Database Tables (system schema)

| Table                          | Purpose                                            |
| ------------------------------ | -------------------------------------------------- |
| `system.file_storage_metadata` | File metadata (name, size, MIME type, storage key) |
| `system.file_storage_bytea`    | Binary file data (bytea provider only)             |

### Provider Comparison

| Feature              | S3              | Local           | Bytea                       |
| -------------------- | --------------- | --------------- | --------------------------- |
| **Best for**         | Production      | Development     | Small files, simple deploys |
| **Scalability**      | Unlimited       | Disk-bound      | Database-bound              |
| **Presigned URLs**   | Yes             | No              | No                          |
| **Image transforms** | Yes (via sharp) | Yes (via sharp) | Yes (via sharp)             |
| **Backup**           | S3 versioning   | Filesystem      | PostgreSQL backup           |

## Usage

### Effect Service Usage

```typescript
import { Effect } from 'effect'
import { StorageService } from '@/application/ports/services/storage-service'

const program = Effect.gen(function* () {
  const storage = yield* StorageService

  // Upload a file
  const key = yield* storage.upload({
    filename: 'avatar.png',
    content: fileBuffer,
    contentType: 'image/png',
    path: 'avatars/',
  })

  // Generate a presigned URL (S3 only, others return direct path)
  const url = yield* storage.getPresignedUrl(key, { expiresIn: 3600 })

  // Download a file
  const file = yield* storage.download(key)

  // Delete a file
  yield* storage.delete(key)

  // List files by prefix
  const files = yield* storage.list('avatars/')
})
```

### Image Transform Pipeline

```typescript
import { Effect } from 'effect'
import { StorageService } from '@/application/ports/services/storage-service'

const uploadAvatar = (imageBuffer: Buffer) =>
  Effect.gen(function* () {
    const storage = yield* StorageService

    // Upload with automatic resize via sharp
    const key = yield* storage.upload({
      filename: 'avatar.png',
      content: imageBuffer,
      contentType: 'image/png',
      path: 'avatars/',
      transforms: {
        resize: { width: 256, height: 256, fit: 'cover' },
        format: 'webp',
        quality: 80,
      },
    })

    return key
  })
```

### Presentation Layer (Hono Route)

```typescript
import { Hono } from 'hono'
import { Effect } from 'effect'

app.post('/api/files/upload', async (c) => {
  const formData = await c.req.formData()
  const file = formData.get('file') as File

  const program = Effect.gen(function* () {
    const storage = yield* StorageService
    return yield* storage.upload({
      filename: file.name,
      content: Buffer.from(await file.arrayBuffer()),
      contentType: file.type,
    })
  }).pipe(Effect.provide(StorageServiceLive))

  const key = await Effect.runPromise(program)
  return c.json({ key }, 201)
})
```

## Integration

### Architecture Integration

| Layer              | Usage                   | Pattern                          |
| ------------------ | ----------------------- | -------------------------------- |
| **Domain**         | `StorageEnvSchema`      | Validates storage configuration  |
| **Application**    | `StorageService` port   | Effect Context.Tag interface     |
| **Infrastructure** | S3/local/bytea adapters | Implements `StorageService` port |
| **Presentation**   | Hono file upload routes | Consumes via `Effect.runPromise` |

### Better Auth Integration

Profile avatars and organization logos use the storage service:

```typescript
// Avatar upload in auth hooks
const program = Effect.gen(function* () {
  const storage = yield* StorageService
  const key = yield* storage.upload({
    filename: `avatar-${userId}.webp`,
    content: avatarBuffer,
    path: 'auth/avatars/',
    transforms: { resize: { width: 128, height: 128 }, format: 'webp' },
  })
  return key
})
```

## Testing

### E2E Tests with MinIO

MinIO provides an S3-compatible server for testing via testcontainers:

```typescript
// specs/fixtures/storage.ts
import { test as base } from '@playwright/test'

export const test = base.extend<{ storage: StorageTestHelper }>({
  storage: async ({}, use) => {
    // MinIO container started via testcontainers
    const helper = await StorageTestHelper.create()
    await use(helper)
    await helper.cleanup()
  },
})

// Usage in spec
test('upload file to S3', async ({ storage, request }) => {
  const response = await request.post('/api/files/upload', {
    multipart: {
      file: {
        name: 'test.png',
        mimeType: 'image/png',
        buffer: storage.createTestImage(),
      },
    },
  })

  expect(response.ok()).toBe(true)
  const { key } = await response.json()

  // Verify file exists in MinIO
  const exists = await storage.fileExists(key)
  expect(exists).toBe(true)
})
```

### Unit Tests

```typescript
import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { StorageService } from '@/application/ports/services/storage-service'

describe('StorageService', () => {
  const MockStorage = Layer.succeed(
    StorageService,
    StorageService.of({
      upload: () => Effect.succeed('mock-key'),
      download: () => Effect.succeed(Buffer.from('mock')),
      delete: () => Effect.succeed(undefined),
      list: () => Effect.succeed([]),
      getPresignedUrl: () => Effect.succeed('https://mock-url'),
    })
  )

  test('upload returns storage key', async () => {
    const program = Effect.gen(function* () {
      const storage = yield* StorageService
      return yield* storage.upload({
        filename: 'test.txt',
        content: Buffer.from('hello'),
        contentType: 'text/plain',
      })
    }).pipe(Effect.provide(MockStorage))

    const key = await Effect.runPromise(program)
    expect(key).toBe('mock-key')
  })
})
```

## References

- Bun S3 client: https://bun.sh/docs/api/s3
- AWS SDK v3 (devDependency — E2E fixtures only): https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/
- Sharp Image Processing: https://sharp.pixelplumbing.com/
- MinIO (S3-compatible testing): https://min.io/docs
- Effect Service Layer: `@docs/infrastructure/framework/effect.md`
- Database Schema: `@docs/infrastructure/database/drizzle.md`
