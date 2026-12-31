/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { FORM_RUNTIME_FILE_HANDLERS_SCRIPT } from './form-runtime-file-handlers'

type FileMatchesAccept = (file: { name: string; type: string }, accept: string) => boolean

/**
 * Run the fragment the way the page runs it — inside a function scope, with
 * the IIFE locals it expects stubbed — and hand back its `fileMatchesAccept`.
 */
function instantiate(script: string): FileMatchesAccept {
  const form = { querySelectorAll: () => [] }
  return new Function(
    'form',
    'removeIfPresent',
    'showFieldError',
    `${script}; return fileMatchesAccept`
  )(
    form,
    () => undefined,
    () => undefined
  ) as FileMatchesAccept
}

const scratch = mkdtempSync(join(tmpdir(), 'sovrium-form-file-handlers-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/**
 * Build the fragment the way the release binary does — minified, so a function
 * inlined with `String(fn)` carries its MANGLED name — and read the string back.
 */
async function minifiedScript(): Promise<string> {
  const entry = join(scratch, 'entry.ts')
  writeFileSync(
    entry,
    `export { FORM_RUNTIME_FILE_HANDLERS_SCRIPT } from ${JSON.stringify(
      join(import.meta.dir, 'form-runtime-file-handlers.ts')
    )}\n`
  )
  const built = await Bun.build({
    entrypoints: [entry],
    outdir: join(scratch, 'out'),
    minify: true,
    target: 'bun',
  })
  expect(built.success).toBe(true)
  const module = (await import(built.outputs[0]!.path)) as {
    readonly FORM_RUNTIME_FILE_HANDLERS_SCRIPT: string
  }
  return module.FORM_RUNTIME_FILE_HANDLERS_SCRIPT
}

const png = { name: 'launch-day.png', type: 'image/png' }
const svg = { name: 'logo.svg', type: 'image/svg+xml' }

describe('FORM_RUNTIME_FILE_HANDLERS_SCRIPT', () => {
  test('keeps a PNG and refuses an SVG on an image/* field, from source', () => {
    const fileMatchesAccept = instantiate(FORM_RUNTIME_FILE_HANDLERS_SCRIPT)
    expect(fileMatchesAccept(png, 'image/*')).toBe(true)
    expect(fileMatchesAccept(svg, 'image/*')).toBe(false)
  })

  test('keeps a PNG and refuses an SVG on an image/* field, once minified', async () => {
    const fileMatchesAccept = instantiate(await minifiedScript())
    expect(fileMatchesAccept(png, 'image/*')).toBe(true)
    expect(fileMatchesAccept(svg, 'image/*')).toBe(false)
    expect(fileMatchesAccept(svg, '.svg')).toBe(true)
  })
})
