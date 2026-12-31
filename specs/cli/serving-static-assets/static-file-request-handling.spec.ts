/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { join } from 'node:path'
import {
  test,
  expect,
  createTempConfigFile,
  cleanupTempConfigFile,
  createTempPublicDir,
  cleanupTempPublicDir,
  startCliWithConfigFile,
} from '@/specs/fixtures'

/**
 * E2E Tests for Serving Static Assets — Static File Request Handling
 *
 * Source: src/infrastructure/server/route-setup/static-assets.ts (setupPublicDirRoute)
 * User Story: US-CLI-SERVING-STATIC-ASSETS-REQUEST
 *
 * Covers serving files with the correct Content-Type (HTML, CSS, JS, WebVTT and a
 * binary PNG served byte-for-byte), cache headers, truthful HEAD answers and byte
 * ranges — parity with `sovrium build` output.
 */

/** French captions a `video` component's `tracks` would point at. */
const CAPTIONS_VTT =
  'WEBVTT\n\n00:00.000 --> 00:02.500\nBonjour et bienvenue\n\n' +
  '00:02.500 --> 00:05.000\nVoici notre atelier\n'

/** A 4 KiB clip whose every byte depends on its offset, so a wrong slice cannot pass. */
const CLIP_BYTES = Buffer.from(Array.from({ length: 4096 }, (_, offset) => offset % 251))

/** Add the captions and the clip to a temporary public directory. */
const writeMediaFiles = async (dir: string): Promise<void> => {
  await writeFile(join(dir, 'captions-fr.vtt'), CAPTIONS_VTT, 'utf-8')
  await writeFile(join(dir, 'clip.mp4'), CLIP_BYTES)
}

interface RawResponse {
  readonly status: number
  /** Every header line as sent, so a header written twice is seen twice. */
  readonly headers: ReadonlyArray<readonly [name: string, value: string]>
  readonly body: Buffer
}

/**
 * Send one GET over a plain socket and read the answer as the server wrote it.
 *
 * An HTTP client folds a repeated header into one comma-joined value and may
 * drop it altogether, so counting `Accept-Ranges` takes the bytes on the wire.
 */
const rawGet = (
  serverUrl: string,
  path: string,
  extraHeaders: Readonly<Record<string, string>> = {}
): Promise<RawResponse> =>
  new Promise((resolve, reject) => {
    const { hostname, port } = new URL(serverUrl)
    const chunks: Buffer[] = []
    const socket = connect({ host: hostname, port: Number(port) }, () => {
      const headerLines = Object.entries(extraHeaders).map(([name, value]) => `${name}: ${value}`)
      socket.write(
        [`GET ${path} HTTP/1.1`, `Host: ${hostname}`, 'Connection: close', ...headerLines].join(
          '\r\n'
        ) + '\r\n\r\n'
      )
    })
    socket.on('data', (chunk: Buffer) => chunks.push(chunk))
    socket.on('error', reject)
    socket.on('end', () => {
      const raw = Buffer.concat(chunks)
      const headEnd = raw.indexOf('\r\n\r\n')
      const [statusLine = '', ...headerLines] = raw
        .subarray(0, headEnd)
        .toString('latin1')
        .split('\r\n')
      resolve({
        status: Number(statusLine.split(' ')[1]),
        headers: headerLines.map((line) => {
          const colon = line.indexOf(':')
          return [line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim()] as const
        }),
        body: raw.subarray(headEnd + 4),
      })
    })
  })

/** Every value a raw response sent for one header, in order. */
const headerValues = (response: RawResponse, name: string): readonly string[] =>
  response.headers.filter(([headerName]) => headerName === name).map(([, value]) => value)

test.describe('US-CLI-SERVING-STATIC-ASSETS-REQUEST: Static File Request Handling', () => {
  // ==========================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ==========================================================================

  test(
    'CLI-SERVE-STATIC-004: GET /index.html returns text/html',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server serving a public directory containing index.html
      const configPath = await createTempConfigFile(JSON.stringify({ name: 'serve-html' }), 'json')
      const { dir } = await createTempPublicDir()

      try {
        const server = await startCliWithConfigFile(configPath, { port: 0, publicDir: dir })

        try {
          // WHEN: Requesting the HTML document by its explicit path
          const response = await fetch(`${server.url}/index.html`)

          // THEN: It is served with an HTML Content-Type and the document body
          expect(response.status).toBe(200)
          expect(response.headers.get('content-type')).toContain('text/html')
          expect(await response.text()).toContain('Static asset index')
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempPublicDir(dir)
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-005: CSS and JS assets return correct Content-Type',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server serving a public directory with style.css and app.js
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'serve-css-js' }),
        'json'
      )
      const { dir } = await createTempPublicDir()

      try {
        const server = await startCliWithConfigFile(configPath, { port: 0, publicDir: dir })

        try {
          // WHEN: Requesting the stylesheet
          const cssResponse = await fetch(`${server.url}/style.css`)
          // THEN: It is served as CSS
          expect(cssResponse.status).toBe(200)
          expect(cssResponse.headers.get('content-type')).toContain('text/css')

          // WHEN: Requesting the script
          const jsResponse = await fetch(`${server.url}/app.js`)
          // THEN: It is served with a JavaScript Content-Type
          expect(jsResponse.status).toBe(200)
          expect(jsResponse.headers.get('content-type')).toMatch(/javascript|ecmascript/)
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempPublicDir(dir)
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-006: binary PNG is served byte-for-byte as image/png',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server serving a public directory containing a 1×1 PNG
      const configPath = await createTempConfigFile(JSON.stringify({ name: 'serve-png' }), 'json')
      const { dir, pngBytes } = await createTempPublicDir()

      try {
        const server = await startCliWithConfigFile(configPath, { port: 0, publicDir: dir })

        try {
          // WHEN: Requesting the binary image
          const response = await fetch(`${server.url}/logo.png`)

          // THEN: It is served with image/png and the exact bytes (no corruption)
          expect(response.status).toBe(200)
          expect(response.headers.get('content-type')).toContain('image/png')

          const received = new Uint8Array(await response.arrayBuffer())
          expect(received).toHaveLength(pngBytes.length)
          expect(Buffer.from(received).equals(Buffer.from(pngBytes))).toBe(true)
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempPublicDir(dir)
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-007: served static files include a Cache-Control header',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server serving a public directory
      const configPath = await createTempConfigFile(JSON.stringify({ name: 'serve-cache' }), 'json')
      const { dir } = await createTempPublicDir()

      try {
        const server = await startCliWithConfigFile(configPath, { port: 0, publicDir: dir })

        try {
          // WHEN: Requesting a static asset
          const response = await fetch(`${server.url}/style.css`)

          // THEN: A Cache-Control header is present on the response
          expect(response.status).toBe(200)
          expect(response.headers.get('cache-control')).toBeTruthy()
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempPublicDir(dir)
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-026: a WebVTT file under the public directory answers text/vtt',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server whose public directory holds French captions for a video
      const configPath = await createTempConfigFile(JSON.stringify({ name: 'serve-vtt' }), 'json')
      const { dir } = await createTempPublicDir()
      await writeMediaFiles(dir)

      try {
        const server = await startCliWithConfigFile(configPath, { port: 0, publicDir: dir })

        try {
          // WHEN: A browser fetches the captions
          const response = await fetch(`${server.url}/captions-fr.vtt`)

          // THEN: They answer their own type, and the file itself
          expect(response.status).toBe(200)
          expect(response.headers.get('content-type')).toContain('text/vtt')
          expect(await response.text()).toBe(CAPTIONS_VTT)
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempPublicDir(dir)
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-027: HEAD on a static file answers the same length and type as GET with no body and a blocked or missing path still answers 404',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server whose public directory holds a stylesheet, a clip, and a
      // secret-shaped file the route must never acknowledge
      const configPath = await createTempConfigFile(JSON.stringify({ name: 'serve-head' }), 'json')
      const { dir } = await createTempPublicDir()
      await writeMediaFiles(dir)
      await writeFile(join(dir, '.env'), 'SECRET=do-not-serve\n', 'utf-8')

      try {
        const server = await startCliWithConfigFile(configPath, { port: 0, publicDir: dir })

        try {
          for (const path of ['/style.css', '/clip.mp4']) {
            // WHEN: The file is weighed with HEAD, then read with GET
            const head = await fetch(`${server.url}${path}`, { method: 'HEAD' })
            const get = await fetch(`${server.url}${path}`)
            const bytes = await get.arrayBuffer()

            // THEN: HEAD states the real length of the bytes GET sends…
            expect(head.status, path).toBe(200)
            expect(bytes.byteLength, path).toBeGreaterThan(0)
            expect(head.headers.get('content-length'), path).toBe(String(bytes.byteLength))
            expect(get.headers.get('content-length'), path).toBe(String(bytes.byteLength))

            // AND: …the same type, and no body
            expect(head.headers.get('content-type'), path).toBe(get.headers.get('content-type'))
            expect(await head.text(), path).toBe('')
          }

          // WHEN: A path that is blocked, then one that is absent, is weighed
          const blocked = await fetch(`${server.url}/.env`, { method: 'HEAD' })
          const missing = await fetch(`${server.url}/absent.mp4`, { method: 'HEAD' })

          // THEN: Neither is acknowledged
          expect(blocked.status).toBe(404)
          expect(missing.status).toBe(404)
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempPublicDir(dir)
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-028: a full GET and a HEAD on a static file answer Accept-Ranges bytes exactly once',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server whose public directory holds a clip a player will seek in
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'serve-ranges' }),
        'json'
      )
      const { dir } = await createTempPublicDir()
      await writeMediaFiles(dir)

      try {
        const server = await startCliWithConfigFile(configPath, { port: 0, publicDir: dir })

        try {
          // WHEN: The whole clip is requested, reading the answer as sent
          const full = await rawGet(server.url, '/clip.mp4')

          // THEN: It is served whole and announces that it can be read in ranges, once
          expect(full.status).toBe(200)
          expect(full.body.equals(CLIP_BYTES)).toBe(true)
          expect(headerValues(full, 'accept-ranges')).toEqual(['bytes'])

          // WHEN: A player probes the clip before fetching it
          const head = await fetch(`${server.url}/clip.mp4`, { method: 'HEAD' })

          // THEN: The probe announces the same
          expect(head.status).toBe(200)
          expect(head.headers.get('accept-ranges')).toBe('bytes')
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempPublicDir(dir)
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-029: a Range request on a static file answers 206 with the requested bytes and exactly one Accept-Ranges header',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server whose public directory holds a clip
      const configPath = await createTempConfigFile(JSON.stringify({ name: 'serve-206' }), 'json')
      const { dir } = await createTempPublicDir()
      await writeMediaFiles(dir)

      try {
        const server = await startCliWithConfigFile(configPath, { port: 0, publicDir: dir })

        try {
          // WHEN: A player seeks to one hundred bytes in the middle of the clip
          const partial = await rawGet(server.url, '/clip.mp4', { Range: 'bytes=1000-1099' })

          // THEN: It receives exactly those bytes, described truthfully…
          expect(partial.status).toBe(206)
          expect(partial.body.equals(CLIP_BYTES.subarray(1000, 1100))).toBe(true)
          expect(headerValues(partial, 'content-range')).toEqual(['bytes 1000-1099/4096'])
          expect(headerValues(partial, 'content-length')).toEqual(['100'])
          expect(headerValues(partial, 'content-type')).toEqual(['video/mp4'])

          // AND: …with the range support stated once, not once per layer
          expect(headerValues(partial, 'accept-ranges')).toEqual(['bytes'])
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempPublicDir(dir)
      }
    }
  )

  // ==========================================================================
  // @regression test - ONE optimized integration test covering all @spec
  // acceptance criteria in this file as test.step() sections.
  // ==========================================================================

  test(
    'CLI-SERVE-STATIC-REQUEST-REGRESSION: full static-file-request-handling workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      // GIVEN: A single server serving a public directory with HTML, CSS, JS, and PNG
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'serve-request-regression' }),
        'json'
      )
      const { dir, pngBytes } = await createTempPublicDir()
      await writeMediaFiles(dir)

      try {
        const server = await startCliWithConfigFile(configPath, { port: 0, publicDir: dir })

        try {
          await test.step('CLI-SERVE-STATIC-004: GET /index.html returns text/html', async () => {
            const response = await fetch(`${server.url}/index.html`)
            expect(response.status).toBe(200)
            expect(response.headers.get('content-type')).toContain('text/html')
            expect(await response.text()).toContain('Static asset index')
          })

          await test.step('CLI-SERVE-STATIC-005: CSS and JS assets return correct Content-Type', async () => {
            const css = await fetch(`${server.url}/style.css`)
            expect(css.status).toBe(200)
            expect(css.headers.get('content-type')).toContain('text/css')
            const js = await fetch(`${server.url}/app.js`)
            expect(js.status).toBe(200)
            expect(js.headers.get('content-type')).toMatch(/javascript|ecmascript/)
          })

          await test.step('CLI-SERVE-STATIC-006: binary PNG served byte-for-byte', async () => {
            const response = await fetch(`${server.url}/logo.png`)
            expect(response.status).toBe(200)
            expect(response.headers.get('content-type')).toContain('image/png')
            const received = new Uint8Array(await response.arrayBuffer())
            expect(received).toHaveLength(pngBytes.length)
            expect(Buffer.from(received).equals(Buffer.from(pngBytes))).toBe(true)
          })

          await test.step('CLI-SERVE-STATIC-007: served files include Cache-Control', async () => {
            const response = await fetch(`${server.url}/style.css`)
            expect(response.status).toBe(200)
            expect(response.headers.get('cache-control')).toBeTruthy()
          })

          await test.step('CLI-SERVE-STATIC-026: a WebVTT file under the public directory answers text/vtt', async () => {
            const response = await fetch(`${server.url}/captions-fr.vtt`)
            expect(response.status).toBe(200)
            expect(response.headers.get('content-type')).toContain('text/vtt')
            expect(await response.text()).toBe(CAPTIONS_VTT)
          })

          await test.step('CLI-SERVE-STATIC-027: HEAD on a static file answers the same length and type as GET with no body and a blocked or missing path still answers 404', async () => {
            await writeFile(join(dir, '.env'), 'SECRET=do-not-serve\n', 'utf-8')
            for (const path of ['/style.css', '/clip.mp4']) {
              const head = await fetch(`${server.url}${path}`, { method: 'HEAD' })
              const get = await fetch(`${server.url}${path}`)
              const bytes = await get.arrayBuffer()
              expect(head.status, path).toBe(200)
              expect(bytes.byteLength, path).toBeGreaterThan(0)
              expect(head.headers.get('content-length'), path).toBe(String(bytes.byteLength))
              expect(get.headers.get('content-length'), path).toBe(String(bytes.byteLength))
              expect(head.headers.get('content-type'), path).toBe(get.headers.get('content-type'))
              expect(await head.text(), path).toBe('')
            }
            const blocked = await fetch(`${server.url}/.env`, { method: 'HEAD' })
            const missing = await fetch(`${server.url}/absent.mp4`, { method: 'HEAD' })
            expect(blocked.status).toBe(404)
            expect(missing.status).toBe(404)
          })

          await test.step('CLI-SERVE-STATIC-028: a full GET and a HEAD on a static file answer Accept-Ranges bytes exactly once', async () => {
            const full = await rawGet(server.url, '/clip.mp4')
            expect(full.status).toBe(200)
            expect(full.body.equals(CLIP_BYTES)).toBe(true)
            expect(headerValues(full, 'accept-ranges')).toEqual(['bytes'])
            const head = await fetch(`${server.url}/clip.mp4`, { method: 'HEAD' })
            expect(head.status).toBe(200)
            expect(head.headers.get('accept-ranges')).toBe('bytes')
          })

          await test.step('CLI-SERVE-STATIC-029: a Range request on a static file answers 206 with the requested bytes and exactly one Accept-Ranges header', async () => {
            const partial = await rawGet(server.url, '/clip.mp4', { Range: 'bytes=1000-1099' })
            expect(partial.status).toBe(206)
            expect(partial.body.equals(CLIP_BYTES.subarray(1000, 1100))).toBe(true)
            expect(headerValues(partial, 'content-range')).toEqual(['bytes 1000-1099/4096'])
            expect(headerValues(partial, 'accept-ranges')).toEqual(['bytes'])
          })
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempPublicDir(dir)
      }
    }
  )
})
