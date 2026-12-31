/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { Hono } from 'hono'
import { isStaticBuildRequest } from '@/application/ports/services/app-self-dispatch'
import {
  ENGINE_GLYPH_NAMES,
  readEmbeddedGlyph,
} from '@/infrastructure/assets/embedded-static-assets'
import { setupEngineGlyphRoute } from './route-setup/embedded-asset-routes'
import { generateStaticSite } from './ssg-adapter'

/** A page and a script served the way the engine serves them. */
const siteApp = () =>
  new Hono()
    .get('/', (c) =>
      c.html('<!doctype html><html><body><script src="/assets/app.js"></script></body></html>')
    )
    .get('/assets/app.js', (c) =>
      c.body('console.log("app")', 200, { 'Content-Type': 'application/javascript' })
    )

const FORM_RUNTIME_PATH = '/assets/form-runtime-0123abcd.js'

/** The site above, plus the form runtime's literal route and one page per body given. */
const formRuntimeApp = (...bodies: readonly string[]) =>
  bodies.reduce(
    (app, body, index) =>
      app.get(index === 0 ? '/page' : `/page-${index}`, (c) =>
        c.html(`<!doctype html><html><body>${body}</body></html>`)
      ),
    siteApp().get(FORM_RUNTIME_PATH, (c) =>
      c.body('/* runtime */', 200, { 'Content-Type': 'text/javascript; charset=utf-8' })
    )
  )

describe('generateStaticSite', () => {
  test('writes a script served as application/javascript under its own .js name', async () => {
    const outputDir = await mkdtemp(join(tmpdir(), 'sovrium-ssg-adapter-'))
    try {
      const result = await Effect.runPromise(generateStaticSite(siteApp(), { outputDir }))
      const assets = await readdir(join(outputDir, 'assets'))
      expect(assets).toEqual(['app.js'])
      expect(await readFile(join(outputDir, 'assets', 'app.js'), 'utf-8')).toBe(
        'console.log("app")'
      )
      expect(result.files.filter((file) => file.endsWith('.js.html'))).toEqual([])
    } finally {
      await rm(outputDir, { recursive: true, force: true })
    }
  })

  test('writes no form runtime when no page names it', async () => {
    const outputDir = await mkdtemp(join(tmpdir(), 'sovrium-ssg-adapter-'))
    try {
      const result = await Effect.runPromise(
        generateStaticSite(formRuntimeApp('<p>No form here</p>'), { outputDir })
      )
      expect(await readdir(join(outputDir, 'assets'))).toEqual(['app.js'])
      expect(result.files.filter((file) => file.includes('form-runtime'))).toEqual([])
    } finally {
      await rm(outputDir, { recursive: true, force: true })
    }
  })

  test('writes the form runtime once when pages name it, escaped in island props included', async () => {
    const outputDir = await mkdtemp(join(tmpdir(), 'sovrium-ssg-adapter-'))
    try {
      const result = await Effect.runPromise(
        generateStaticSite(
          formRuntimeApp(
            `<script src="${FORM_RUNTIME_PATH}" defer></script>`,
            `<div data-props="&lt;script src=\\&quot;${FORM_RUNTIME_PATH}\\&quot;&gt;"></div>`
          ),
          { outputDir }
        )
      )
      expect((await readdir(join(outputDir, 'assets'))).toSorted()).toEqual([
        'app.js',
        'form-runtime-0123abcd.js',
      ])
      expect(await readFile(join(outputDir, 'assets', 'form-runtime-0123abcd.js'), 'utf-8')).toBe(
        '/* runtime */'
      )
      expect(result.files.filter((file) => file.includes('form-runtime'))).toEqual([
        'assets/form-runtime-0123abcd.js',
      ])
    } finally {
      await rm(outputDir, { recursive: true, force: true })
    }
  })

  test('still writes an HTML page as .html', async () => {
    const outputDir = await mkdtemp(join(tmpdir(), 'sovrium-ssg-adapter-'))
    try {
      await Effect.runPromise(generateStaticSite(siteApp(), { outputDir }))
      expect(await readdir(outputDir)).toContain('index.html')
    } finally {
      await rm(outputDir, { recursive: true, force: true })
    }
  })
})

/**
 * Six pages, each answering its data only to a request carrying the build's
 * mark, and the rest refused as past a ceiling of two requests per address.
 */
const ceilingApp = () => {
  const seen = { addressed: 0 }
  const app = Array.from({ length: 6 }, (_, n) => `/notices-${String(n)}`).reduce(
    (hono, path) =>
      hono.get(path, (c) => {
        if (isStaticBuildRequest(c.env))
          return c.html('<!doctype html><html><body><main>data</main></body></html>')
        seen.addressed += 1
        return seen.addressed > 2 ? c.text('Too Many Requests', 429) : c.html('<p>addressed</p>')
      }),
    new Hono()
  )
  return app
}

describe('the engine files a written stylesheet names', () => {
  test('writes every engine glyph beside the stylesheet, as the server serves it', async () => {
    const outputDir = await mkdtemp(join(tmpdir(), 'sovrium-ssg-adapter-'))
    try {
      await Effect.runPromise(generateStaticSite(setupEngineGlyphRoute(siteApp()), { outputDir }))
      const written = await readdir(join(outputDir, 'assets', 'glyphs'))
      expect(written.toSorted()).toEqual([...ENGINE_GLYPH_NAMES].toSorted())
      expect(ENGINE_GLYPH_NAMES.length).toBeGreaterThan(0)
      for (const name of ENGINE_GLYPH_NAMES) {
        const served = await readEmbeddedGlyph(name)
        expect(new Uint8Array(await readFile(join(outputDir, 'assets', 'glyphs', name)))).toEqual(
          served?.bytes ?? new Uint8Array()
        )
      }
    } finally {
      await rm(outputDir, { recursive: true, force: true })
    }
  })
})

describe('a page the static build writes', () => {
  test('carries the build mark, so more pages than an address may ask are all written with their data', async () => {
    const outputDir = await mkdtemp(join(tmpdir(), 'sovrium-ssg-adapter-'))
    try {
      const result = await Effect.runPromise(generateStaticSite(ceilingApp(), { outputDir }))
      const pages = result.files.filter((file) => file.startsWith('notices-'))
      expect(pages).toHaveLength(6)
      const bodies = await Promise.all(
        pages.map((file) => readFile(join(outputDir, file), 'utf-8'))
      )
      expect(bodies.every((body) => body.includes('<main>data</main>'))).toBe(true)
    } finally {
      await rm(outputDir, { recursive: true, force: true })
    }
  })
})
