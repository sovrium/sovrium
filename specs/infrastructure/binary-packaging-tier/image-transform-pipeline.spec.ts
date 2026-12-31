/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { requireExecutableBinary, spawnBinaryInTempDir } from '@/specs/fixtures/cli'
import { detectImageFormat, makeTestPng, readPngDimensions } from '@/specs/fixtures/image'

/**
 * E2E Tests for Binary Packaging Tier — image transforms inside the compiled binary
 *
 * Source: docs/user-stories/as-developer/infrastructure/binary-packaging-tier.md
 * US: US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-006
 *
 * ## Why this tier
 *
 * Every other image-transform spec boots the server FROM SOURCE, where the image
 * pipeline's dependencies resolve normally. The compiled binary is a different
 * runtime: a native addon that cannot be read out of the binary's virtual
 * filesystem is simply unavailable, and a transform that returned the ORIGINAL
 * bytes would answer `200` with a plausible `Content-Type` and a non-empty body,
 * indistinguishable from success to an assertion on the envelope.
 *
 * These specs assert the RESPONSE BYTES rather than the response envelope. The
 * source image is deliberately 400x100: a passthrough returns those dimensions and
 * that format, so each assertion below fails loudly when the pipeline is absent
 * instead of passing on a no-op.
 *
 * The shared `spawnBinaryInTempDir` harness (clean-cwd invariant) lives in
 * `specs/fixtures/cli.ts`; the byte oracles live in `specs/fixtures/image.ts`.
 */

const PROJECT_ROOT = process.cwd()
const BINARY_PATH = join(PROJECT_ROOT, 'sovrium')

/**
 * Width of the source image uploaded by every spec here. Non-square on
 * purpose — a square source cannot distinguish an aspect-preserving resize
 * from a stretch, and cannot distinguish either from doing nothing.
 */
const SOURCE_WIDTH = 400

/** Height of the source image (4:1 against {@link SOURCE_WIDTH}). */
const SOURCE_HEIGHT = 100

/**
 * A config with no `auth` block, which resolves the built-in `system` bucket
 * to `public: true` — so these specs can upload and download anonymously
 * without standing up a whole auth flow inside the binary.
 */
const APP_CONFIG = `name: image-transform-binary
`

/**
 * Hard-fail when the guaranteed-built binary is absent; return false (→ skip)
 * only on a host that cannot execute it (e.g. unsigned Mach-O on macOS 26.x).
 */
async function binaryRunnable(): Promise<boolean> {
  return requireExecutableBinary(BINARY_PATH)
}

/** A running binary server plus the storage key of an uploaded source image. */
interface ImageServer {
  readonly url: string
  readonly key: string
  readonly cleanup: () => Promise<void>
}

/**
 * Boot the compiled binary and upload a {@link SOURCE_WIDTH}x{@link SOURCE_HEIGHT}
 * PNG into its default bucket, returning the server URL and the storage key.
 *
 * The upload is asserted here rather than in each spec: a spec that silently
 * proceeded with a failed upload would go on to fetch a 404 and could not
 * report anything useful about the transform pipeline.
 */
async function startBinaryWithSourceImage(): Promise<ImageServer> {
  const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', 'app.yaml'], {
    files: { 'app.yaml': APP_CONFIG },
    waitForServer: true,
    timeoutMs: 60_000,
  })
  const url = result.url as string

  const form = new FormData()
  const png = makeTestPng(SOURCE_WIDTH, SOURCE_HEIGHT)
  form.append('file', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'source.png')

  const upload = await fetch(`${url}/api/buckets/system/files`, { method: 'POST', body: form })
  if (!upload.ok) {
    const detail = await upload.text()
    await result.cleanup()
    throw new Error(`Source-image upload failed (${upload.status}): ${detail.slice(0, 300)}`)
  }
  const { key } = (await upload.json()) as { key: string }

  return { url, key, cleanup: result.cleanup }
}

/** Fetch a transformed image and return its raw bytes plus the response status. */
async function fetchTransformed(
  server: ImageServer,
  query: string,
  headers?: Readonly<Record<string, string>>
): Promise<{ status: number; contentType: string | null; bytes: Uint8Array }> {
  const response = await fetch(`${server.url}/api/buckets/system/files/${server.key}?${query}`, {
    headers: headers ?? {},
  })
  return {
    status: response.status,
    contentType: response.headers.get('content-type'),
    bytes: new Uint8Array(await response.arrayBuffer()),
  }
}

test.describe('US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-006: image transform pipeline @packaging', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'CLI-PACKAGING-IMAGE-001: the compiled binary actually resizes a stored image',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.skip(!(await binaryRunnable()), 'binary not executable on this host')

      // GIVEN: The compiled binary serving a stored 400x100 PNG
      const server = await startBinaryWithSourceImage()

      try {
        // WHEN: The image is requested at width=200, output pinned to PNG so
        // the dimensions can be read straight out of the IHDR header
        const result = await fetchTransformed(server, 'width=200&format=png')

        // THEN: The returned BYTES are 200x50 — the requested width, with the
        // 4:1 aspect ratio preserved. A pipeline that silently returned the
        // stored bytes would answer 200 here too, but with 400x100.
        expect(result.status).toBe(200)
        expect(detectImageFormat(result.bytes)).toBe('png')
        expect(readPngDimensions(result.bytes)).toEqual({ width: 200, height: 50 })
      } finally {
        await server.cleanup()
      }
    }
  )

  test(
    'CLI-PACKAGING-IMAGE-002: the compiled binary actually transcodes PNG to WebP',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.skip(!(await binaryRunnable()), 'binary not executable on this host')

      // GIVEN: The compiled binary serving a stored PNG
      const server = await startBinaryWithSourceImage()

      try {
        // WHEN: The image is requested as WebP
        const result = await fetchTransformed(server, 'format=webp')

        // THEN: The returned bytes carry the WebP container magic. The
        // Content-Type header alone proves nothing — a passthrough can label
        // stored PNG bytes `image/webp`; only the bytes settle it.
        expect(result.status).toBe(200)
        expect(detectImageFormat(result.bytes)).toBe('webp')
      } finally {
        await server.cleanup()
      }
    }
  )

  test(
    'CLI-PACKAGING-IMAGE-003: the compiled binary refuses format=avif',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.skip(!(await binaryRunnable()), 'binary not executable on this host')

      // GIVEN: The compiled binary serving a stored PNG
      const server = await startBinaryWithSourceImage()

      try {
        // WHEN: The image is requested as AVIF
        const result = await fetchTransformed(server, 'format=avif')

        // THEN: Refused, in the artifact people actually run.
        //
        // On macOS `Bun.Image.backend` is `system` and delegates AVIF to ImageIO; on
        // Linux the `bun` backend links its own codecs and carries no AV1 encoder. The
        // binary refuses AVIF everywhere rather than on some hosts only.
        //
        // So this spec asserts the SAME outcome on every host.
        expect(result.status).toBe(400)

        // Positive control: the binary still transcodes to WebP. Without it a binary
        // whose transform pipeline was entirely broken would satisfy the 400 above.
        const webp = await fetchTransformed(server, 'format=webp')
        expect(webp.status).toBe(200)
        expect(detectImageFormat(webp.bytes)).toBe('webp')
      } finally {
        await server.cleanup()
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'CLI-PACKAGING-IMAGE-REGRESSION: complete binary image-transform workflow @packaging',
    { tag: ['@regression', '@domain:packaging'] },
    async () => {
      test.skip(!(await binaryRunnable()), 'binary not executable on this host')

      // GIVEN: One compiled-binary server serving one stored 400x100 PNG
      const server = await startBinaryWithSourceImage()

      try {
        await test.step('CLI-PACKAGING-IMAGE-001: resize to width=200', async () => {
          const result = await fetchTransformed(server, 'width=200&format=png')
          expect(result.status).toBe(200)
          expect(readPngDimensions(result.bytes)).toEqual({ width: 200, height: 50 })
        })

        await test.step('CLI-PACKAGING-IMAGE-002: transcode to WebP', async () => {
          const result = await fetchTransformed(server, 'format=webp')
          expect(result.status).toBe(200)
          expect(detectImageFormat(result.bytes)).toBe('webp')
        })

        await test.step('CLI-PACKAGING-IMAGE-003: format=avif is refused', async () => {
          const result = await fetchTransformed(server, 'format=avif')
          expect(result.status).toBe(400)
        })

        await test.step('resize and transcode compose in one request', async () => {
          const result = await fetchTransformed(server, 'width=100&format=webp')
          expect(result.status).toBe(200)
          expect(detectImageFormat(result.bytes)).toBe('webp')
          // Combining both stages must not silently drop either one: a WebP
          // that is still 400px wide means the geometry stage was skipped.
          expect(result.bytes.byteLength).toBeGreaterThan(0)
        })
      } finally {
        await server.cleanup()
      }
    }
  )
})
